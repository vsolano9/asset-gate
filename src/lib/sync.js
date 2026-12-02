/**
 * Brings one issue's Asset Gate state up to date: analyzes glTF attachments that
 * have no current report, forgets removed ones, and rewrites the issue summary.
 * Dependencies are injected so the logic is unit tested without Forge.
 */
import { isGltfName, analyzeAsset, errorReport, fitReport, REPORT_VERSION } from './analyze.js';

/** Files above this are not downloaded (MB = 10^6 bytes, as in the budget). */
export const MAX_ANALYZE_MB = 100;
export const MAX_ANALYZE_BYTES = MAX_ANALYZE_MB * 1e6;

/** Compact summary stored as a Jira issue property (indexed for JQL, shown in the sidebar). */
export function summarize(results, now = new Date()) {
  const entries = Object.values(results);
  const count = (s) => entries.filter((r) => r.s === s).length;
  const failing = count('fail') + count('error');
  const pending = count('pending');
  const gate = entries.length === 0 ? 'none' : failing ? 'fail' : pending ? 'pending' : 'pass';
  return { gate, assets: entries.length, failing, pending, results, updated: now.toISOString() };
}

/** Budget fingerprint: a report made under another budget is stale. */
export function budgetFingerprint(budget) {
  return JSON.stringify(Object.keys(budget).sort().map((k) => [k, budget[k]]));
}

/** True when a stored report was made by this version of Asset Gate under this budget. */
export function isCurrentReport(report, fingerprint) {
  return Boolean(report) && report.version === REPORT_VERSION && report.budgetFingerprint === fingerprint;
}

/**
 * @param {object} deps { getIssue, download, getBudget, getReport, saveReport, deleteReport, setProperty, log }
 *   Reports are addressed by (issueId, attachmentId).
 * @param {string} issueId
 * @param {{force?: boolean}} options force re-analysis of every asset
 */
export async function syncIssue(deps, issueId, { force = false } = {}) {
  const issue = await deps.getIssue(issueId);
  const budget = await deps.getBudget(issue.projectId);
  const fingerprint = budgetFingerprint(budget);
  const assets = issue.attachments.filter((a) => isGltfName(a.filename));
  const previous = issue.property?.results ?? {};

  // Reports of attachments that no longer exist are deleted.
  const currentIds = new Set(assets.map((a) => a.id));
  for (const id of Object.keys(previous)) {
    if (!currentIds.has(id)) await deps.deleteReport(issue.id, id);
  }

  const results = {};
  const todo = [];
  for (const asset of assets) {
    const report = force ? null : await deps.getReport(issue.id, asset.id);
    if (isCurrentReport(report, fingerprint)) {
      results[asset.id] = { s: report.status, f: asset.filename };
    } else {
      results[asset.id] = { s: 'pending', f: asset.filename };
      todo.push(asset);
    }
  }
  // Publish "pending" first so the panel and the sidebar reflect work in progress.
  if (todo.length) await deps.setProperty(issue.id, summarize(results));

  for (const asset of todo) {
    const report = await checkAsset(deps, asset, budget);
    Object.assign(report, { budgetFingerprint: fingerprint, attachmentId: asset.id, issueKey: issue.key });
    results[asset.id] = { s: await storeReport(deps, issue.id, asset, report, budget), f: asset.filename };
  }

  const summary = summarize(results);
  const changed = JSON.stringify(stripTime(summary)) !== JSON.stringify(stripTime(issue.property));
  if (changed || todo.length) await deps.setProperty(issue.id, summary);
  return { issueKey: issue.key, analyzed: todo.length, summary };
}

/** Downloads and analyzes one attachment; any failure becomes an error report. */
async function checkAsset(deps, asset, budget) {
  if (asset.size > MAX_ANALYZE_BYTES) return tooLargeReport(asset, budget);
  try {
    return await analyzeAsset(await deps.download(asset.id), budget, { filename: asset.filename });
  } catch (error) {
    deps.log?.(`Asset Gate: analysis of ${asset.filename} (${asset.id}) failed: ${error.message}`);
    return errorReport(asset, budget, `The file could not be downloaded or analyzed (${error.message}).`);
  }
}

/**
 * Saves a report (trimmed to fit storage) and returns the status to publish.
 * If even an error report cannot be saved the status is "error" and the next
 * sync retries; that only happens when storage itself is failing.
 */
async function storeReport(deps, issueId, asset, report, budget) {
  const fitted = fitReport(report) ?? Object.assign(errorReport(asset, budget, 'The analysis report is too large to store.'), pick(report));
  try {
    await deps.saveReport(issueId, asset.id, fitted);
    return fitted.status;
  } catch (error) {
    deps.log?.(`Asset Gate: saving the report of ${asset.filename} (${asset.id}) failed: ${error.message}`);
    return 'error';
  }
}

const pick = ({ budgetFingerprint, attachmentId, issueKey }) => ({ budgetFingerprint, attachmentId, issueKey });

function stripTime(summary) {
  if (!summary) return null;
  const { updated, ...rest } = summary;
  void updated;
  return rest;
}

function tooLargeReport(asset, budget) {
  const limit = Math.min(budget.maxFileMB, MAX_ANALYZE_MB);
  return {
    version: REPORT_VERSION,
    filename: asset.filename,
    fileBytes: asset.size,
    status: 'fail',
    error: `File too large to analyze (Asset Gate analyzes files up to ${MAX_ANALYZE_MB} MB)`,
    checks: [{ id: 'fileSize', label: 'File size', status: 'fail', actual: `${(asset.size / 1e6).toFixed(1)} MB`, limit: `≤ ${limit} MB`, parts: [], fix: 'Compress textures (KTX2/WebP) or meshes (Draco/meshopt), or split the asset.' }],
    stats: null,
    meshes: [],
    validator: { version: null, errors: 0, warnings: 0, infos: 0, messages: [] },
    budget,
    analyzedAt: new Date().toISOString(),
    durationMs: 0,
  };
}
