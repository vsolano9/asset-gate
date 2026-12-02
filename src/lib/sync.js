/**
 * Brings one issue's Asset Gate state up to date: analyzes glTF attachments that
 * have no current report, forgets removed ones, and rewrites the issue summary.
 * Dependencies are injected so the logic is unit tested without Forge.
 */
import { isGltfName, analyzeAsset, REPORT_VERSION } from './analyze.js';

export const MAX_ANALYZE_BYTES = 100 * 1024 * 1024;

/** Compact summary stored as a Jira issue property (read by Jira expressions). */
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
 * @param {object} deps { getIssue, download, getBudget, getReport, saveReport, deleteReport, setProperty, log }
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
    if (!currentIds.has(id)) await deps.deleteReport(id);
  }

  const results = {};
  const todo = [];
  for (const asset of assets) {
    const report = force ? null : await deps.getReport(asset.id);
    if (report && report.version === REPORT_VERSION && report.budgetFingerprint === fingerprint) {
      results[asset.id] = { s: report.status, f: asset.filename };
    } else {
      results[asset.id] = { s: 'pending', f: asset.filename };
      todo.push(asset);
    }
  }
  // Publish "pending" first so the panel and the workflow gate reflect work in progress.
  if (todo.length) await deps.setProperty(issue.id, summarize(results));

  for (const asset of todo) {
    let report;
    try {
      if (asset.size > MAX_ANALYZE_BYTES) {
        report = tooLargeReport(asset, budget);
      } else {
        const bytes = await deps.download(asset.id);
        report = await analyzeAsset(bytes, budget, { filename: asset.filename });
      }
      report.budgetFingerprint = fingerprint;
      report.attachmentId = asset.id;
      report.issueKey = issue.key;
      await deps.saveReport(asset.id, report);
      results[asset.id] = { s: report.status, f: asset.filename };
    } catch (error) {
      deps.log?.(`Asset Gate: analysis of ${asset.filename} (${asset.id}) failed: ${error.message}`);
      results[asset.id] = { s: 'error', f: asset.filename };
    }
  }

  const summary = summarize(results);
  const changed = JSON.stringify(stripTime(summary)) !== JSON.stringify(stripTime(issue.property));
  if (changed || todo.length) await deps.setProperty(issue.id, summary);
  return { issueKey: issue.key, analyzed: todo.length, summary };
}

function stripTime(summary) {
  if (!summary) return null;
  const { updated, ...rest } = summary;
  void updated;
  return rest;
}

function tooLargeReport(asset, budget) {
  return {
    version: REPORT_VERSION,
    filename: asset.filename,
    fileBytes: asset.size,
    status: 'fail',
    error: 'File too large to analyze',
    checks: [{ id: 'fileSize', label: 'File size', status: 'fail', actual: `${(asset.size / 1e6).toFixed(1)} MB`, limit: `≤ ${budget.maxFileMB} MB`, parts: [], fix: 'Compress or split the asset.' }],
    stats: null,
    meshes: [],
    validator: { errors: 0, warnings: 0, infos: 0, messages: [] },
    budget,
    analyzedAt: new Date().toISOString(),
    durationMs: 0,
  };
}
