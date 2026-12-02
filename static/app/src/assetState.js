/**
 * Verdicts the panel derives from what it shows: the per-asset entries and reports.
 * The issue property's own `gate` is never trusted here; it can be stale or written
 * by anyone who can edit the work item.
 */

const SETTLED = new Set(['pass', 'fail', 'error']);

/**
 * 'pass' | 'fail' | 'error' | 'pending' for one { entry, report } pair. A running or
 * failed job (entry) outranks the last stored report; otherwise the report decides.
 */
export function assetStatus({ entry, report }) {
  if (entry?.s === 'pending' || entry?.s === 'error') return entry.s;
  return report?.status ?? 'pending';
}

/** Header verdict: any failure blocks, then anything unfinished is still checking. Null when there are no assets. */
export function panelVerdict(state) {
  if (!state.assets.length) return null;
  const statuses = state.assets.map(assetStatus);
  if (statuses.some((s) => s === 'fail' || s === 'error')) return 'fail';
  if (state.stale || statuses.some((s) => !SETTLED.has(s))) return 'pending';
  return 'pass';
}

/** True when there is nothing left to wait for: every asset has a final verdict and nothing was re-queued. */
export function isSettled(state) {
  return !state.stale && state.assets.every((asset) => SETTLED.has(assetStatus(asset)));
}

/** A readable report with geometry stats is needed before a preview is worth downloading the file. */
export const canPreview = (asset) => assetStatus(asset) !== 'error' && Boolean(asset.report?.stats);

/** Preview choices besides an attachment id. */
export const PREVIEW_AUTO = 'auto';
export const PREVIEW_HIDDEN = 'hidden';

/**
 * The one attachment whose 3D preview is shown. The user's choice wins while it is
 * previewable; otherwise the first failing asset, else the first previewable one.
 * Only stored report verdicts count, so a Re-check (entries pending) does not move it.
 */
export function previewTarget(assets, choice) {
  if (choice === PREVIEW_HIDDEN) return null;
  const previewable = assets.filter(canPreview);
  const chosen = previewable.find((asset) => asset.attachment.id === choice);
  const fallback = previewable.find((asset) => asset.report.status === 'fail') ?? previewable[0];
  return (chosen ?? fallback)?.attachment.id ?? null;
}
