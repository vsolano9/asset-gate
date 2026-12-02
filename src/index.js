/**
 * Asset Gate Forge entry points.
 *
 * - onJiraEvent: attachment created/deleted -> queue a sync of that work item; work item deleted -> drop its reports.
 * - syncConsumer: async queue consumer that analyzes assets (up to 300 s per job).
 * - validateTransition: the workflow validator; trusts only the app's own reports.
 * - contextStatus: the sidebar lozenge (Ready / Blocked / Checking).
 * - resolver: Custom UI calls from the issue panel, the sidebar and the project settings page.
 * - Rovo / MCP actions: getAssetReport, revalidateAssets, getAssetBudget, findBlockedAssets.
 */
import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { syncIssue, budgetFingerprint, isCurrentReport } from './lib/sync.js';
import { isGltfName } from './lib/analyze.js';
import { gateDecision } from './lib/gate.js';
import { getIssueAttachments, downloadAttachment, setIssueProperty, PROPERTY_KEY } from './lib/jira.js';
import { getBudget, getStoredBudget, saveBudget, getReport, saveReport, deleteReport, listReportIds, deleteIssueReports, claimThrottle } from './lib/store.js';
import { assertCanSeeIssue, assertCanSeeProject, assertCanAdministerProject, AccessError } from './lib/access.js';
import { agentAssetView, budgetView } from './lib/agent.js';
import { PRESETS, BUDGET_FIELDS, BUDGET_FLAGS, parseBudgetInput } from './lib/budgets.js';

const syncQueue = new Queue({ key: 'asset-sync' });
const RECHECK_SECONDS = 30; // one forced re-check per work item per 30 s
const RESYNC_SECONDS = 60; // automatic re-queue of a stale work item at most once a minute
const MAX_RESYNC_ON_BUDGET_CHANGE = 1000;

/** Production dependencies for syncIssue. */
const deps = {
  getIssue: getIssueAttachments,
  download: downloadAttachment,
  getBudget,
  getReport,
  saveReport,
  deleteReport,
  listReportIds,
  setProperty: setIssueProperty,
  log: (message) => console.error(message),
};

const syncEvent = (issueId, force = false) => ({ body: { issueId: String(issueId), force }, concurrency: { key: `issue-${issueId}`, limit: 1 } });

/** Queues a sync; one job per issue at a time so property writes never race. */
async function queueSync(issueId, force = false) {
  return syncQueue.push(syncEvent(issueId, force));
}

/** Queues a sync unless one was requested for this issue in the last minute. */
async function requestSync(issueId) {
  const { allowed } = await claimThrottle(`sync:${issueId}`, RESYNC_SECONDS);
  if (allowed) await queueSync(issueId);
}

// ---------- Triggers and queue ----------

export async function onJiraEvent(event) {
  if (event.eventType === 'avi:jira:deleted:issue') {
    const deleted = await deleteIssueReports(event.issue.id);
    if (deleted) console.log(`Asset Gate removed ${deleted} reports of deleted work item ${event.issue.id}`);
    return;
  }
  const attachment = event.attachment;
  if (!attachment || !isGltfName(attachment.fileName)) return;
  await queueSync(attachment.issueId);
}

export async function syncConsumer(event) {
  const { issueId, force } = event.body;
  const result = await syncIssue(deps, issueId, { force: Boolean(force) });
  console.log(`Asset Gate synced ${result.issueKey}: ${result.analyzed} analyzed, gate ${result.summary.gate}`);
}

// ---------- Workflow validator ----------

/** Current reports of an issue's 3D attachments and the gate decision over them (app-owned data only). */
async function assessIssue(issueIdOrKey) {
  const issue = await getIssueAttachments(issueIdOrKey);
  const assets = issue.attachments.filter((a) => isGltfName(a.filename));
  const fingerprint = budgetFingerprint(await getBudget(issue.projectId));
  const reports = new Map(await Promise.all(assets.map(async (a) => [a.id, await getReport(issue.id, a.id)])));
  return { issue, assets, reports, fingerprint, decision: gateDecision(issue.attachments, reports, fingerprint) };
}

/** Queues a sync for attachments without a current report; never overturns a decision already made. */
async function syncMissing({ issue, decision }) {
  if (!decision.missing.length) return;
  try {
    await requestSync(issue.id);
  } catch (error) {
    console.error(`Asset Gate could not queue a sync of ${issue.key}: ${error.message}`);
  }
}

