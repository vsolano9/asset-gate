/**
 * One polling chain at a time. restart() cancels the running chain, including the
 * result of a request still in flight, starts a new one and returns its id;
 * dispose() stops for good (restart then returns null).
 *
 * A chain fetches at once, then every `intervalMs` while `shouldContinue(result)`
 * holds, for at most `maxPolls` fetches. A failed fetch is reported and retried
 * within the same cap. `onIdle(chainId)` runs when a chain ends on its own (not when cancelled).
 */
export function createPoller({ fetchState, onResult, onError, shouldContinue, onIdle, intervalMs, maxPolls }) {
  let chain = 0;
  let timer = null;
  let disposed = false;

  const cancel = () => {
    chain += 1;
    clearTimeout(timer);
    timer = null;
  };

  const poll = async (chainId, pollsDone) => {
    let keepGoing = true;
    try {
      const result = await fetchState();
      if (chainId !== chain) return;
      onResult(result);
      keepGoing = shouldContinue(result);
    } catch (error) {
      if (chainId !== chain) return;
      onError(error);
    }
    if (keepGoing && pollsDone + 1 < maxPolls) {
      timer = setTimeout(() => poll(chainId, pollsDone + 1), intervalMs);
    } else {
      onIdle(chainId);
    }
  };

  return {
    restart() {
      if (disposed) return null;
      cancel();
      poll(chain, 0);
      return chain;
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}
