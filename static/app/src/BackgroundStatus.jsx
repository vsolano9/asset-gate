import { useEffect } from 'react';
import { invoke, events, showFlag, rovo, view } from '@forge/bridge';
import { startStatusWatcher, flagFor } from './statusWatcher.js';

/** Invisible issue-view module: raises a Jira flag when an Asset Gate check finishes. */
export default function BackgroundStatus() {
  useEffect(() => {
    let flagCount = 0;
    const notify = async (result) => {
      const context = await view.getContext().catch(() => null);
      const issueKey = context?.extension?.issue?.key;
      const flag = flagFor(result);
      showFlag({
        id: `asset-gate-${(flagCount += 1)}`,
        ...flag,
        isAutoDismiss: result.verdict === 'pass',
        actions: issueKey && result.verdict === 'fail'
          ? [{ text: 'Ask Tech Art Reviewer', onClick: () => rovo.open({ type: 'forge', agentKey: 'tech-art-reviewer', agentName: 'Tech Art Reviewer', prompt: `Why did the 3D assets on ${issueKey} fail Asset Gate, and how do I fix them?` }).catch(() => {}) }]
          : [],
      });
    };
    return startStatusWatcher({
      fetchVerdict: () => invoke('getVerdict'),
      notify,
      onIssueChanged: (fn) => events.on('JIRA_ISSUE_CHANGED', fn),
      log: (message) => console.warn(message),
    });
  }, []);
  return null;
}
