/**
 * Pure glTF 2.0 / GLB inspection.
 *
 * Reads the JSON part of a .glb or self-contained .gltf file and returns facts a
 * budget can be checked against: triangle counts per mesh and per scene,
 * world-space bounds in metres, draw calls, materials and primitive attributes.
 * Nothing here touches the network or Forge APIs, so it is unit tested directly.
 */

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

/** Primitive modes that produce triangles, and how to count them from an element count. */
const TRIANGLE_MODES = {
  4: (n) => Math.floor(n / 3), // TRIANGLES
  5: (n) => Math.max(0, n - 2), // TRIANGLE_STRIP
  6: (n) => Math.max(0, n - 2), // TRIANGLE_FAN
};

export class GltfFormatError extends Error {}

/**
 * Returns the parsed glTF JSON from GLB or .gltf bytes.
 * @param {Uint8Array} bytes
 */
export function readGltfJson(bytes) {
  if (bytes.byteLength >= 12) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) === GLB_MAGIC) {
      const chunkLength = view.getUint32(12, true);
      const chunkType = view.getUint32(16, true);
      if (chunkType !== CHUNK_JSON) throw new GltfFormatError('GLB first chunk is not JSON');
      const jsonBytes = bytes.subarray(20, 20 + chunkLength);
      return JSON.parse(new TextDecoder().decode(jsonBytes));
    }
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new GltfFormatError('File is neither a GLB container nor glTF JSON');
  }
}

/** Column-major 4x4 helpers (glTF matrices are column-major). */
const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a, b) {
  const out = new Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

function composeTRS(t = [0, 0, 0], r = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = r;
  const [sx, sy, sz] = s;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
    2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
    2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ];
}

function nodeMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix;
  return composeTRS(node.translation, node.rotation, node.scale);
}

function transformPoint(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

/** Counts triangles of one primitive; points and lines count as zero. */
export function primitiveTriangles(gltf, primitive) {
  const mode = primitive.mode ?? 4;
  const toTriangles = TRIANGLE_MODES[mode];
  if (!toTriangles) return 0;
  const accessorIndex = primitive.indices ?? primitive.attributes?.POSITION;
  const accessor = gltf.accessors?.[accessorIndex];
  return accessor ? toTriangles(accessor.count) : 0;
}

/** Summarises every mesh: triangles, vertices, attributes and materials of its primitives. */
function summariseMeshes(gltf) {
  return (gltf.meshes ?? []).map((mesh, index) => {
    const primitives = (mesh.primitives ?? []).map((p) => {
      const attributes = Object.keys(p.attributes ?? {});
      return {
        triangles: primitiveTriangles(gltf, p),
        vertices: gltf.accessors?.[p.attributes?.POSITION]?.count ?? 0,
        hasNormals: attributes.includes('NORMAL'),
        hasUVs: attributes.includes('TEXCOORD_0'),
        material: p.material ?? null,
      };
    });
    return {
      index,
      name: mesh.name ?? `mesh ${index}`,
      triangles: primitives.reduce((sum, p) => sum + p.triangles, 0),
      vertices: primitives.reduce((sum, p) => sum + p.vertices, 0),
      primitives,
      nodes: [],
      instances: 0,
    };
  });
}

/**
 * Walks the default scene (or all root nodes when no scene is declared) and
 * returns world-space bounds, instanced triangle totals and draw calls.
 */
function walkScene(gltf, meshes) {
  const nodes = gltf.nodes ?? [];
  const sceneIndex = gltf.scene ?? 0;
  let roots = gltf.scenes?.[sceneIndex]?.nodes;
  if (!roots) {
    const children = new Set(nodes.flatMap((n) => n.children ?? []));
    roots = nodes.map((_, i) => i).filter((i) => !children.has(i));
  }

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let sceneTriangles = 0;
  let drawCalls = 0;
  const visited = new Set();

  const visit = (nodeIndex, parentMatrix) => {
    if (visited.has(nodeIndex) || !nodes[nodeIndex]) return; // guards against cyclic files
    visited.add(nodeIndex);
    const node = nodes[nodeIndex];
    const world = multiply(parentMatrix, nodeMatrix(node));
    if (node.mesh !== undefined && meshes[node.mesh]) {
      const mesh = meshes[node.mesh];
      mesh.nodes.push(nodeIndex);
      mesh.instances += 1;
      sceneTriangles += mesh.triangles;
      drawCalls += mesh.primitives.length;
      for (const primitive of gltf.meshes[node.mesh].primitives ?? []) {
        const position = gltf.accessors?.[primitive.attributes?.POSITION];
        if (!position?.min || !position?.max) continue;
        const [x0, y0, z0] = position.min;
        const [x1, y1, z1] = position.max;
        for (const corner of [[x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x0, y0, z1], [x1, y1, z0], [x1, y0, z1], [x0, y1, z1], [x1, y1, z1]]) {
          const p = transformPoint(world, corner);
          for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], p[axis]);
            max[axis] = Math.max(max[axis], p[axis]);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const root of roots) visit(root, identity());

  const hasBounds = Number.isFinite(min[0]);
  const size = hasBounds ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]] : [0, 0, 0];
  return {
    sceneTriangles,
    drawCalls,
    bounds: hasBounds ? { min, max, size } : null,
  };
}

/**
 * Inspects a glTF JSON document and returns the facts used by budgets.
 * @param {object} gltf parsed glTF JSON
 */
export function inspectGltf(gltf) {
  const meshes = summariseMeshes(gltf);
  const scene = walkScene(gltf, meshes);
  const materials = (gltf.materials ?? []).map((m, index) => ({
    index,
    name: m.name ?? `material ${index}`,
    meshes: meshes.filter((mesh) => mesh.primitives.some((p) => p.material === index)).map((mesh) => mesh.index),
  }));
  const usedMaterials = new Set(meshes.flatMap((m) => m.primitives.map((p) => p.material)).filter((m) => m !== null));
  return {
    generator: gltf.asset?.generator ?? null,
    version: gltf.asset?.version ?? null,
    meshes,
    materials,
    materialCount: usedMaterials.size,
    nodeCount: (gltf.nodes ?? []).length,
    animationCount: (gltf.animations ?? []).length,
    skinCount: (gltf.skins ?? []).length,
    imageCount: (gltf.images ?? []).length,
    textures: (gltf.textures ?? []).map((t, index) => ({ index, image: t.source ?? null })),
    images: (gltf.images ?? []).map((img, index) => ({ index, name: img.name ?? img.uri ?? `image ${index}`, mimeType: img.mimeType ?? null })),
    textureUsage: textureUsage(gltf),
    extensionsUsed: gltf.extensionsUsed ?? [],
    extensionsRequired: gltf.extensionsRequired ?? [],
    ...scene,
  };
}

/** Maps image index -> material indices that sample it (through textures). */
function textureUsage(gltf) {
  const usage = {};
  const textures = gltf.textures ?? [];
  (gltf.materials ?? []).forEach((material, materialIndex) => {
    const refs = [];
    const pbr = material.pbrMetallicRoughness ?? {};
    for (const ref of [pbr.baseColorTexture, pbr.metallicRoughnessTexture, material.normalTexture, material.occlusionTexture, material.emissiveTexture]) {
      if (ref && textures[ref.index]?.source !== undefined) refs.push(textures[ref.index].source);
    }
    for (const image of refs) {
      usage[image] = usage[image] ?? [];
      if (!usage[image].includes(materialIndex)) usage[image].push(materialIndex);
    }
  });
  return usage;
}
