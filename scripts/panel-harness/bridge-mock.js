// Stand-in for @forge/bridge: serves the recorded panel state and the real GLB.
export const invoke = async (name) => (name === 'getIssueState' ? (await fetch('./state.json')).json() : { queued: true });
export const events = { on: async () => ({ unsubscribe() {} }) };
export const view = { getContext: async () => ({ moduleKey: 'asset-gate-panel' }), theme: { enable: async () => {} } };
export const requestJira = async () => fetch('./kit.glb');
export const rovo = { open: async () => {} };
