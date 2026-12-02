/**
 * Asset budgets and the checks that compare an inspected asset against them.
 * Pure functions: input is the inspection plus validator facts, output is a list
 * of checks with the parts of the model that caused each failure.
 */

export const PRESETS = {
  web: {
    label: 'Web / three.js',
    maxTriangles: 50000,
    maxTextureSize: 2048,
    maxMaterials: 4,
    maxDrawCalls: 16,
    maxFileMB: 10,
    requireNormals: true,
    requireUVs: true,
    requirePowerOfTwo: true,
    maxValidatorErrors: 0,
    minSizeM: 0.01,
    maxSizeM: 50,
  },
  mobile: {
    label: 'Mobile game',
    maxTriangles: 20000,
    maxTextureSize: 1024,
    maxMaterials: 2,
    maxDrawCalls: 8,
    maxFileMB: 5,
    requireNormals: true,
    requireUVs: true,
    requirePowerOfTwo: true,
    maxValidatorErrors: 0,
    minSizeM: 0.01,
    maxSizeM: 50,
  },
  desktop: {
    label: 'PC / console',
    maxTriangles: 150000,
    maxTextureSize: 4096,
    maxMaterials: 8,
    maxDrawCalls: 32,
    maxFileMB: 60,
    requireNormals: true,
    requireUVs: true,
    requirePowerOfTwo: false,
    maxValidatorErrors: 0,
    minSizeM: 0.01,
    maxSizeM: 200,
  },
};

export const DEFAULT_PRESET = 'web';

/** Numeric budget fields, with the bounds the settings form accepts. */
export const BUDGET_FIELDS = {
  maxTriangles: { label: 'Max triangles (scene)', min: 1, max: 10_000_000 },
  maxTextureSize: { label: 'Max texture size (px)', min: 16, max: 16384 },
  maxMaterials: { label: 'Max materials', min: 1, max: 256 },
  maxDrawCalls: { label: 'Max draw calls', min: 1, max: 4096 },
  maxFileMB: { label: 'Max file size (MB)', min: 0.1, max: 100 },
  maxValidatorErrors: { label: 'Max glTF validator errors', min: 0, max: 1000 },
  minSizeM: { label: 'Min longest side (m)', min: 0, max: 10_000 },
  maxSizeM: { label: 'Max longest side (m)', min: 0.001, max: 100_000 },
};
export const BUDGET_FLAGS = {
  requireNormals: 'Require normals',
  requireUVs: 'Require UVs (TEXCOORD_0)',
  requirePowerOfTwo: 'Require power-of-two textures',
};

const isPreset = (key) => typeof key === 'string' && Object.hasOwn(PRESETS, key);

/** Merges a stored budget over its preset; out-of-range values are clamped to the field's range. */
export function resolveBudget(stored = {}) {
  const presetKey = isPreset(stored.preset) ? stored.preset : DEFAULT_PRESET;
  const budget = { ...PRESETS[presetKey], preset: presetKey };
  for (const [field, spec] of Object.entries(BUDGET_FIELDS)) {
    const value = Number(stored[field]);
    if (stored[field] !== undefined && stored[field] !== null && stored[field] !== '' && Number.isFinite(value)) {
      budget[field] = Math.min(spec.max, Math.max(spec.min, value));
    }
  }
  for (const flag of Object.keys(BUDGET_FLAGS)) {
    if (typeof stored[flag] === 'boolean') budget[flag] = stored[flag];
  }
  if (budget.minSizeM > budget.maxSizeM) budget.minSizeM = 0;
  return budget;
}

/**
 * Validates budget settings from the settings form.
 * @returns {{stored: object, errors: Object<string,string>}} stored overrides, and a message per invalid field
 */