/** jira:workflowValidator function: { result, errorMessage }. Fails closed when it cannot decide. */
export async function validateTransition(args) {
  const issueId = args?.issue?.id;
  if (!issueId) return { result: true }; // e.g. a Create transition: no attachments can exist yet
  let assessment;
  try {
    assessment = await assessIssue(issueId);
  } catch (error) {
    console.error(`Asset Gate validator failed: ${error.message}`);
    const noAccess = /HTTP (403|404)/.test(error.message);
    return {
      result: false,
      errorMessage: noAccess
        ? 'Asset Gate cannot read this work item (for example because of its security level), so its 3D attachments cannot be verified. Ask a Jira admin to check the app\'s access.'
        : 'Asset Gate could not verify the 3D attachments right now. Try again in a minute.',
    };
  }
  await syncMissing(assessment);
  const { decision } = assessment;
  return decision.result ? { result: true } : { result: false, errorMessage: decision.errorMessage };
}

// ---------- Issue context status lozenge ----------

const CONTEXT_STATUS = {
  pass: { label: 'Ready', type: 'success' },
  fail: { label: 'Blocked', type: 'removed' },
  pending: { label: 'Checking', type: 'inprogress' },
};

/** Dynamic properties for jira:issueContext: a lozenge with the same verdict the workflow gate uses (read only). */
export async function contextStatus(payload) {
  try {
    const { verdict } = (await assessIssue(payload.extension.issue.id)).decision;
    return CONTEXT_STATUS[verdict] ? { status: { type: 'lozenge', value: CONTEXT_STATUS[verdict] } } : {};
  } catch (error) {
    console.error(`Asset Gate context status failed: ${error.message}`);
    return {};
  }
}

// ---------- Custom UI resolver ----------

const resolver = new Resolver();

/** Full state of the current issue for the panel: summary plus full reports. */
resolver.define('getIssueState', async ({ context }) => {
  const visible = await assertCanSeeIssue(context.extension.issue.key);
  const issue = await getIssueAttachments(visible.id);
  const assets = issue.attachments.filter((a) => isGltfName(a.filename));
  const results = issue.property?.results ?? {};
  const reports = await Promise.all(
    assets.map(async (a) => ({ attachment: a, entry: results[a.id] ?? { s: 'pending', f: a.filename }, report: await getReport(issue.id, a.id) })),
  );
  const budget = await getBudget(issue.projectId);
  const fingerprint = budgetFingerprint(budget);
  // Assets attached before install (missed events) or checked under an older budget are re-queued here.
  const stale = reports.some(({ attachment, report }) => !results[attachment.id] || !isCurrentReport(report, fingerprint));
  if (stale) await requestSync(issue.id);
  return { issueKey: issue.key, projectKey: issue.projectKey, summary: issue.property, assets: reports, budget, stale };
});

/** The gate verdict and the files blocking it (for the background status watcher); queues a sync for missing reports. */
resolver.define('getVerdict', async ({ context }) => {
  const visible = await assertCanSeeIssue(context.extension.issue.key);
  const assessment = await assessIssue(visible.id);
  await syncMissing(assessment);
  const { assets, reports, fingerprint, decision } = assessment;
  const blocking = assets
    .filter((a) => {
      const report = reports.get(a.id);
      return isCurrentReport(report, fingerprint) && report.status !== 'pass';
    })
    .map((a) => a.filename);
  return { verdict: decision.verdict, blocking };
});

resolver.define('revalidate', async ({ context }) => {
  const issue = await assertCanSeeIssue(context.extension.issue.key);
  return forcedRecheck(issue.id);
});

/**
 * Queues a full re-analysis, at most once per RECHECK_SECONDS per work item.
 * `since` is the summary time before the job: the panel polls until it changes.
 */
async function forcedRecheck(issueId) {
  const { allowed, retryAfterSeconds } = await claimThrottle(`recheck:${issueId}`, RECHECK_SECONDS);
  if (!allowed) return { queued: false, retryAfterSeconds };
  const since = (await getIssueAttachments(issueId)).property?.updated ?? null;
  await queueSync(issueId, true);
  return { queued: true, since };
}

/** Budget settings for the project settings page. */
resolver.define('getBudgetSettings', async ({ context }) => {
  const project = await assertCanSeeProject(context.extension.project.id);
  return { project, stored: await getStoredBudget(project.id), budget: await getBudget(project.id), presets: PRESETS, fields: BUDGET_FIELDS, flags: BUDGET_FLAGS };
});

