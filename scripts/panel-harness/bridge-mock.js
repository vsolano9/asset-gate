// Stand-in for @forge/bridge. URL parameters choose what it serves:
//   scenario=fail|error|pending|settings   files written by mkstate.mjs (settings renders the settings page)
//   theme=light|dark                       Atlaskit token values from tokens.js
//   revalidate=queue|refuse|slow           refuse answers like the server's re-check rate limit; slow takes
//                                          1.5 s and an earlier sync rewrites the summary meanwhile
//   save=ok|server-error                   server-error answers saveBudgetSettings with a field error
// window.__harness records every call, can fire JIRA_ISSUE_CHANGED and switch the colour mode.
import { parseBudgetInput, resolveBudget } from '../../src/lib/budgets.js';
import { applyTheme } from './tokens.js';

const params = new URLSearchParams(location.search);
const scenario = params.get('scenario') ?? 'fail';
const issueChangedListeners = new Set();
const harness = {
  calls: [],
  issueChanged: () => issueChangedListeners.forEach((listener) => listener()),
  setTheme: applyTheme,
};
window.__harness = harness;

let recheckJob = null; // { polls, startedAt } after a queued revalidate
let earlierSync = null; // summary time written by a sync that finished while a slow revalidate ran

const fetchJson = async (path) => (await fetch(path)).json();

/**
 * A forced re-check as the panel sees it: the first poll still returns the old state
 * (job not started), the next two show every entry pending, then the job is done.
 */
function simulateRecheck(state, job) {
  job.polls += 1;
  if (job.polls === 1) return state;
  const done = job.polls > 3;
  const updated = new Date(job.startedAt + (done ? 20000 : 10000)).toISOString();
  const assets = done ? state.assets : state.assets.map((a) => ({ ...a, entry: { ...a.entry, s: 'pending' } }));
  return { ...state, summary: { ...state.summary, updated }, assets };
}

/** The resolver's own input rules; save=server-error adds an error the client cannot predict. */
function saveBudgetSettings(payload) {
  const { stored, errors } = parseBudgetInput(payload.stored);
  if (params.get('save') === 'server-error') errors.maxDrawCalls = 'Draw calls must be a whole number.';
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, project: { id: '10000', key: 'ART', name: 'Game Art Pipeline' }, stored, budget: resolveBudget(stored), requeued: 3 };
}

const handlers = {
  getIssueState: async () => {
    const state = await fetchJson(`./scenarios/${scenario}.json`);
    if (earlierSync) state.summary = { ...state.summary, updated: earlierSync };
    return recheckJob ? simulateRecheck(state, recheckJob) : state;
  },
  revalidate: async () => {
    const mode = params.get('revalidate');
    if (mode === 'refuse') return { queued: false, retryAfterSeconds: 25 };
    if (mode === 'slow') {
      earlierSync = '2026-12-02T12:00:05.000Z';
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    const since = (await handlers.getIssueState()).summary?.updated ?? null; // read before the job is queued
    recheckJob = { polls: 0, startedAt: Date.now() };
    return { queued: true, since };
  },
  getBudgetSettings: () => fetchJson('./scenarios/settings.json'),
  saveBudgetSettings: async (payload) => saveBudgetSettings(payload),
};

export const invoke = async (name, payload) => {
  harness.calls.push({ name, payload, at: performance.now() });
  return handlers[name](payload);
};

export const events = {
  on: async (name, listener) => {
    if (name === 'JIRA_ISSUE_CHANGED') issueChangedListeners.add(listener);
    return { unsubscribe: () => issueChangedListeners.delete(listener) };
  },
};

export const view = {
  getContext: async () => ({ moduleKey: scenario === 'settings' ? 'asset-gate-settings' : 'asset-gate-panel' }),
  theme: { enable: async () => applyTheme(params.get('theme') === 'dark' ? 'dark' : 'light') },
};

/** Serves the attachment's GLB from dist/glb/<id>.glb. */
export const requestJira = async (path) => fetch(`./glb/${path.split('/').pop()}.glb`);

export const rovo = { open: async () => {} };