export function parseBudgetInput(input = {}) {
  const stored = {};
  const errors = {};
  if (input.preset !== undefined) {
    if (isPreset(input.preset)) stored.preset = input.preset;
    else errors.preset = 'Unknown preset.';
  }
  for (const [field, spec] of Object.entries(BUDGET_FIELDS)) {
    const raw = input[field];
    if (raw === undefined || raw === null || raw === '') continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value >= spec.min && value <= spec.max) stored[field] = value;
    else errors[field] = `${spec.label} must be between ${spec.min.toLocaleString('en-US')} and ${spec.max.toLocaleString('en-US')}.`;
  }
  for (const flag of Object.keys(BUDGET_FLAGS)) {
    if (typeof input[flag] === 'boolean') stored[flag] = input[flag];
  }
  const effective = { ...PRESETS[stored.preset ?? DEFAULT_PRESET], ...stored };
  if (!errors.minSizeM && !errors.maxSizeM && effective.minSizeM >= effective.maxSizeM) {
    errors.minSizeM = `Min longest side must be smaller than the max longest side (${effective.maxSizeM} m).`;
  }
  return { stored, errors };
}

const isPowerOfTwo = (n) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
const meshPart = (mesh, primitives) => ({ kind: 'mesh', index: mesh.index, name: mesh.name, ...(primitives ? { primitives } : {}) });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(2));
/** Checks list at most this many parts (plus a count of the rest) so reports stay small. */
export const MAX_PARTS = 20;

/** Extracts the mesh index from a validator JSON pointer such as /meshes/3/primitives/0. */
export function meshFromPointer(pointer) {
  const match = /^\/meshes\/(\d+)/.exec(pointer ?? '');
  return match ? Number(match[1]) : null;
}

/**
 * Runs every budget check.
 * @param {object} facts { inspection, images: [{index,width,height,mimeType}], fileBytes, validator: {errors, warnings, messages} }
 * @param {object} budget resolved budget
 * @returns {Array<{id,label,status,actual,limit,parts,partsMore?,fix}>}
 */
