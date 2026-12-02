// Unit tests for the panel's pure modules (poller, verdicts, budget form). No browser needed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
const src = new URL('../static/app/src/', import.meta.url).href;
const { createPoller } = await import(src + 'poller.js');
const { assetStatus, panelVerdict, isSettled, previewTarget, PREVIEW_AUTO, PREVIEW_HIDDEN } = await import(src + 'assetState.js');
const { validateBudgetForm, toStoredBudget } = await import(src + 'budgetForm.js');

const flush = () => new Promise((r) => setImmediate(r));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

function makePoller(overrides = {}) {
  const log = { results: [], errors: [], idle: 0, fetches: 0 };
  const poller = createPoller({
    fetchState: async () => { log.fetches += 1; return { n: log.fetches }; },
    onResult: (r) => log.results.push(r),
    onError: (e) => log.errors.push(e),
    shouldContinue: () => true,
    onIdle: (chainId) => { log.idle += 1; log.idleChain = chainId; },
    intervalMs: 1000,
    maxPolls: 5,
    ...overrides,
  });
  return { poller, log };
}

test('poller stops at the cap and reports idle once with its chain id', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { poller, log } = makePoller();
  const chainId = poller.restart();
  for (let i = 0; i < 10; i++) { await flush(); mock.timers.tick(1000); }
  await flush();
  assert.equal(log.fetches, 5);
  assert.equal(log.idle, 1);
  assert.equal(log.idleChain, chainId);
  mock.timers.reset();
});

test('dispose during an in-flight fetch drops the result and schedules nothing', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const pending = deferred();
  const { poller, log } = makePoller({ fetchState: () => { log.fetches += 1; return pending.promise; } });
  poller.restart();
  poller.dispose();
  pending.resolve({ late: true });
  await flush();
  mock.timers.tick(5000);
  await flush();
  assert.equal(log.results.length, 0);
  assert.equal(log.fetches, 1);
  assert.equal(log.idle, 0);
  assert.equal(poller.restart(), null, 'no-op after dispose');
  await flush();
  assert.equal(log.fetches, 1);
  mock.timers.reset();
});

test('restart mid-chain keeps exactly one chain', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { poller, log } = makePoller({ maxPolls: 100 });
  poller.restart(); await flush();
  poller.restart(); poller.restart(); await flush();
  const afterRestarts = log.fetches; // 3 immediate fetches
  for (let i = 0; i < 4; i++) { mock.timers.tick(1000); await flush(); }
  assert.equal(log.fetches - afterRestarts, 4, 'one fetch per interval, not three');
  poller.dispose();
  mock.timers.reset();
});

test('stale in-flight result of a cancelled chain is ignored', async () => {
  const first = deferred();
  let call = 0;
  const { poller, log } = makePoller({ fetchState: () => (++call === 1 ? first.promise : Promise.resolve({ fresh: true })), shouldContinue: () => false });
  poller.restart();
  poller.restart();
  await flush();
  first.resolve({ stale: true });
  await flush();
  assert.deepEqual(log.results, [{ fresh: true }]);
  assert.equal(log.idle, 1);
});

test('fetch errors are reported and retried within the cap', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { poller, log } = makePoller({ fetchState: async () => { log.fetches += 1; throw new Error('boom'); }, maxPolls: 3 });
  poller.restart();
  for (let i = 0; i < 5; i++) { await flush(); mock.timers.tick(1000); }
  await flush();
  assert.equal(log.errors.length, 3);
  assert.equal(log.idle, 1);
  mock.timers.reset();
});

const asset = (id, s, status, stats = { triangles: 1 }) => ({ attachment: { id }, entry: { s }, report: status ? { status, stats } : null });

test('asset status: running/failed job outranks the report; report beats the entry otherwise', () => {
  assert.equal(assetStatus(asset('1', 'pending', 'fail')), 'pending');
  assert.equal(assetStatus(asset('1', 'error', 'pass')), 'error');
  assert.equal(assetStatus(asset('1', 'pass', 'fail')), 'fail');
  assert.equal(assetStatus(asset('1', 'fail', 'pass')), 'pass');
  assert.equal(assetStatus(asset('1', 'pass', null)), 'pending');
  assert.equal(assetStatus(asset('1', 'error', null)), 'error');
});

