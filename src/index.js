/**
 * Asset Gate Forge entry points.
 *
 * - onAttachmentEvent: Jira attachment created/deleted -> queue a sync of that issue.
 * - syncConsumer: async queue consumer that analyzes assets (up to 300 s per job).
 * - resolver: Custom UI calls from the issue panel and the project settings page.
 * - Rovo / MCP actions: getAssetReport, revalidateAssets, getAssetBudget.
 */
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { syncIssue, budgetFingerprint } from './lib/sync.js';
import { isGltfName, REPORT_VERSION } from './lib/analyze.js';
import { getIssueAttachments, downloadAttachment, setIssueProperty, PROPERTY_KEY } from './lib/jira.js';
import { getBudget, getStoredBudget, saveBudget, getReport, saveReport, deleteReport } from './lib/store.js';
import { assertCanSeeIssue, assertCanSeeProject, assertCanAdministerProject, AccessError } from './lib/access.js';
import { agentAssetView, budgetView } from './lib/agent.js';
import { PRESETS, BUDGET_FIELDS, BUDGET_FLAGS } from './lib/budgets.js';

const syncQueue = new Queue({ key: 'asset-sync' });

/** Production dependencies for syncIssue. */
const deps = {
  getIssue: getIssueAttachments,
  download: downloadAttachment,
  getBudget,
  getReport,
  saveReport,
  deleteReport,
  setProperty: setIssueProperty,
  log: (message) => console.error(message),
};

/** Queues a sync; one job per issue at a time so property writes never race. */
async function queueSync(issueId, force = false) {
  return syncQueue.push({ body: { issueId: String(issueId), force }, concurrency: { key: `issue-${issueId}`, limit: 1 } });
}

// ---------- Triggers and queue ----------

export async function onAttachmentEvent(event) {
  const attachment = event.attachment;
  if (!attachment || !isGltfName(attachment.fileName)) return;
  await queueSync(attachment.issueId);
}

export async function syncConsumer(event) {
  const { issueId, force } = event.body;
  const result = await syncIssue(deps, issueId, { force: Boolean(force) });
  console.log(`Asset Gate synced ${result.issueKey}: ${result.analyzed} analyzed, gate ${result.summary.gate}`);
}

// ---------- Issue context status lozenge ----------

const CONTEXT_STATUS = {
  pass: { label: 'Ready', type: 'success' },
  fail: { label: 'Blocked', type: 'removed' },
  pending: { label: 'Checking', type: 'inprogress' },
};

/** Dynamic properties for jira:issueContext: a lozenge with the gate verdict, read as the app. */
export async function contextStatus(payload) {
  try {
    const issue = await getIssueAttachments(payload.extension.issue.id);
    const hasAssets = issue.attachments.some((a) => isGltfName(a.filename));
    const gate = hasAssets ? issue.property?.gate ?? 'pending' : 'none';
    return CONTEXT_STATUS[gate] ? { status: { type: 'lozenge', value: CONTEXT_STATUS[gate] } } : {};
  } catch (error) {
    console.error(`Asset Gate context status failed: ${error.message}`);
    return {};
  }
}

// ---------- Custom UI resolver ----------

const resolver = new Resolver();

/** Full state of the current issue for the panel: summary plus full reports. */
resolver.define('getIssueState', async ({ context }) => {
  const issueKey = context.extension.issue.key;
  await assertCanSeeIssue(issueKey);
  const issue = await getIssueAttachments(issueKey);
  const assets = issue.attachments.filter((a) => isGltfName(a.filename));
  const results = issue.property?.results ?? {};
  const reports = await Promise.all(
    assets.map(async (a) => ({ attachment: a, entry: results[a.id] ?? { s: 'pending', f: a.filename }, report: await getReport(a.id) })),
  );
  const budget = await getBudget(issue.projectId);
  const fingerprint = budgetFingerprint(budget);
  // Assets attached before install (missed events) or checked under an older budget are re-queued here.
  const stale = reports.some(({ attachment, report }) => !results[attachment.id] || (report && (report.budgetFingerprint !== fingerprint || report.version !== REPORT_VERSION)));
  if (stale) await queueSync(issue.id);
  return { issueKey: issue.key, projectKey: issue.projectKey, summary: issue.property, assets: reports, budget, stale };
});

resolver.define('revalidate', async ({ context }) => {
  const issue = await assertCanSeeIssue(context.extension.issue.key);
  await queueSync(issue.id, true);
  return { queued: true };
});

