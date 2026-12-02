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

/** Every stored report key of an issue, collected across pages before anything is deleted. */
async function reportKeys(issueId) {
  const keys = [];
  let cursor;
  do {
    let query = kvs.query().where('key', WhereConditions.beginsWith(reportPrefix(issueId))).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany();
    keys.push(...page.results.map((r) => r.key));
    cursor = page.results.length ? page.nextCursor : undefined;
  } while (cursor);
  return keys;
}

/** Attachment ids that have a stored report on an issue. */
export async function listReportIds(issueId) {
  return (await reportKeys(issueId)).map((key) => key.slice(reportPrefix(issueId).length));
}

/** Deletes every report of an issue (the issue itself was deleted). Returns the count. */
export async function deleteIssueReports(issueId) {
  const keys = await reportKeys(issueId);
  for (const key of keys) await kvs.delete(key);
  return keys.length;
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
