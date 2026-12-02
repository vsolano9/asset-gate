/**
 * Authorization checks for user-initiated calls (resolvers and Rovo actions).
 * Background work uses asApp(), so every user entry point must first prove the
 * calling user may see (or administer) the thing it asks about.
 */
import api, { route } from '@forge/api';

export class AccessError extends Error {}

/** Throws unless the current user can browse the issue; returns its id and key. */
export async function assertCanSeeIssue(issueIdOrKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueIdOrKey}?fields=project`);
  if (!res.ok) throw new AccessError(`Issue ${issueIdOrKey} was not found or you do not have permission to see it.`);
  const issue = await res.json();
  return { id: issue.id, key: issue.key, projectId: issue.fields.project.id, projectKey: issue.fields.project.key };
}

/** Throws unless the current user can browse the project. */
export async function assertCanSeeProject(projectIdOrKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectIdOrKey}`);
  if (!res.ok) throw new AccessError(`Project ${projectIdOrKey} was not found or you do not have permission to see it.`);
  const project = await res.json();
  return { id: project.id, key: project.key, name: project.name };
}

/** Throws unless the current user administers the project (or Jira). */
export async function assertCanAdministerProject(projectIdOrKey) {
  const project = await assertCanSeeProject(projectIdOrKey);
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?projectId=${project.id}&permissions=ADMINISTER_PROJECTS,ADMINISTER`);
  const body = res.ok ? await res.json() : { permissions: {} };
  const allowed = body.permissions?.ADMINISTER_PROJECTS?.havePermission || body.permissions?.ADMINISTER?.havePermission;
  if (!allowed) throw new AccessError(`Only administrators of ${project.key} can change its asset budget.`);
  return project;
}
