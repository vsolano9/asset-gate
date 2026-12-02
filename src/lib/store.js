/**
 * Forge Key-Value Store persistence: full reports per attachment and budgets per project.
 * The compact per-issue summary lives in a Jira issue property (see jira.js) so that
 * Jira expressions (workflow validator) and JQL can read it.
 */
import { kvs } from '@forge/kvs';
import { resolveBudget } from './budgets.js';

const reportKey = (attachmentId) => `report:${attachmentId}`;
const budgetKey = (projectId) => `budget:${projectId}`;

export async function saveReport(attachmentId, report) {
  await kvs.set(reportKey(attachmentId), report);
}

export async function getReport(attachmentId) {
  return (await kvs.get(reportKey(attachmentId))) ?? null;
}

export async function deleteReport(attachmentId) {
  await kvs.delete(reportKey(attachmentId));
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
  const resolved = resolveBudget(stored);
  await kvs.set(budgetKey(projectId), stored);
  return resolved;
}
