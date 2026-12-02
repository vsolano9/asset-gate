/**
 * Tells the user when a check finishes while the work item is open. Jira re-reads
 * the sidebar status (jira:issueContext dynamic properties) only on load, expand
 * and collapse, and a background script cannot refresh it ("view is not
 * refreshable", verified 2026-12-02). So the invisible watcher follows the
 * verdict and raises a Jira flag when it settles to a new result.
 */
import { createPoller } from './poller.js';

const POLL_MS = 4000;
const MAX_POLLS = 45; // about 3 minutes per chain
const SETTLED = new Set(['pass', 'fail']);

/**
 * @param {{ fetchVerdict: () => Promise<{verdict: string, blocking?: string[]}>,
 *           notify: (result) => void,
 *           onIssueChanged: (fn) => any,
 *           log?: (m) => void }} deps
 * @returns {() => void} stop
 */
export function startStatusWatcher({ fetchVerdict, notify, onIssueChanged, log = () => {} }) {
  let shown = null; // the verdict the user has already seen (the sidebar shows it on load)
  const poller = createPoller({
    fetchState: fetchVerdict,
    onResult: (result) => {
      if (shown === null) shown = result.verdict;
      else if (result.verdict !== shown) {
        shown = result.verdict;
        if (SETTLED.has(result.verdict)) notify(result);
      }
    },
    onError: (error) => log(`Asset Gate: status check failed: ${error?.message ?? error}`),
    shouldContinue: ({ verdict }) => verdict === 'pending',
    onIdle: () => {},
    intervalMs: POLL_MS,
    maxPolls: MAX_POLLS,
  });
  poller.restart();
  // A new attachment shows up as an issue update a few seconds after the upload.
  const subscription = onIssueChanged(() => poller.restart());
  return () => {
    poller.dispose();
    Promise.resolve(subscription).then((s) => s?.unsubscribe?.());
  };
}

/** Flag content for a settled verdict. */
export function flagFor({ verdict, blocking = [] }) {
  if (verdict === 'pass') {
    return { appearance: 'success', title: 'Asset Gate: ready for build', description: 'Every 3D attachment on this work item passed the asset budget.' };
  }
  const files = blocking.length > 3 ? `${blocking.slice(0, 3).join(', ')} and ${blocking.length - 3} more` : blocking.join(', ');
  return {
    appearance: 'error',
    title: 'Asset Gate: blocked',
    description: `${files || 'A 3D attachment'} did not pass the asset budget. Open Asset Gate in the sidebar for the report and fixes.`,
  };
}
