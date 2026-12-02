/**
 * Loads the work item's Asset Gate state and keeps it fresh through one poller:
 * it polls while assets are being checked, restarts on JIRA_ISSUE_CHANGED, and
 * carries a Re-check until its job has rewritten the summary and every asset settled.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, events } from '@forge/bridge';
import { createPoller } from './poller.js';
import { isSettled } from './assetState.js';

const POLL_MS = 4000;
const MAX_POLLS = 45; // about 3 minutes per chain
const RECHECK_TIMEOUT_MS = 3 * 60 * 1000;

const messageOf = (error) => error?.message ?? String(error);

/**
 * A queued Re-check is done once the summary differs from the one the server saw
 * when it queued the job (`since`; the job always rewrites it) and nothing is pending.
 */
const recheckFinished = (state, recheck) => (state.summary?.updated ?? null) !== recheck.since && isSettled(state);

/**
 * Re-check lifecycle in recheckRef: { deadline } from the click, then
 * { deadline, since, chainId } once the server queued the job. Only a queued
 * Re-check is ever judged finished, and only its own polling chain can end it.
 */
export function useIssueState() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [rechecking, setRechecking] = useState(false);
  const [cooldown, startCooldown] = useCooldown();
  const restartRef = useRef(null);
  const recheckRef = useRef(null);

  const endRecheck = useCallback(() => {
    recheckRef.current = null;
    setRechecking(false);
  }, []);

  useEffect(() => {
    const poller = createPoller({
      fetchState: () => invoke('getIssueState'),
      onResult: (next) => {
        setState(next);
        setError(null);
        const recheck = recheckRef.current;
        if (recheck?.chainId !== undefined && (recheckFinished(next, recheck) || Date.now() >= recheck.deadline)) endRecheck();
      },
      onError: (e) => setError(messageOf(e)),
      shouldContinue: (next) => recheckRef.current !== null || !isSettled(next),
      onIdle: (chainId) => {
        if (recheckRef.current?.chainId === chainId) endRecheck();
      },
      intervalMs: POLL_MS,
      maxPolls: MAX_POLLS,
    });
    // A restart during a queued Re-check hands the Re-check to the new chain.
    const restart = () => {
      const chainId = poller.restart();
      if (recheckRef.current?.chainId !== undefined) recheckRef.current.chainId = chainId;
      return chainId;
    };
    restartRef.current = restart;
    restart();
    const subscription = events.on('JIRA_ISSUE_CHANGED', restart);
    return () => {
      poller.dispose();
      subscription.then((s) => s.unsubscribe());
    };
  }, [endRecheck]);

  const recheck = async () => {
    if (recheckRef.current) return;
    recheckRef.current = { deadline: Date.now() + RECHECK_TIMEOUT_MS };
    setRechecking(true);
    try {
      const outcome = await invoke('revalidate');
      if (!outcome?.queued) {
        endRecheck();
        startCooldown(outcome?.retryAfterSeconds ?? 30);
        return;
      }
      recheckRef.current = { ...recheckRef.current, since: outcome.since ?? null, chainId: null };
      restartRef.current();
    } catch (e) {
      endRecheck();
      setError(messageOf(e));
    }
  };

  return { state, error, rechecking, cooldown, recheck };
}

/**
 * Countdown after the server refused a Re-check: null, or { total, left } seconds,
 * recomputed from the deadline once a second so it does not drift.
 */
function useCooldown() {
  const [cooldown, setCooldown] = useState(null);
  useEffect(() => {
    if (!cooldown) return undefined;
    const timer = setTimeout(() => {
      const left = Math.ceil((cooldown.until - Date.now()) / 1000);
      setCooldown(left > 0 ? { ...cooldown, left } : null);
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  const start = useCallback((seconds) => {
    const total = Math.max(1, Math.ceil(seconds));
    setCooldown({ until: Date.now() + total * 1000, total, left: total });
  }, []);
  return [cooldown, start];
}
