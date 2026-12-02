/**
 * Read-only access to glTF binary data: the GLB BIN chunk, base64 data-URI
 * buffers, accessor values and KTX2 image headers. Used where the JSON alone is
 * not enough (per-instance transforms, KTX2 texture sizes). Pure, no I/O.
 */

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_BIN = 0x004e4942; // "BIN" followed by a zero byte
const KTX2_IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
/** componentType -> [byte size, DataView getter, divisor when normalized] */
const COMPONENT_TYPES = {
  5120: [1, 'getInt8', 127],
  5121: [1, 'getUint8', 255],
  5122: [2, 'getInt16', 32767],
  5123: [2, 'getUint16', 65535],
  5125: [4, 'getUint32', null],
  5126: [4, 'getFloat32', null],
};
/** Accessors longer than this are not read (the caller falls back to an approximation). */
export const MAX_ACCESSOR_COUNT = 200_000;

/** The binary chunk of a GLB (buffer 0), or null for .gltf JSON or a GLB without one. */
export function readGlbBinary(bytes) {
  if (!bytes || bytes.byteLength < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) return null;
  const binStart = 20 + view.getUint32(12, true);
  if (binStart + 8 > bytes.byteLength || view.getUint32(binStart + 4, true) !== CHUNK_BIN) return null;
  return bytes.subarray(binStart + 8, Math.min(bytes.byteLength, binStart + 8 + view.getUint32(binStart, true)));
}

const decodedUris = new WeakMap();

/** Bytes of buffer `index`: the GLB BIN chunk for an embedded buffer, or a decoded data URI. */
export function bufferBytes(gltf, index, binary) {
  const buffer = gltf.buffers?.[index];
  if (!buffer) return null;
  if (buffer.uri === undefined) return index === 0 ? binary : null;
  const match = typeof buffer.uri === 'string' ? /^data:[^,]*;base64,(.*)$/s.exec(buffer.uri) : null;
  if (!match) return null;
  if (!decodedUris.has(buffer)) decodedUris.set(buffer, new Uint8Array(Buffer.from(match[1], 'base64')));
  return decodedUris.get(buffer);
}

/** Bytes of a buffer view, or null when its buffer is external or out of range. */
function bufferViewBytes(gltf, viewIndex, binary) {
  const view = gltf.bufferViews?.[viewIndex];
  const buffer = view ? bufferBytes(gltf, view.buffer ?? 0, binary) : null;
  if (!buffer) return null;
  const start = view.byteOffset ?? 0;
  const end = start + (view.byteLength ?? 0);
  return end <= buffer.byteLength ? buffer.subarray(start, end) : null;
}

/**
 * Accessor values as an array of tuples (normalized integers dequantized), or
 * null when the data is sparse, external, too long or out of range.
 */
export function readAccessor(gltf, index, binary) {
  const accessor = gltf.accessors?.[index];
  const components = COMPONENTS[accessor?.type];
  const type = COMPONENT_TYPES[accessor?.componentType];
  if (!components || !type || accessor.sparse || !Number.isInteger(accessor.count) || accessor.count > MAX_ACCESSOR_COUNT) return null;
  const bytes = bufferViewBytes(gltf, accessor.bufferView, binary);
  if (!bytes) return null;
  const [size, getter, divisor] = type;
  const stride = gltf.bufferViews[accessor.bufferView].byteStride || size * components;
  const offset = accessor.byteOffset ?? 0;
  if (accessor.count && offset + stride * (accessor.count - 1) + size * components > bytes.byteLength) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
  const scale = accessor.normalized && divisor ? (v) => Math.max(v / divisor, -1) : (v) => v;
  return Array.from({ length: accessor.count }, (_, i) =>
    Array.from({ length: components }, (_, c) => scale(view[getter](i * stride + c * size, true))),
  );
}

/** Width and height from a KTX2 header, or null when the bytes are not KTX2. */
export function ktx2Size(bytes) {
  if (!bytes || bytes.byteLength < 28 || KTX2_IDENTIFIER.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, 28);
  return { width: view.getUint32(20, true), height: view.getUint32(24, true) };
}

/** Bytes of an image stored in a buffer view or a base64 data URI. */
function imageBytes(gltf, image, binary) {
  if (typeof image?.uri === 'string') {
    const match = /^data:[^,]*;base64,(.*)$/s.exec(image.uri);
    return match ? new Uint8Array(Buffer.from(match[1].slice(0, 64), 'base64')) : null;
  }
  return Number.isInteger(image?.bufferView) ? bufferViewBytes(gltf, image.bufferView, binary) : null;
}

/**
 * Sizes of KTX2 textures, which the Khronos validator does not decode.
 * @returns {Array<{index, width, height, mimeType}>}
 */
export function ktx2ImageSizes(gltf, binary) {
  return (gltf.images ?? []).flatMap((image, index) => {
    const size = ktx2Size(imageBytes(gltf, image, binary));
    return size ? [{ index, ...size, mimeType: 'image/ktx2' }] : [];
  });
}
