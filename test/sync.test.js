import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncIssue, summarize, isCurrentReport, budgetFingerprint } from '../src/lib/sync.js';
import { resolveBudget } from '../src/lib/budgets.js';
import { makeCubeGlb } from './fixtures.js';

function fakeDeps(attachments, files, { budget = {}, property = null } = {}) {
  const reports = new Map();
  const calls = { download: 0, setProperty: [] };
  let prop = property;
  const deps = {
    getIssue: async () => ({ id: '100', key: 'ART-1', projectId: '10000', attachments, property: prop }),
    getBudget: async () => resolveBudget(budget),
    download: async (id) => { calls.download++; if (!files[id]) throw new Error('gone'); return files[id]; },
    // Reports are addressed by (issueId, attachmentId); the map is keyed by attachment id.
    getReport: async (_issueId, id) => reports.get(id) ?? null,
    saveReport: async (_issueId, id, r) => { if (deps.failSave) throw new Error('storage down'); reports.set(id, r); },
    deleteReport: async (_issueId, id) => reports.delete(id),
    listReportIds: async () => [...reports.keys()],
    setProperty: async (_id, value) => { prop = value; calls.setProperty.push(value); },
    log: () => {},
  };
  return { deps, reports, calls, prop: () => prop };
}

const att = (id, filename, size = 1000) => ({ id, filename, size });

test('analyzes glTF attachments only and publishes pending then final gate', async () => {
  const { deps, calls, prop } = fakeDeps(
    [att('1', 'good.glb'), att('2', 'notes.txt'), att('3', 'huge.glb')],
    { '1': makeCubeGlb(), '3': makeCubeGlb({ scale: 1000 }) },
  );
  const out = await syncIssue(deps, '100');
  assert.equal(out.analyzed, 2);
  assert.equal(calls.setProperty[0].gate, 'pending');
  assert.equal(prop().gate, 'fail');
  assert.deepEqual(prop().results, { '1': { s: 'pass', f: 'good.glb' }, '3': { s: 'fail', f: 'huge.glb' } });
});

test('second sync reuses reports; budget change re-analyzes', async () => {
  const files = { '1': makeCubeGlb() };
  const { deps, calls } = fakeDeps([att('1', 'a.glb')], files);
  await syncIssue(deps, '100');
  await syncIssue(deps, '100');
  assert.equal(calls.download, 1);
  deps.getBudget = async () => resolveBudget({ maxTriangles: 5 });
  const out = await syncIssue(deps, '100');
  assert.equal(calls.download, 2);
  assert.equal(out.summary.gate, 'fail');
});

test('orphan reports are found in storage, not in the editable property', async () => {
  const { deps, reports } = fakeDeps([att('1', 'a.glb')], { '1': makeCubeGlb() }, { property: { results: {} } });
  reports.set('77', { version: 6, status: 'pass' });
  await syncIssue(deps, '100');
  assert.ok(!reports.has('77'));
  assert.ok(reports.has('1'));
});

test('removed attachments drop out; no assets means gate none', async () => {
  const { deps, reports, prop } = fakeDeps([att('1', 'a.glb')], { '1': makeCubeGlb() });
  await syncIssue(deps, '100');
  assert.ok(reports.has('1'));
  deps.getIssue = async () => ({ id: '100', key: 'ART-1', projectId: '10000', attachments: [], property: prop() });
  const out = await syncIssue(deps, '100');
  assert.equal(out.summary.gate, 'none');
  assert.ok(!reports.has('1'));
});

test('download failure stores an error report, fails the gate and is not retried in a loop', async () => {
  const { deps, prop, reports, calls } = fakeDeps([att('9', 'missing.glb')], {});
  await syncIssue(deps, '100');
  assert.deepEqual(prop().results['9'], { s: 'error', f: 'missing.glb' });
  assert.equal(prop().gate, 'fail');
  const report = reports.get('9');
  assert.equal(report.status, 'error');
  assert.match(report.error, /could not be downloaded \(gone\)/);
  await syncIssue(deps, '100');
  assert.equal(calls.download, 1, 'a fresh error report is current, so a plain sync does not download again');
  const fp = budgetFingerprint(resolveBudget({}));
  assert.ok(isCurrentReport(report, fp, Date.parse(report.retryAt) - 1000));
  assert.ok(!isCurrentReport(report, fp, Date.parse(report.retryAt) + 1000), 'a download failure becomes stale and is retried on its own');
  await syncIssue(deps, '100', { force: true });
  assert.equal(calls.download, 2, 'Re-check retries it at once');
});

test('a truncated GLB becomes a failing report instead of an exception', async () => {
  const truncated = makeCubeGlb().subarray(0, 12);
  const { deps, prop, reports } = fakeDeps([att('4', 'broken.glb')], { '4': truncated });
  await syncIssue(deps, '100');
  assert.equal(prop().results['4'].s, 'fail');
  assert.equal(reports.get('4').checks[0].id, 'format');
});

test('a report that cannot be saved publishes error', async () => {
  const { deps, prop } = fakeDeps([att('1', 'a.glb')], { '1': makeCubeGlb() });
  deps.failSave = true;
  await syncIssue(deps, '100');
  assert.equal(prop().results['1'].s, 'error');
});

test('oversized files are not downloaded', async () => {
  const { deps, calls, prop } = fakeDeps([att('5', 'scan.glb', 200 * 1024 * 1024)], {});
  await syncIssue(deps, '100');
  assert.equal(calls.download, 0);
  assert.equal(prop().results['5'].s, 'fail');
});

test('summarize gate precedence', () => {
  assert.equal(summarize({}).gate, 'none');
  assert.equal(summarize({ a: { s: 'pass' }, b: { s: 'pending' } }).gate, 'pending');
  assert.equal(summarize({ a: { s: 'fail' }, b: { s: 'pending' } }).gate, 'fail');
});