test('header verdict ignores the property gate', () => {
  assert.equal(panelVerdict({ assets: [], stale: false }), null);
  assert.equal(panelVerdict({ summary: { gate: 'pass' }, assets: [asset('1', 'pass', 'fail')], stale: false }), 'fail');
  assert.equal(panelVerdict({ summary: { gate: 'fail' }, assets: [asset('1', 'fail', 'pass')], stale: false }), 'pass');
  assert.equal(panelVerdict({ assets: [asset('1', 'pass', 'pass'), asset('2', 'pending', null)], stale: false }), 'pending');
  assert.equal(panelVerdict({ assets: [asset('1', 'pass', 'pass')], stale: true }), 'pending');
  assert.equal(panelVerdict({ assets: [asset('1', 'error', null), asset('2', 'pending', null)], stale: false }), 'fail');
  assert.equal(isSettled({ assets: [asset('1', 'pass', 'pass'), asset('2', 'error', null)], stale: false }), true);
  assert.equal(isSettled({ assets: [asset('1', 'pass', 'pass')], stale: true }), false);
});

test('preview target: first failing, user choice, hidden, error excluded', () => {
  const assets = [asset('1', 'pass', 'pass'), asset('2', 'fail', 'fail'), asset('3', 'error', 'fail'), asset('4', 'pending', null)];
  assert.equal(previewTarget(assets, PREVIEW_AUTO), '2');
  assert.equal(previewTarget(assets, '1'), '1');
  assert.equal(previewTarget(assets, '3'), '2', 'error asset is not previewable');
  assert.equal(previewTarget(assets, PREVIEW_HIDDEN), null);
  // During a re-check every entry is pending but stored reports keep the target in place.
  assert.equal(previewTarget(assets.map((a) => ({ ...a, entry: { s: 'pending' } })), PREVIEW_AUTO), '2');
});

const fields = { maxTriangles: { label: 'T', min: 1, max: 10_000_000 }, minSizeM: { label: 'a', min: 0, max: 10_000 }, maxSizeM: { label: 'b', min: 0.001, max: 100_000 } };
const preset = { maxTriangles: 50000, minSizeM: 0.01, maxSizeM: 50 };

test('budget form validation', () => {
  assert.deepEqual(validateBudgetForm({}, fields, preset), {});
  assert.deepEqual(validateBudgetForm({ maxTriangles: '  ' }, fields, preset), {});
  assert.match(validateBudgetForm({ maxTriangles: '0' }, fields, preset).maxTriangles, /from 1 to 10,000,000/);
  assert.match(validateBudgetForm({ maxTriangles: 'abc' }, fields, preset).maxTriangles, /number/);
  assert.match(validateBudgetForm({ minSizeM: '60' }, fields, preset).minSizeM, /less than .*50 m/);
  assert.match(validateBudgetForm({ minSizeM: '5', maxSizeM: '5' }, fields, preset).minSizeM, /less than/);
  assert.deepEqual(validateBudgetForm({ minSizeM: '1', maxSizeM: '200' }, fields, preset), {});
  assert.deepEqual(toStoredBudget({ preset: 'web', maxTriangles: '30000', minSizeM: '', requireUVs: false }, fields), { preset: 'web', maxTriangles: 30000, requireUVs: false });
});

test('status watcher notifies once when a check settles to a new verdict', async () => {
  const { startStatusWatcher, flagFor } = await import(src + 'statusWatcher.js');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const verdicts = ['none', 'pending', 'pending', 'fail'];
    let calls = 0;
    const notified = [];
    let issueChanged;
    const stop = startStatusWatcher({
      fetchVerdict: async () => ({ verdict: verdicts[Math.min(calls++, verdicts.length - 1)], blocking: ['curator_v1_export.glb'] }),
      notify: (result) => notified.push(result.verdict),
      onIssueChanged: (fn) => { issueChanged = fn; return { unsubscribe() {} }; },
    });
    await flush();
    assert.deepEqual(notified, [], 'the verdict on load is what the sidebar already shows');
    issueChanged(); // a file was attached
    await flush();
    mock.timers.tick(4000); await flush();
    assert.deepEqual(notified, [], 'pending is not announced');
    mock.timers.tick(4000); await flush();
    assert.deepEqual(notified, ['fail'], 'the settled result is announced once');
    mock.timers.tick(4000); await flush();
    assert.equal(calls, 4, 'polling stops once settled');
    stop();
    assert.match(flagFor({ verdict: 'fail', blocking: ['a.glb', 'b.glb', 'c.glb', 'd.glb'] }).description, /a\.glb, b\.glb, c\.glb and 1 more did not pass/);
    assert.equal(flagFor({ verdict: 'pass' }).appearance, 'success');
  } finally {
    mock.timers.reset();
  }
});