export function runChecks(facts, budget) {
  const { inspection, images = [], fileBytes, validator } = facts;
  const checks = [];
  const add = (check) => {
    const parts = check.parts ?? [];
    checks.push({ ...check, parts: parts.slice(0, MAX_PARTS), ...(parts.length > MAX_PARTS ? { partsMore: parts.length - MAX_PARTS } : {}) });
  };

  // glTF validity (Khronos validator)
  const errorMessages = (validator?.messages ?? []).filter((m) => m.severity === 0);
  add({
    id: 'validator',
    label: 'Valid glTF 2.0 (Khronos validator)',
    status: validator.errors <= budget.maxValidatorErrors ? 'pass' : 'fail',
    actual: `${validator.errors} errors, ${validator.warnings} warnings`,
    limit: `≤ ${budget.maxValidatorErrors} errors`,
    parts: dedupeParts(errorMessages.map((m) => meshFromPointer(m.pointer)).filter((i) => i !== null).map((i) => inspection.meshes[i]).filter(Boolean).map((m) => meshPart(m))),
    fix: errorMessages.slice(0, 3).map((m) => `${m.code}: ${m.message}${m.pointer ? ` (${m.pointer})` : ''}`).join('\n') || null,
  });

  // Attachments are single files: external buffers or images can never be loaded.
  const external = inspection.externalUris ?? [];
  add({
    id: 'selfContained',
    label: 'Self-contained file',
    status: external.length ? 'fail' : 'pass',
    actual: external.length ? `${plural(external.length, 'external file', 'external files')}` : 'everything embedded',
    limit: 'buffers and images embedded',
    fix: external.length
      ? `Export as glTF Binary (.glb) so buffers and textures are embedded. Referenced: ${external.slice(0, 5).join(', ')}${external.length > 5 ? ', …' : ''}.`
      : null,
  });

  // File size
  const fileMB = fileBytes / 1e6;
  add({
    id: 'fileSize',
    label: 'File size',
    status: fileMB <= budget.maxFileMB ? 'pass' : 'fail',
    actual: `${fileMB.toFixed(2)} MB`,
    limit: `≤ ${fmt(budget.maxFileMB)} MB`,
    fix: fileMB > budget.maxFileMB ? 'Compress textures (KTX2/WebP) or meshes (Draco/meshopt), or split the asset.' : null,
  });

  // Triangle budget: name the heaviest meshes when over
  const heaviest = [...inspection.meshes].filter((m) => m.instances > 0).sort((a, b) => b.triangles * b.instances - a.triangles * a.instances);
  const overTris = inspection.sceneTriangles > budget.maxTriangles;
  const empty = inspection.sceneTriangles === 0;
  add({
    id: 'triangles',
    label: 'Triangle count',
    status: overTris || empty ? 'fail' : 'pass',
    actual: empty ? '0 (nothing to draw)' : fmt(inspection.sceneTriangles),
    limit: empty ? 'at least 1' : `≤ ${fmt(budget.maxTriangles)}`,
    parts: overTris ? heaviest.slice(0, 5).map((m) => meshPart(m)) : [],
    fix: overTris
      ? `Decimate the heaviest meshes: ${heaviest.slice(0, 3).map((m) => `${m.name} (${fmt(m.triangles * m.instances)})`).join(', ')}.`
      : empty
        ? 'The scene draws no triangles. Export the meshes and make sure they are placed in the default scene.'
        : null,
  });

  // Draw calls: one per primitive per node (a GPU-instanced node draws all its copies in one call).
  const drawCallsOf = (m) => m.drawCalls ?? m.primitives.length * m.instances;
  const overDraws = inspection.drawCalls > budget.maxDrawCalls;
  const byDraws = inspection.meshes.filter((m) => drawCallsOf(m) > 0).sort((a, b) => drawCallsOf(b) - drawCallsOf(a));
  add({
    id: 'drawCalls',
    label: 'Draw calls',
    status: overDraws ? 'fail' : 'pass',
    actual: fmt(inspection.drawCalls),
    limit: `≤ ${fmt(budget.maxDrawCalls)}`,
    parts: overDraws ? byDraws.slice(0, 8).map((m) => meshPart(m)) : [],
    fix: overDraws
      ? `Merge meshes that share a material (or use instancing). Biggest contributors: ${byDraws.slice(0, 3).map((m) => `${m.name} (${drawCallsOf(m)})`).join(', ')}.`
      : null,
  });

  // Materials: keep the most used ones, flag the meshes that use the rest.
  const overMaterials = inspection.materialCount > budget.maxMaterials;
  const usage = (inspection.materials ?? [])
    .map((mat) => ({ ...mat, uses: inspection.meshes.filter((m) => mat.meshes.includes(m.index)).reduce((sum, m) => sum + m.instances, 0) }))
    .filter((mat) => mat.uses > 0)
    .sort((a, b) => b.uses - a.uses);
  const extra = overMaterials ? usage.slice(budget.maxMaterials) : [];
  add({
    id: 'materials',
    label: 'Materials',
    status: overMaterials ? 'fail' : 'pass',
    actual: fmt(inspection.materialCount),
    limit: `≤ ${fmt(budget.maxMaterials)}`,
    // Only the primitives (sub-meshes) that use an over-budget material are flagged.
    parts: inspection.meshes
      .map((m) => ({ m, prims: m.primitives.map((p, i) => (extra.some((mat) => mat.index === p.material) ? i : -1)).filter((i) => i >= 0) }))
      .filter(({ prims }) => prims.length)
      .map(({ m, prims }) => meshPart(m, prims)),
    fix: overMaterials ? `Atlas or merge the least used materials: ${extra.map((m) => m.name).join(', ')}.` : null,
  });

  // Textures: size and power-of-two, attributed to the meshes that use them
  const meshesUsingImage = (imageIndex) => {
    const materials = inspection.textureUsage[imageIndex] ?? [];
    return inspection.meshes.filter((m) => m.primitives.some((p) => materials.includes(p.material)));
  };
  const oversized = images.filter((img) => Math.max(img.width ?? 0, img.height ?? 0) > budget.maxTextureSize);
  add({
    id: 'textureSize',
    label: 'Texture resolution',
    status: oversized.length ? 'fail' : 'pass',
    actual: images.length ? `max ${Math.max(...images.map((i) => Math.max(i.width ?? 0, i.height ?? 0)))} px over ${images.length} images` : 'no images',
    limit: `≤ ${budget.maxTextureSize} px`,
    parts: dedupeParts(oversized.flatMap((img) => meshesUsingImage(img.index)).map((m) => meshPart(m))),
    fix: oversized.length ? `Downscale: ${oversized.map((i) => `${inspection.images[i.index]?.name ?? `image ${i.index}`} (${i.width}×${i.height})`).join(', ')}.` : null,
  });
  if (budget.requirePowerOfTwo) {
    const npot = images.filter((img) => img.width && img.height && !(isPowerOfTwo(img.width) && isPowerOfTwo(img.height)));
    add({
      id: 'powerOfTwo',
      label: 'Power-of-two textures',
      status: npot.length ? 'fail' : 'pass',
      actual: npot.length ? `${npot.length} non-power-of-two` : 'all power-of-two',
      limit: 'width and height 2^n',
      parts: dedupeParts(npot.flatMap((img) => meshesUsingImage(img.index)).map((m) => meshPart(m))),
      fix: npot.length ? `Resize to power-of-two: ${npot.map((i) => `${inspection.images[i.index]?.name ?? `image ${i.index}`} (${i.width}×${i.height})`).join(', ')}.` : null,
    });
  }

  // Attributes
  const missing = (key) => inspection.meshes.filter((m) => m.instances > 0 && m.primitives.some((p) => p.triangles > 0 && !p[key]));
  if (budget.requireNormals) {
    const noNormals = missing('hasNormals');
    add({
      id: 'normals',
      label: 'Normals present',
      status: noNormals.length ? 'fail' : 'pass',
      actual: noNormals.length ? `${plural(noNormals.length, 'mesh', 'meshes')} without normals` : 'all meshes',
      limit: 'every triangle mesh',
      parts: noNormals.map((m) => meshPart(m)),
      fix: noNormals.length ? 'Export with normals (Blender: glTF export, Geometry > Normals).' : null,
    });
  }
  if (budget.requireUVs) {
    const noUVs = missing('hasUVs');
    add({
      id: 'uvs',
      label: 'UVs present',
      status: noUVs.length ? 'fail' : 'pass',
      actual: noUVs.length ? `${plural(noUVs.length, 'mesh', 'meshes')} without UVs` : 'all meshes',
      limit: 'every triangle mesh',
      parts: noUVs.map((m) => meshPart(m)),
      fix: noUVs.length ? 'Unwrap the listed meshes before export.' : null,
    });
  }

  // Real-world scale: glTF units are metres, so a 180 m character means a cm/m mix-up.
  const longest = inspection.bounds ? Math.max(...inspection.bounds.size) : 0;
  const badScale = inspection.bounds && (longest < budget.minSizeM || longest > budget.maxSizeM);
  add({
    id: 'scale',
    label: 'Real-world scale',
    status: !inspection.bounds ? 'warn' : badScale ? 'fail' : 'pass',
    actual: inspection.bounds ? `${inspection.bounds.size.map((v) => v.toFixed(2)).join(' × ')} m` : 'no geometry bounds',
    limit: `longest side ${budget.minSizeM}–${budget.maxSizeM} m`,
    fix: badScale ? scaleHint(longest, budget) : null,
  });

  return checks;
}

function scaleHint(longest, budget) {
  if (longest > budget.maxSizeM && longest / 100 <= budget.maxSizeM && longest / 100 >= budget.minSizeM) {
    return `Longest side is ${longest.toFixed(1)} m: probably exported in centimetres. Apply scale 0.01 or set export units to metres.`;
  }
  if (longest < budget.minSizeM && longest * 100 >= budget.minSizeM) {
    return `Longest side is ${longest.toFixed(4)} m: probably exported with a 0.01 scale. Apply transforms and export in metres.`;
  }
  return `Longest side ${longest.toFixed(3)} m is outside ${budget.minSizeM}–${budget.maxSizeM} m. Check export units and applied scale.`;
}

function dedupeParts(parts) {
  const seen = new Set();
  return parts.filter((p) => {
    const key = `${p.kind}:${p.index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The overall verdict: any failing check fails the asset. */
export function verdict(checks) {
  return checks.some((c) => c.status === 'fail') ? 'fail' : 'pass';
}
