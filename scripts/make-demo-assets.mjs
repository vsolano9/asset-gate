/**
 * Builds the demo asset set from Victor's own shipped game models (Carry Me Out,
 * OpenGameJam 2026). Some are copied as is; others get one realistic export
 * mistake injected by rewriting only the GLB JSON chunk:
 *   - centimetre export: a root node scaled x100
 *   - missing normals:   NORMAL removed from every primitive
 * Usage: node scripts/make-demo-assets.mjs [outDir]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const GAMES = 'D:/Work/Games';
const out = process.argv[2] ?? 'D:/Work/_local/asset-gate-demo';

function readGlb(path) {
  const buf = readFileSync(path);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString('utf8'));
  const rest = buf.subarray(20 + jsonLength); // BIN chunk header + data, untouched
  return { json, rest };
}

function writeGlb(path, { json, rest }) {
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + jsonBuf.length + rest.length, 8);
  header.writeUInt32LE(jsonBuf.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  writeFileSync(path, Buffer.concat([header, jsonBuf, rest]));
}

/** Wraps the scene roots in one node scaled by `factor` (a cm/m export mistake). */
function scaleScene(glb, factor) {
  const { json } = glb;
  const scene = json.scenes[json.scene ?? 0];
  json.nodes.push({ name: 'Export_Root_cm', scale: [factor, factor, factor], children: scene.nodes });
  scene.nodes = [json.nodes.length - 1];
  return glb;
}

/** Drops NORMAL from every primitive (an export with normals unticked). */
function stripNormals(glb) {
  for (const mesh of glb.json.meshes) for (const p of mesh.primitives) delete p.attributes.NORMAL;
  return glb;
}

const assets = [
  { name: 'curator_v1_export.glb', src: `${GAMES}/CarryMeOut/assets/export/characters/CHR_Curator.glb`, edit: (g) => scaleScene(g, 100) },
  { name: 'curator_v2_export.glb', src: `${GAMES}/CarryMeOut/assets/export/characters/CHR_Curator.glb` },
  { name: 'lectern_generated_raw.glb', src: `${GAMES}/OpenGameJam2026/assets-src/models/camp_lectern/source/meshy/01a1f3d4-e935-7661-8fa0-675d5af6b3b3/model.glb` },
  { name: 'lectern_game_ready.glb', src: `${GAMES}/OpenGameJam2026/assets-src/models/camp_lectern/source/meshy/01a1f3d0-19c7-743b-95a0-4addb505bbfe/model.glb` },
  { name: 'delivery_van.glb', src: `${GAMES}/CarryMeOut/assets/export/vehicles/VEH_DeliveryVan.glb` },
  { name: 'museum_modular_kit.glb', src: `${GAMES}/CarryMeOut/assets/export/env/ENV_Kit.glb` },
  { name: 'workbench_export.glb', src: `${GAMES}/CarryMeOut/assets/export/props/PRP_Workbench.glb`, edit: stripNormals },
  { name: 'traveler_hero.glb', src: `${GAMES}/OpenGameJam2026/assets-src/models/char_traveler/export/char_traveler.glb` },
];

mkdirSync(out, { recursive: true });
for (const asset of assets) {
  const target = join(out, asset.name);
  if (asset.edit) writeGlb(target, asset.edit(readGlb(asset.src)));
  else writeFileSync(target, readFileSync(asset.src));
  console.log(target);
}
