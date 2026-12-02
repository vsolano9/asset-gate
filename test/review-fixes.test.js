/**
 * Regression tests for the 2026-12-02 code review: malformed files, report size,
 * GPU instancing, unplaced materials, external resources, quantized bounds,
 * KTX2 attribution, empty scenes, budget validation and the workflow gate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectGltf, readGltfJson, accessorRange } from '../src/lib/gltf-inspect.js';
import { readAccessor } from '../src/lib/gltf-buffers.js';
import { analyzeAsset, fitReport, errorReport, MAX_REPORT_BYTES, REPORT_VERSION } from '../src/lib/analyze.js';
import { runChecks, resolveBudget, parseBudgetInput, MAX_PARTS } from '../src/lib/budgets.js';
import { budgetFingerprint } from '../src/lib/sync.js';
import { gateDecision } from '../src/lib/gate.js';
import { makeCubeGlb } from './fixtures.js';

const web = resolveBudget({});
const check = (checks, id) => checks.find((c) => c.id === id);
const validator = { errors: 0, warnings: 0, messages: [] };
const checksFor = (gltf, budget = web, extra = {}) => runChecks({ inspection: inspectGltf(gltf), images: [], fileBytes: 1000, validator, ...extra }, budget);

/** One triangle-list mesh whose POSITION accessor spans min..max. */
const triangleMesh = (min = [-0.5, 0, -0.5], max = [0.5, 1.8, 0.5], extra = {}) => ({
  accessors: [{ count: 3, min, max, componentType: 5126, type: 'VEC3', ...extra }],
  meshes: [{ name: 'body', primitives: [{ attributes: { POSITION: 0, NORMAL: 0, TEXCOORD_0: 0 } }] }],
});

test('truncated and malformed files never throw', async () => {
  const glb = makeCubeGlb();
  assert.throws(() => readGltfJson(glb.subarray(0, 12)), /truncated/);
  assert.throws(() => readGltfJson(glb.subarray(0, 40)), /truncated/);
  for (const gltf of [{ materials: [null], meshes: [{ primitives: [{ attributes: {}, material: 0 }] }] }, { textures: [null], materials: [{}] }, { nodes: [null, { mesh: 0 }], meshes: [null] }]) {
    const report = await analyzeAsset(Buffer.from(JSON.stringify({ asset: { version: '2.0' }, ...gltf })), web, { filename: 'odd.gltf' });
    assert.ok(['pass', 'fail'].includes(report.status));
  }
  const report = await analyzeAsset(glb.subarray(0, 12), web, { filename: 'cut.glb' });
  assert.equal(report.status, 'fail');
});

test('EXT_mesh_gpu_instancing multiplies triangles, keeps one draw call and grows bounds', () => {
  const gltf = {
    ...triangleMesh([0, 0, 0], [1, 1, 1]),
    nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }],
    scenes: [{ nodes: [0] }],
  };
  gltf.accessors.push({ count: 1000, min: [0, 0, 0], max: [99, 0, 9], componentType: 5126, type: 'VEC3' });
  const facts = inspectGltf(gltf);
  assert.equal(facts.sceneTriangles, 1000);
  assert.equal(facts.drawCalls, 1);
  assert.deepEqual(facts.bounds.size, [100, 1, 10]);
  assert.equal(facts.meshes[0].instances, 1000);
});