resolver.define('saveBudgetSettings', async ({ payload, context }) => {
  const project = await assertCanAdministerProject(context.extension.project.id);
  const { stored, errors } = parseBudgetInput(payload?.stored ?? {});
  if (Object.keys(errors).length) return { ok: false, errors };
  const budget = await saveBudget(project.id, stored);
  const requeued = await resyncProjectAssets(project.id);
  return { ok: true, project, stored, budget, requeued };
});

/** After a budget change, queues a sync of every work item in the project that has 3D attachments. */
async function resyncProjectAssets(projectId) {
  const issueIds = await searchIssueIdsAsApp(`project = ${projectId} AND assetGateAssets > 0`, MAX_RESYNC_ON_BUDGET_CHANGE);
  for (let i = 0; i < issueIds.length; i += 50) await syncQueue.push(issueIds.slice(i, i + 50).map((id) => syncEvent(id)));
  return issueIds.length;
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
    const assessment = await assessIssue(visible.id);
    const { issue, assets, reports, fingerprint, decision } = assessment;
    if (!assets.length) return { issueKey: issue.key, gate: 'none', message: 'This issue has no .glb or .gltf attachments.' };
    await syncMissing(assessment);
    // Only current, app-owned reports are shown; anything else is reported as still being checked.
    const views = assets.map((a) => {
      const report = reports.get(a.id);
      return agentAssetView(a.id, { s: 'pending', f: a.filename }, isCurrentReport(report, fingerprint) ? report : null);
    });
    return { issueKey: issue.key, gate: decision.verdict, assets: views, budget: (await getBudget(issue.projectId)).preset };
  });
}

export async function revalidateAssets(payload) {
  return actionGuard(async () => {
    const key = issueKeyFrom(payload);
    if (!key) return { error: 'Provide the Jira issue key (for example ART-12).' };
    const issue = await assertCanSeeIssue(key);
    const { queued, retryAfterSeconds } = await forcedRecheck(issue.id);
    if (!queued) return { issueKey: issue.key, message: `A re-check was queued moments ago. Try again in ${retryAfterSeconds} s, or ask for the asset report in a minute.` };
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
    const { issues, truncated } = await searchGateIssues(`project = ${project.id} AND assetGate in (fail, pending) ORDER BY updated DESC`, MAX_BLOCKED_LISTED);
    const blocked = issues.map((issue) => {
      const summary = issue.properties?.[PROPERTY_KEY] ?? {};
      const files = Object.values(summary.results ?? {}).filter((r) => r.s !== 'pass').map((r) => `${r.f} (${r.s})`);
      return { issueKey: issue.key, summary: issue.fields.summary, gate: summary.gate, failingFiles: files };
    });
    return {
      project: project.key,
      blockedCount: blocked.filter((b) => b.gate === 'fail').length,
      checkingCount: blocked.filter((b) => b.gate === 'pending').length,
      workItems: blocked,
      ...(truncated ? { note: `Only the ${MAX_BLOCKED_LISTED} most recently updated work items are listed; run the JQL for the full list.` } : {}),
      jql: `project = ${project.key} AND assetGate = fail`,
    };
  });
}

const MAX_BLOCKED_LISTED = 200;

/** Pages through /search/jql. */
async function searchPages(requester, jql, limit, fields, properties = []) {
  const issues = [];
  let nextPageToken;
  do {
    const res = await requester.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, maxResults: Math.min(100, limit - issues.length), fields, properties, ...(nextPageToken ? { nextPageToken } : {}) }),
    });
    if (!res.ok) throw new Error(`Search failed: HTTP ${res.status}`);
    const page = await res.json();
    issues.push(...(page.issues ?? []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < limit);
  return { issues, truncated: Boolean(nextPageToken) };
}

/** JQL search as the calling user (permission-filtered), including the Asset Gate property. */
async function searchGateIssues(jql, limit) {
  return searchPages(api.asUser(), jql, limit, ['summary'], [PROPERTY_KEY]);
}

/** Issue ids for a JQL query, as the app (background work only). */
async function searchIssueIdsAsApp(jql, limit) {
  return (await searchPages(api.asApp(), jql, limit, ['id'])).issues.map((issue) => issue.id);
}

export { PROPERTY_KEY };
