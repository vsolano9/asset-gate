import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAsset, isGltfName } from '../src/lib/analyze.js';
import { resolveBudget, meshFromPointer } from '../src/lib/budgets.js';
import { makeCubeGlb } from './fixtures.js';

const check = (report, id) => report.checks.find((c) => c.id === id);

test('clean cube passes the web budget with Khronos validation clean', async () => {
  const report = await analyzeAsset(makeCubeGlb(), resolveBudget({}), { filename: 'cube.glb' });
  assert.equal(report.validator.errors, 0, JSON.stringify(report.validator.messages));
  assert.equal(report.status, 'pass', JSON.stringify(report.checks.filter((c) => c.status !== 'pass')));
  assert.equal(report.stats.triangles, 12);
  assert.deepEqual(report.stats.bounds.size.map((v) => +v.toFixed(3)), [1, 1, 1]);
  assert.deepEqual(report.stats.images, [{ index: 0, width: 64, height: 64, mimeType: 'image/png' }]);
});

test('centimetre export fails scale with a cm hint', async () => {
  const report = await analyzeAsset(makeCubeGlb({ scale: 100 }), resolveBudget({ maxSizeM: 10 }), { filename: 'big.glb' });
  const scale = check(report, 'scale');
  assert.equal(scale.status, 'fail');
  assert.match(scale.fix, /centimetres/);
  assert.equal(report.status, 'fail');
});

test('missing normals and UVs are attributed to the mesh', async () => {
  const report = await analyzeAsset(makeCubeGlb({ normals: false, uvs: false, texture: null }), resolveBudget({}), {});
  for (const id of ['normals', 'uvs']) {
    const c = check(report, id);
    assert.equal(c.status, 'fail', id);
    assert.deepEqual(c.parts, [{ kind: 'mesh', index: 0, name: 'Cube' }]);
  }
});

test('oversized and non-power-of-two textures fail with the using mesh', async () => {
  const report = await analyzeAsset(makeCubeGlb({ texture: [3000, 1000] }), resolveBudget({ preset: 'web' }), {});
  assert.equal(check(report, 'textureSize').status, 'fail');
  assert.equal(check(report, 'powerOfTwo').status, 'fail');
  assert.deepEqual(check(report, 'textureSize').parts.map((p) => p.name), ['Cube']);
});

test('triangle budget counts instances and names heaviest meshes', async () => {
  const report = await analyzeAsset(makeCubeGlb({ copies: 5 }), resolveBudget({ maxTriangles: 50 }), {});
  assert.equal(report.stats.triangles, 60);
  const tris = check(report, 'triangles');
  assert.equal(tris.status, 'fail');
  assert.match(tris.fix, /Cube \(60\)/);
  assert.equal(report.stats.drawCalls, 5);
});

test('garbage bytes produce a failing report, not a crash', async () => {
  const report = await analyzeAsset(new TextEncoder().encode('not a model'), resolveBudget({}), { filename: 'x.glb' });
  assert.equal(report.status, 'fail');
  assert.ok(report.validator.errors > 0);
});

test('resolveBudget ignores out-of-range overrides and unknown presets', () => {
  const b = resolveBudget({ preset: 'nope', maxTriangles: -5, maxTextureSize: '1024', requireUVs: false });
  assert.equal(b.preset, 'web');
  assert.equal(b.maxTriangles, 50000);
  assert.equal(b.maxTextureSize, 1024);
  assert.equal(b.requireUVs, false);
});

test('helpers', () => {
  assert.equal(meshFromPointer('/meshes/3/primitives/0/attributes/NORMAL'), 3);
  assert.equal(meshFromPointer('/images/1'), null);
  assert.ok(isGltfName('Hero.GLB'));
  assert.ok(!isGltfName('hero.fbx'));
});
