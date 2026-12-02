// Usage: node mkstate.mjs <a.glb> [b.glb ...]
// Analyzes the files with the real analyzer and writes the harness scenarios:
//   dist/scenarios/fail.json     every file as a card; the summary's gate is forged to "pass"
//   dist/scenarios/error.json    a passing card, an error report card, an error entry without a report
//   dist/scenarios/pending.json  a re-check in progress (old report) and a new upload, stale
//   dist/scenarios/settings.json getBudgetSettings for the settings page
// and dist/glb/<attachment id>.glb for the viewer.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyzeAsset, errorReport, fitReport } from '../../src/lib/analyze.js';
import { resolveBudget, PRESETS, BUDGET_FIELDS, BUDGET_FLAGS } from '../../src/lib/budgets.js';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: node mkstate.mjs <a.glb> [b.glb ...]');
  process.exit(1);
}
const dist = (path) => new URL(`./dist/${path}`, import.meta.url);
mkdirSync(dist('scenarios/'), { recursive: true });
mkdirSync(dist('glb/'), { recursive: true });

const budget = resolveBudget({});
const updated = '2026-12-02T12:00:00.000Z';
const project = { id: '10000', key: 'ART', name: 'Game Art Pipeline' };

/** One analyzed attachment; the report is trimmed like an oversized stored report so checks carry partsMore. */
async function analyzedAsset(file, id) {
  const bytes = new Uint8Array(readFileSync(file));
  const filename = basename(file);
  const report = await analyzeAsset(bytes, budget, { filename });
  copyFileSync(file, dist(`glb/${id}.glb`));
  const stored = fitReport(report, Buffer.byteLength(JSON.stringify(report)) - 1) ?? report;
  return { attachment: { id, filename, size: bytes.byteLength }, entry: { s: report.status, f: filename }, report: stored };
}

const issueState = (assets, extra = {}) => ({
  issueKey: 'ART-4',
  projectKey: project.key,
  summary: { gate: 'pass', results: Object.fromEntries(assets.map((a) => [a.attachment.id, a.entry])), updated },
  assets,
  budget,
  stale: false,
  ...extra,
});

const write = (name, value) => writeFileSync(dist(`scenarios/${name}.json`), JSON.stringify(value));

const analyzed = [];
for (const [i, file] of files.entries()) analyzed.push(await analyzedAsset(file, String(10001 + i)));

write('fail', issueState(analyzed));

const passing = analyzed.find((a) => a.entry.s === 'pass') ?? analyzed[0];
const broken = { id: '20001', filename: 'props_crate_export.glb', size: 4_812_330 };
write(
  'error',
  issueState([
    { attachment: broken, entry: { s: 'error', f: broken.filename }, report: errorReport(broken, budget, 'Attachment download failed (HTTP 503) after 3 attempts.') },
    { attachment: { id: '20002', filename: 'lamp_post.gltf', size: 912_004 }, entry: { s: 'error', f: 'lamp_post.gltf' }, report: null },
    passing,
  ]),
);

const [rechecking] = analyzed;
write(
  'pending',
  issueState(
    [
      { ...rechecking, entry: { ...rechecking.entry, s: 'pending' } },
      { attachment: { id: '30001', filename: 'traveler_hero.glb', size: 6_204_118 }, entry: { s: 'pending', f: 'traveler_hero.glb' }, report: null },
    ],
    { stale: true },
  ),
);

const stored = { preset: 'web', maxTriangles: 30000 };
write('settings', { project, stored, budget: resolveBudget(stored), presets: PRESETS, fields: BUDGET_FIELDS, flags: BUDGET_FLAGS });

console.log(analyzed.map((a) => `${a.attachment.filename}: ${a.entry.s} ${a.report.checks.filter((c) => c.status !== 'pass').map((c) => c.id).join(',')}`).join('\n'));
