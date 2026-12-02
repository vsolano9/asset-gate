/**
 * Builds small, valid GLB files in memory so tests need no binary fixtures.
 * makeCubeGlb() writes a unit cube (12 triangles) with optional normals, UVs,
 * node scale and an embedded PNG of the requested size.
 */
import { deflateSync } from 'node:zlib';

function pad4(buf, fill = 0) {
  const rem = buf.length % 4;
  return rem ? Buffer.concat([buf, Buffer.alloc(4 - rem, fill)]) : buf;
}

/** Smallest valid PNG of the given size (grey, RGB, unfiltered). */
export function makePng(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3, 128);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * @param {{normals?: boolean, uvs?: boolean, scale?: number, texture?: [number, number]|null, copies?: number}} opts
 */
export function makeCubeGlb({ normals = true, uvs = true, scale = 1, texture = [64, 64], copies = 1 } = {}) {
  // 24 vertices (4 per face) so normals and UVs are per face.
  const faces = [
    [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
    [[-1, 0, 0], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]]],
    [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]]],
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
  ];
  const pos = [], nor = [], uv = [], idx = [];
  faces.forEach(([n, quad], f) => {
    quad.forEach((p, i) => {
      pos.push(...p.map((v) => v * 0.5));
      nor.push(...n);
      uv.push(i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0);
    });
    const b = f * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });

  const views = [];
  const accessors = [];
  const chunks = [];
  let offset = 0;
  const addView = (buf, target) => {
    const padded = pad4(buf);
    views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
    chunks.push(padded);
    offset += padded.length;
    return views.length - 1;
  };
  const f32 = (arr) => Buffer.from(new Float32Array(arr).buffer);
  const attributes = {};
  attributes.POSITION = accessors.push({ bufferView: addView(f32(pos), 34962), componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }) - 1;
  if (normals) attributes.NORMAL = accessors.push({ bufferView: addView(f32(nor), 34962), componentType: 5126, count: 24, type: 'VEC3' }) - 1;
  if (uvs) attributes.TEXCOORD_0 = accessors.push({ bufferView: addView(f32(uv), 34962), componentType: 5126, count: 24, type: 'VEC2' }) - 1;
  const indices = accessors.push({ bufferView: addView(Buffer.from(new Uint16Array(idx).buffer), 34963), componentType: 5123, count: 36, type: 'SCALAR' }) - 1;

  const gltf = {
    asset: { version: '2.0', generator: 'asset-gate tests' },
    scene: 0,
    scenes: [{ nodes: Array.from({ length: copies }, (_, i) => i) }],
    nodes: Array.from({ length: copies }, (_, i) => ({ mesh: 0, name: `Cube${i}`, translation: [i * 2 * scale, 0, 0], scale: [scale, scale, scale] })),
    meshes: [{ name: 'Cube', primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ name: 'Grey', pbrMetallicRoughness: { metallicFactor: 0 } }],
    accessors,
    bufferViews: views,
  };
  if (texture && uvs) {
    const image = gltf.images = [{ name: `tex_${texture[0]}x${texture[1]}`, mimeType: 'image/png', bufferView: addView(makePng(...texture)) }];
    void image;
    gltf.textures = [{ source: 0 }];
    gltf.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
  }
  const bin = Buffer.concat(chunks);
  gltf.buffers = [{ byteLength: bin.length }];
  const json = pad4(Buffer.from(JSON.stringify(gltf)), 0x20);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(json.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(bin.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  return new Uint8Array(Buffer.concat([header, jh, json, bh, bin]));
}
