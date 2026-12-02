/**
 * Forge Key-Value Store persistence: full reports per attachment, budgets per
 * project and small rate-limit timestamps. Only the app can write here, so the
 * workflow validator trusts these reports (not the user-editable issue property).
 */
import { kvs, WhereConditions } from '@forge/kvs';
import { resolveBudget } from './budgets.js';

const reportPrefix = (issueId) => `report:${issueId}:`;
const reportKey = (issueId, attachmentId) => `${reportPrefix(issueId)}${attachmentId}`;
const legacyReportKey = (attachmentId) => `report:${attachmentId}`; // before report version 6
const budgetKey = (projectId) => `budget:${projectId}`;
const throttleKey = (name) => `throttle:${name}`;

export async function saveReport(issueId, attachmentId, report) {
  await kvs.set(reportKey(issueId, attachmentId), report);
  await kvs.delete(legacyReportKey(attachmentId)).catch(() => {});
}

export async function getReport(issueId, attachmentId) {
  return (await kvs.get(reportKey(issueId, attachmentId))) ?? null;
}

export async function deleteReport(issueId, attachmentId) {
  await kvs.delete(reportKey(issueId, attachmentId));
  await kvs.delete(legacyReportKey(attachmentId)).catch(() => {});
}

/** Deletes every report of an issue (the issue itself was deleted). Returns the count. */
export async function deleteIssueReports(issueId) {
  let deleted = 0;
  for (;;) {
    const page = await kvs.query().where('key', WhereConditions.beginsWith(reportPrefix(issueId))).limit(100).getMany();
    for (const { key } of page.results) await kvs.delete(key);
    deleted += page.results.length;
    if (!page.nextCursor || !page.results.length) return deleted;
  }
}

/** Stored overrides for a project (raw, unresolved). */
export async function getStoredBudget(projectId) {
  return (await kvs.get(budgetKey(projectId))) ?? {};
}

/** Resolved budget (preset merged with overrides) for a project. */
export async function getBudget(projectId) {
  return resolveBudget(await getStoredBudget(projectId));
}

export async function saveBudget(projectId, stored) {
  await kvs.set(budgetKey(projectId), stored);
  return resolveBudget(stored);
}

/**
 * Allows an action at most once per `seconds` for a name (for example one forced
 * re-check per work item). Returns { allowed, retryAfterSeconds }.
 */
export async function claimThrottle(name, seconds, now = Date.now()) {
  const last = (await kvs.get(throttleKey(name))) ?? 0;
  const wait = Math.ceil((last + seconds * 1000 - now) / 1000);
  if (wait > 0) return { allowed: false, retryAfterSeconds: wait };
  await kvs.set(throttleKey(name), now, { ttl: { value: Math.max(60, seconds), unit: 'SECONDS' } });
  return { allowed: true, retryAfterSeconds: 0 };
}