/** A data-URI buffer holding float32 values, with one accessor per [type, values] entry. */
function withFloatAccessors(gltf, entries) {
  const floats = entries.flatMap(([, values]) => values.flat());
  const buffer = Buffer.from(new Float32Array(floats).buffer);
  gltf.buffers = [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString('base64')}` }];
  gltf.bufferViews = [];
  let offset = 0;
  return entries.map(([type, values]) => {
    const size = values.flat().length * 4;
    gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: size });
    gltf.accessors.push({ bufferView: gltf.bufferViews.length - 1, componentType: 5126, count: values.length, type });
    offset += size;
    return gltf.accessors.length - 1;
  });
}

test('GPU instancing uses the real per-instance transforms', () => {
  // A 100 m mesh drawn at 1 % scale (really 1 m) twice, 10 m apart, without accessor min/max.
  const gltf = { ...triangleMesh([0, 0, 0], [100, 100, 100]), scenes: [{ nodes: [0] }] };
  const [t, s] = withFloatAccessors(gltf, [['VEC3', [[0, 0, 0], [10, 0, 0]]], ['VEC3', [[0.01, 0.01, 0.01], [0.01, 0.01, 0.01]]]]);
  gltf.nodes = [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: t, SCALE: s } } } }];
  assert.deepEqual(readAccessor(gltf, t, null), [[0, 0, 0], [10, 0, 0]]);
  const facts = inspectGltf(gltf);
  assert.deepEqual(facts.bounds.size.map((v) => Number(v.toFixed(3))), [11, 1, 1]);
  assert.equal(facts.meshes[0].drawCalls, 1);
});

test('draw-call fixes blame meshes by draw calls, not by instance count', () => {
  const gltf = { ...triangleMesh([0, 0, 0], [1, 1, 1]), scenes: [{ nodes: [0, 1, 2, 3] }] };
  gltf.meshes.push({ name: 'rock', primitives: [{ attributes: { POSITION: 0, NORMAL: 0, TEXCOORD_0: 0 } }] });
  gltf.meshes[0].name = 'grass';
  gltf.accessors.push({ count: 1000, min: [0, 0, 0], max: [10, 0, 10], componentType: 5126, type: 'VEC3' });
  gltf.nodes = [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }, { mesh: 1 }, { mesh: 1 }, { mesh: 1 }];
  const c = check(checksFor(gltf, resolveBudget({ maxDrawCalls: 2 })), 'drawCalls');
  assert.equal(c.actual, '4');
  assert.equal(c.parts[0].name, 'rock');
  assert.match(c.fix, /rock \(3\), grass \(1\)/);
});

test('a non-array extensionsUsed and an oversized report never crash', async () => {
  const meshes = Array.from({ length: 300 }, (_, i) => ({ name: `m${i}_${'n'.repeat(1000)}`, primitives: [{ attributes: { POSITION: 0 } }] }));
  const gltf = { asset: { version: '2.0' }, extensionsUsed: {}, accessors: [{ count: 3, min: [0, 0, 0], max: [1, 1, 1] }], meshes, nodes: meshes.map((_, i) => ({ mesh: i })) };
  const report = await analyzeAsset(Buffer.from(JSON.stringify(gltf)), web, { filename: 'odd.gltf' });
  assert.deepEqual(report.stats.extensionsUsed, []);
  assert.ok(fitReport(report));
});

test('materials of meshes that are not in the scene do not count', () => {
  const gltf = {
    accessors: [{ count: 3, min: [0, 0, 0], max: [1, 1, 1] }],
    materials: [{ name: 'skin' }, { name: 'lod_unused' }],
    meshes: [{ name: 'body', primitives: [{ attributes: { POSITION: 0, NORMAL: 0, TEXCOORD_0: 0 }, material: 0 }] }, { name: 'lod1', primitives: [{ attributes: { POSITION: 0 }, material: 1 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  assert.equal(inspectGltf(gltf).materialCount, 1);
  assert.equal(check(checksFor(gltf, resolveBudget({ maxMaterials: 1 })), 'materials').status, 'pass');
});

test('external buffers or images fail the self-contained check whatever the validator allows', () => {
  const gltf = { ...triangleMesh(), nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], buffers: [{ uri: 'body.bin', byteLength: 4 }], images: [{ uri: 'albedo_8k.png' }, { uri: 'data:image/png;base64,AAAA' }] };
  const c = check(checksFor(gltf, resolveBudget({ maxValidatorErrors: 1000 })), 'selfContained');
  assert.equal(c.status, 'fail');
  assert.match(c.fix, /body\.bin, albedo_8k\.png/);
  assert.equal(check(checksFor({ ...triangleMesh(), nodes: [{ mesh: 0 }] }), 'selfContained').status, 'pass');
});

test('normalized quantized positions are dequantized (no false centimetre failure)', () => {
  assert.deepEqual(accessorRange({ min: [-32767, 0, -32767], max: [32767, 32767, 32767], componentType: 5122, normalized: true }), { min: [-1, 0, -1], max: [1, 1, 1] });
  const gltf = { ...triangleMesh([-32767, 0, -32767], [32767, 32767, 32767], { componentType: 5122, normalized: true }), nodes: [{ mesh: 0, scale: [0.9, 1.8, 0.9] }], scenes: [{ nodes: [0] }] };
  assert.equal(check(checksFor(gltf), 'scale').status, 'pass');
  assert.equal(inspectGltf(gltf).bounds.size[1].toFixed(2), '1.80');
});

test('KTX2 and material-extension textures are attributed to the meshes using them', () => {
  const gltf = {
    ...triangleMesh(),
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    images: [{ name: 'albedo.ktx2', mimeType: 'image/ktx2' }, { name: 'coat.png' }],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }, { source: 1 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: 1 } } } }],
  };
  gltf.meshes[0].primitives[0].material = 0;
  const images = [{ index: 0, width: 8192, height: 8192 }, { index: 1, width: 4096, height: 4096 }];
  const c = check(checksFor(gltf, web, { images }), 'textureSize');
  assert.equal(c.status, 'fail');
  assert.deepEqual(c.parts.map((p) => p.name), ['body']);
  assert.deepEqual(inspectGltf(gltf).textureUsage, { 0: [0], 1: [0] });
});

test('an empty scene fails instead of passing', () => {
  const c = check(checksFor({ asset: { version: '2.0' } }), 'triangles');
  assert.equal(c.status, 'fail');
  assert.match(c.fix, /no triangles/);
});

test('parts are capped and large reports are trimmed to fit storage', async () => {
  const meshes = Array.from({ length: 3000 }, (_, i) => ({ name: `piece_${i}_${'x'.repeat(40)}`, primitives: [{ attributes: { POSITION: 0 } }] }));
  const gltf = { asset: { version: '2.0' }, accessors: [{ count: 3, min: [0, 0, 0], max: [1, 1, 1] }], meshes, nodes: meshes.map((_, i) => ({ mesh: i })), scenes: [{ nodes: meshes.map((_, i) => i) }] };
  const report = await analyzeAsset(Buffer.from(JSON.stringify(gltf)), web, { filename: 'kit.gltf' });
  const normals = check(report.checks, 'normals');
  assert.equal(normals.parts.length, MAX_PARTS);
  assert.equal(normals.partsMore, 3000 - MAX_PARTS);
  assert.ok(report.meshes.length <= 200);
  const fitted = fitReport(report);
  assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= MAX_REPORT_BYTES);
  const huge = { ...report, validator: { ...report.validator, messages: Array.from({ length: 50 }, () => ({ message: 'm'.repeat(9000) })) } };
  const trimmed = fitReport(huge);
  assert.ok(trimmed.trimmed && Buffer.byteLength(JSON.stringify(trimmed)) <= MAX_REPORT_BYTES);
});

test('budget input is validated with a message per field', () => {
  assert.deepEqual(parseBudgetInput({ preset: 'mobile', maxTriangles: '30000', requireUVs: false }), { stored: { preset: 'mobile', maxTriangles: 30000, requireUVs: false }, errors: {} });
  const bad = parseBudgetInput({ maxTriangles: 0, maxFileMB: 500, minSizeM: 5, maxSizeM: 2, preset: 'nope' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['maxFileMB', 'maxTriangles', 'minSizeM', 'preset']);
  assert.match(bad.errors.maxTriangles, /between 1 and 10,000,000/);
});

test('workflow gate decides from app-owned reports only', () => {
  const fp = budgetFingerprint(web);
  const report = (status, fingerprint = fp) => ({ version: REPORT_VERSION, status, budgetFingerprint: fingerprint });
  const files = [{ id: '1', filename: 'hero.glb' }, { id: '2', filename: 'notes.txt' }];
  assert.deepEqual(gateDecision([files[1]], new Map(), fp), { result: true, verdict: 'none', missing: [] });
  assert.equal(gateDecision(files, new Map([['1', null]]), fp).verdict, 'pending');
  assert.equal(gateDecision(files, new Map([['1', report('pass')]]), fp).result, true);
  const failing = gateDecision(files, new Map([['1', report('fail')]]), fp);
  assert.equal(failing.result, false);
  assert.match(failing.errorMessage, /hero\.glb did not pass the asset budget/);
  const missing = gateDecision(files, new Map([['1', null]]), fp);
  assert.deepEqual([missing.result, missing.missing], [false, ['1']]);
  assert.match(missing.errorMessage, /still being checked/);
  assert.equal(gateDecision(files, new Map([['1', report('pass', 'old-budget')]]), fp).result, false, 'a pass under another budget is stale');
  const broken = { ...errorReport({ filename: 'hero.glb' }, web, 'download failed'), budgetFingerprint: fp };
  assert.match(gateDecision(files, new Map([['1', broken]]), fp).errorMessage, /hero\.glb could not be analyzed/);
});

test('KTX2 texture sizes are read from the KTX2 header (the validator cannot decode them)', async () => {
  const ktx2 = new Uint8Array(32);
  ktx2.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(ktx2.buffer).setUint32(20, 4096, true);
  new DataView(ktx2.buffer).setUint32(24, 2048, true);
  const gltf = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_texture_basisu'],
    images: [{ uri: `data:image/ktx2;base64,${Buffer.from(ktx2).toString('base64')}`, mimeType: 'image/ktx2' }],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }],
  };
  const report = await analyzeAsset(Buffer.from(JSON.stringify(gltf)), web, { filename: 'k.gltf' });
  assert.deepEqual(report.stats.images.map((i) => [i.width, i.height, i.mimeType]), [[4096, 2048, 'image/ktx2']]);
  const sizeCheck = check(report.checks, 'textureSize');
  assert.equal(sizeCheck.status, 'fail');
  assert.equal(check(report.checks, 'powerOfTwo').status, 'pass');
});
