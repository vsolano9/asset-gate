/**
 * Thin wrappers over the Jira REST API used by Asset Gate.
 * asApp() is used from background jobs (triggers, queue consumers);
 * user-facing entry points first prove access with asUser() (see access.js).
 */
import api, { route } from '@forge/api';

export const PROPERTY_KEY = 'asset-gate';

async function ok(res, what) {
  if (res.ok) return res;
  const body = await res.text().catch(() => '');
  throw new Error(`${what} failed: HTTP ${res.status} ${body.slice(0, 300)}`);
}

/** Issue id, key, project and attachment list. */
export async function getIssueAttachments(issueIdOrKey) {
  const res = await ok(
    await api.asApp().requestJira(route`/rest/api/3/issue/${issueIdOrKey}?fields=attachment,project&properties=${PROPERTY_KEY}`),
    `Reading issue ${issueIdOrKey}`,
  );
  const issue = await res.json();
  return {
    id: issue.id,
    key: issue.key,
    projectId: issue.fields.project.id,
    projectKey: issue.fields.project.key,
    attachments: (issue.fields.attachment ?? []).map((a) => ({ id: String(a.id), filename: a.filename, size: a.size, mimeType: a.mimeType, created: a.created })),
    property: issue.properties?.[PROPERTY_KEY] ?? null,
  };
}

/** Downloads attachment bytes. */
export async function downloadAttachment(attachmentId) {
  const res = await ok(await api.asApp().requestJira(route`/rest/api/3/attachment/content/${attachmentId}`), `Downloading attachment ${attachmentId}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Writes the issue property Jira expressions (workflow validator, JQL) read. */
export async function setIssueProperty(issueId, value) {
  await ok(
    await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}/properties/${PROPERTY_KEY}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    }),
    `Writing property on issue ${issueId}`,
  );
}

/** Project id and key for a project key or id. */
export async function getProject(projectIdOrKey) {
  const res = await ok(await api.asApp().requestJira(route`/rest/api/3/project/${projectIdOrKey}`), `Reading project ${projectIdOrKey}`);
  const project = await res.json();
  return { id: project.id, key: project.key, name: project.name };
}
