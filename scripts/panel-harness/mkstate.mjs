// Usage: node mkstate.mjs <file.glb>  -> writes dist/state.json and dist/kit.glb for the harness page.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { basename } from 'node:path';
import { analyzeAsset } from '../../src/lib/analyze.js';
import { resolveBudget } from '../../src/lib/budgets.js';
const file = process.argv[2];
const bytes = new Uint8Array(readFileSync(file));
const budget = resolveBudget({});
const report = await analyzeAsset(bytes, budget, { filename: basename(file) });
const entry = { s: report.status, f: basename(file) };
const state = { issueKey: 'TEST-1', projectKey: 'TEST', summary: { gate: report.status, results: { 1: entry } }, assets: [{ attachment: { id: '1', filename: basename(file), size: bytes.byteLength }, entry, report }], budget, stale: false };
mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/state.json', import.meta.url), JSON.stringify(state));
copyFileSync(file, new URL('./dist/kit.glb', import.meta.url));
console.log(report.status, report.checks.filter((c) => c.status !== 'pass').map((c) => c.id).join(','));