/** Budget settings for the project settings page. */
resolver.define('getBudgetSettings', async ({ context }) => {
  const project = await assertCanSeeProject(context.extension.project.id);
  return { project, stored: await getStoredBudget(project.id), budget: await getBudget(project.id), presets: PRESETS, fields: BUDGET_FIELDS, flags: BUDGET_FLAGS };
});

resolver.define('saveBudgetSettings', async ({ payload, context }) => {
  const project = await assertCanAdministerProject(context.extension.project.id);
  const stored = sanitizeStoredBudget(payload?.stored ?? {});
  const budget = await saveBudget(project.id, stored);
  return { project, stored, budget };
});

function sanitizeStoredBudget(input) {
  const out = {};
  if (typeof input.preset === 'string' && PRESETS[input.preset]) out.preset = input.preset;
  for (const field of Object.keys(BUDGET_FIELDS)) {
    if (input[field] !== undefined && input[field] !== null && input[field] !== '') out[field] = Number(input[field]);
  }
  for (const flag of Object.keys(BUDGET_FLAGS)) {
    if (typeof input[flag] === 'boolean') out[flag] = input[flag];
  }
  return out;
}

export const resolverHandler = resolver.getDefinitions();

// ---------- Rovo actions / MCP tools ----------

/** Rovo passes the issue key in inputs or, inside an issue, in payload.context. */
function issueKeyFrom(payload) {
  return payload?.issueKey || payload?.context?.jira?.issueKey || null;
}

async function actionGuard(fn) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AccessError) return { error: error.message };
    console.error(error);
    return { error: `Asset Gate could not complete the request: ${error.message}` };
  }
}

export async function getAssetReport(payload) {
  return actionGuard(async () => {
    const key = issueKeyFrom(payload);
    if (!key) return { error: 'Provide the Jira issue key (for example ART-12).' };
    const visible = await assertCanSeeIssue(key);
    const issue = await getIssueAttachments(visible.id);
    const results = issue.property?.results ?? {};
    const assets = issue.attachments.filter((a) => isGltfName(a.filename));
    if (!assets.length) return { issueKey: issue.key, gate: 'none', message: 'This issue has no .glb or .gltf attachments.' };
    const views = await Promise.all(assets.map(async (a) => agentAssetView(a.id, results[a.id] ?? { s: 'pending', f: a.filename }, await getReport(a.id))));
    return { issueKey: issue.key, gate: issue.property?.gate ?? 'pending', assets: views, budget: (await getBudget(issue.projectId)).preset };
  });
}

export async function revalidateAssets(payload) {
  return actionGuard(async () => {
    const key = issueKeyFrom(payload);
    if (!key) return { error: 'Provide the Jira issue key (for example ART-12).' };
    const issue = await assertCanSeeIssue(key);
    await queueSync(issue.id, true);
    return { issueKey: issue.key, message: 'Re-validation queued. Results usually appear within a minute; ask for the asset report again.' };
  });
}

export async function getAssetBudget(payload) {
  return actionGuard(async () => {
    const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey;
    if (!projectKey) return { error: 'Provide the Jira project key (for example ART).' };
    const project = await assertCanSeeProject(projectKey);
    return budgetView(project, await getBudget(project.id));
  });
}

export async function findBlockedAssets(payload) {
  return actionGuard(async () => {
    const projectKey = payload?.projectKey || payload?.context?.jira?.projectKey;
    if (!projectKey) return { error: 'Provide the Jira project key (for example ART).' };
    const project = await assertCanSeeProject(projectKey);
    // asUser: the search only returns work items the caller may see.
    const items = await searchGateIssues(`project = ${project.id} AND assetGate in (fail, pending) ORDER BY updated DESC`);
    const blocked = items.map((issue) => {
      const summary = issue.properties?.[PROPERTY_KEY] ?? {};
      const files = Object.values(summary.results ?? {}).filter((r) => r.s !== 'pass').map((r) => `${r.f} (${r.s})`);
      return { issueKey: issue.key, summary: issue.fields.summary, gate: summary.gate, failingFiles: files };
    });
    return {
      project: project.key,
      blockedCount: blocked.filter((b) => b.gate === 'fail').length,
      checkingCount: blocked.filter((b) => b.gate === 'pending').length,
      workItems: blocked,
      jql: `project = ${project.key} AND assetGate = fail`,
    };
  });
}

/** JQL search as the calling user (permission-filtered), including the Asset Gate property. */
async function searchGateIssues(jql) {
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, maxResults: 50, fields: ['summary'], properties: [PROPERTY_KEY] }),
  });
  if (!res.ok) throw new Error(`Search failed: HTTP ${res.status}`);
  return (await res.json()).issues ?? [];
}

export { PROPERTY_KEY };
