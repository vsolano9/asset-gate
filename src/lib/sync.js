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

/**
 * True when a stored report was made by this version of Asset Gate under this
 * budget and is not a transient error that is due for a retry.
 */
export function isCurrentReport(report, fingerprint, now = Date.now()) {
  if (!report || report.version !== REPORT_VERSION || report.budgetFingerprint !== fingerprint) return false;
  return !(report.retryAt && now >= Date.parse(report.retryAt));
}

/**
 * @param {object} deps { getIssue, download, getBudget, getReport, saveReport, deleteReport, listReportIds, setProperty, log }
 *   Reports are addressed by (issueId, attachmentId).
 * @param {string} issueId
 * @param {{force?: boolean}} options force re-analysis of every asset
 */
export async function syncIssue(deps, issueId, { force = false } = {}) {
  const issue = await deps.getIssue(issueId);
  const budget = await deps.getBudget(issue.projectId);
  const fingerprint = budgetFingerprint(budget);
  const assets = issue.attachments.filter((a) => isGltfName(a.filename));
  // Reports of attachments that no longer exist are deleted (read from storage, not the editable property).
  const currentIds = new Set(assets.map((a) => a.id));
  for (const id of await deps.listReportIds(issue.id)) {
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

/**
 * Downloads and analyzes one attachment; any failure becomes an error report.
 * A failed download is transient (retried automatically); a failure on the
 * bytes themselves would repeat, so it waits for a Re-check.
 */
async function checkAsset(deps, asset, budget) {
  if (asset.size > MAX_ANALYZE_BYTES) return tooLargeReport(asset, budget);
  let bytes;
  try {
    bytes = await deps.download(asset.id);
  } catch (error) {
    deps.log?.(`Asset Gate: download of ${asset.filename} (${asset.id}) failed: ${error.message}`);
    return errorReport(asset, budget, `The file could not be downloaded (${error.message}). Asset Gate retries in a few minutes.`, { transient: true });
  }
  try {
    return await analyzeAsset(bytes, budget, { filename: asset.filename });
  } catch (error) {
    deps.log?.(`Asset Gate: analysis of ${asset.filename} (${asset.id}) failed: ${error.message}`);
    return errorReport(asset, budget, `The file could not be analyzed (${error.message}).`);
  }
}

/**
 * Saves a report (trimmed to fit storage) and returns the status to publish.
 * A report that cannot be trimmed is replaced by a small error report. If even
 * that cannot be saved the status is "error" and the next sync retries; that
 * only happens when storage itself is failing.
 */
async function storeReport(deps, issueId, asset, report, budget) {
  const fitted = trimmedOrError(report, asset, budget);
  try {
    await deps.saveReport(issueId, asset.id, fitted);
    return fitted.status;
  } catch (error) {
    deps.log?.(`Asset Gate: saving the report of ${asset.filename} (${asset.id}) failed: ${error.message}`);
    return 'error';
  }
}

function trimmedOrError(report, asset, budget) {
  let fitted = null;
  try {
    fitted = fitReport(report);
  } catch {
    fitted = null;
  }
  return fitted ?? Object.assign(errorReport(asset, budget, 'The analysis report is too large or malformed to store.'), pick(report));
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
