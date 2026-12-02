/**
 * The workflow gate decision. It reads only Asset Gate's own reports (Forge KVS,
 * writable by the app alone), so editing the issue property cannot fake a pass.
 */
import { isGltfName } from './analyze.js';
import { isCurrentReport } from './sync.js';

const names = (assets) => assets.map((a) => a.filename).join(', ');

/**
 * @param {Array<{id, filename}>} attachments all attachments of the work item
 * @param {Map<string, object|null>} reports report per attachment id (null when missing)
 * @param {string} fingerprint current budget fingerprint
 * @returns {{result: boolean, verdict: 'none'|'pass'|'fail'|'pending', errorMessage?: string, missing: string[]}}
 *   missing = attachment ids without a current report
 */
export function gateDecision(attachments, reports, fingerprint) {
  const assets = attachments.filter((a) => isGltfName(a.filename));
  const status = (a) => {
    const report = reports.get(a.id);
    return isCurrentReport(report, fingerprint) ? report.status : 'pending';
  };
  const failed = assets.filter((a) => status(a) === 'fail');
  const broken = assets.filter((a) => status(a) === 'error');
  const pending = assets.filter((a) => status(a) === 'pending');
  const missing = pending.map((a) => a.id);
  const problems = [
    failed.length && `${names(failed)} did not pass the asset budget. See the Asset Gate panel for fixes.`,
    broken.length && `${names(broken)} could not be analyzed. Re-export as .glb or press Re-check in the Asset Gate panel.`,
    pending.length && `${names(pending)} ${pending.length === 1 ? 'is' : 'are'} still being checked. Try again in a minute.`,
  ].filter(Boolean);
  const verdict = !assets.length ? 'none' : failed.length || broken.length ? 'fail' : pending.length ? 'pending' : 'pass';
  return problems.length ? { result: false, verdict, errorMessage: `Asset Gate: ${problems.join(' ')}`, missing } : { result: true, verdict, missing };
}
