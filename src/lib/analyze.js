/**
 * Turns the bytes of one glTF/GLB attachment into an Asset Gate report:
 * Khronos validation, inspection facts, budget checks and a verdict.
 */
import { validateBytes } from 'gltf-validator';
import { inspectGltf, readGltfJson, GltfFormatError } from './gltf-inspect.js';
import { readGlbBinary, ktx2ImageSizes } from './gltf-buffers.js';
import { runChecks, verdict } from './budgets.js';

export const REPORT_VERSION = 6;
const MAX_MESSAGES = 50;
const MAX_MESHES = 200;
const MAX_IMAGES = 200;
/** Forge KVS values are limited to 240 KiB; reports are trimmed well below that. */
export const MAX_REPORT_BYTES = 200 * 1024;

/** True when a file name looks like a glTF asset Asset Gate should check. */
export function isGltfName(filename) {
  return /\.(glb|gltf)$/i.test(filename ?? '');
}

/**
 * @param {Uint8Array} bytes file contents
 * @param {object} budget resolved budget (see budgets.resolveBudget)
 * @param {{filename?: string}} meta
 */
export async function analyzeAsset(bytes, budget, meta = {}) {
  const started = Date.now();
  let result;
  try {
    result = await validateBytes(bytes, {
      uri: meta.filename,
      maxIssues: 200,
      // Attachments are single files: external buffers/images cannot be resolved.
      externalResourceFunction: (uri) => Promise.reject(new Error(`External resource not available in an attachment: ${uri}`)),
    });
  } catch (error) {
    // The validator throws a plain string when the bytes are not glTF at all.
    const reason = typeof error === 'string' ? error : error?.message ?? String(error);
    const validator = { version: null, errors: 1, warnings: 0, infos: 0, messages: [{ code: 'UNREADABLE', message: reason, severity: 0, pointer: null }] };
    return unreadableReport(bytes, budget, meta, validator, reason, started);
  }

  const messages = (result.issues?.messages ?? []).map((m) => ({
    code: m.code,
    message: m.message,
    severity: m.severity,
    pointer: m.pointer ?? null,
  }));
  const validator = {
    version: result.validatorVersion,
    errors: result.issues?.numErrors ?? 0,
    warnings: result.issues?.numWarnings ?? 0,
    infos: result.issues?.numInfos ?? 0,
    messages,
  };

  let inspection;
  let gltf;
  let binary;
  try {
    gltf = readGltfJson(bytes);
    binary = readGlbBinary(bytes);
    inspection = inspectGltf(gltf, binary);
  } catch (error) {
    // Any malformed structure (truncated GLB, null entries, wrong types) is a failing report, never a crash.
    const reason = error instanceof GltfFormatError ? error.message : `malformed glTF structure (${error?.message ?? error})`;
    return unreadableReport(bytes, budget, meta, { ...validator, messages: messages.slice(0, MAX_MESSAGES) }, reason, started);
  }

  const decoded = (result.info?.resources ?? [])
    .filter((r) => r.image && /^\/images\/\d+$/.test(r.pointer ?? ''))
    .map((r) => ({ index: Number(r.pointer.split('/')[2]), width: r.image.width ?? null, height: r.image.height ?? null, mimeType: r.mimeType ?? null }));
  // The validator decodes PNG and JPEG only; KTX2 sizes come from the KTX2 header.
  const images = [...decoded, ...ktx2ImageSizes(gltf, binary).filter((k) => !decoded.some((d) => d.index === k.index))].sort((a, b) => a.index - b.index);

  const checks = runChecks({ inspection, images, fileBytes: bytes.byteLength, validator }, budget);
  return {
    version: REPORT_VERSION,
    filename: meta.filename ?? null,
    fileBytes: bytes.byteLength,
    status: verdict(checks),
    checks,
    stats: {
      triangles: inspection.sceneTriangles,
      drawCalls: inspection.drawCalls,
      materials: inspection.materialCount,
      meshes: inspection.meshes.length,
      nodes: inspection.nodeCount,
      animations: inspection.animationCount,
      skins: inspection.skinCount,
      images: images.slice(0, MAX_IMAGES),
      bounds: inspection.bounds,
      generator: inspection.generator,
      extensionsUsed: inspection.extensionsUsed,
    },
    meshes: heaviestMeshes(inspection.meshes),
    validator: { ...validator, messages: messages.slice(0, MAX_MESSAGES) },
    budget,
    analyzedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };
}

/** The heaviest placed meshes first, capped so the report fits in storage. */
function heaviestMeshes(meshes) {
  return [...meshes]
    .sort((a, b) => b.triangles * b.instances - a.triangles * a.instances)
    .slice(0, MAX_MESHES)
    .map(({ index, name, triangles, vertices, instances }) => ({ index, name, triangles, vertices, instances }));
}

/** A transient error (download failure) is retried automatically after this delay. */
export const ERROR_RETRY_MS = 2 * 60 * 1000;

/**
 * Report for a file Asset Gate could not analyze. Status "error" fails the gate
 * and is shown with its message; it is stored like any report so the asset is
 * never re-analyzed in a loop. Re-check retries it at once; a transient error
 * (`retryAt`) also becomes stale on its own after ERROR_RETRY_MS.
 */
export function errorReport(file, budget, message, { transient = false, now = Date.now() } = {}) {
  return {
    ...(transient ? { retryAt: new Date(now + ERROR_RETRY_MS).toISOString() } : {}),
    version: REPORT_VERSION,
    filename: file.filename ?? null,
    fileBytes: file.size ?? null,
    status: 'error',
    error: message,
    checks: [],
    stats: null,
    meshes: [],
    validator: { version: null, errors: 0, warnings: 0, infos: 0, messages: [] },
    budget,
    analyzedAt: new Date().toISOString(),
    durationMs: 0,
  };
}

const byteSize = (value) => Buffer.byteLength(JSON.stringify(value));
const listHead = (value, n) => (Array.isArray(value) ? value.slice(0, n) : []);

function trimParts(check, keep = 5) {
  const more = (check.partsMore ?? 0) + Math.max(0, listHead(check.parts, Infinity).length - keep);
  const { partsMore, ...rest } = check;
  void partsMore;
  return { ...rest, parts: listHead(check.parts, keep), ...(more ? { partsMore: more } : {}) };
}

/**
 * Trims a report until it fits in maxBytes: validator messages, then the mesh
 * list, then parts per check. Returns null if it still does not fit.
 */
export function fitReport(report, maxBytes = MAX_REPORT_BYTES) {
  if (byteSize(report) <= maxBytes) return report;
  const trimmed = {
    ...report,
    validator: { ...report.validator, messages: (report.validator?.messages ?? []).slice(0, 5) },
    meshes: (report.meshes ?? []).slice(0, 20),
    checks: (report.checks ?? []).map(trimParts),
    stats: report.stats && { ...report.stats, images: listHead(report.stats.images, 20), extensionsUsed: listHead(report.stats.extensionsUsed, 20) },
    trimmed: true,
  };
  return byteSize(trimmed) <= maxBytes ? trimmed : null;
}

/** Report for bytes that are not a readable glTF document. */
function unreadableReport(bytes, budget, meta, validator, reason, started) {
  return {
    version: REPORT_VERSION,
    filename: meta.filename ?? null,
    fileBytes: bytes.byteLength,
    status: 'fail',
    error: `Not a readable glTF file: ${reason}`,
    validator,
    checks: [{ id: 'format', label: 'Readable glTF/GLB', status: 'fail', actual: reason, limit: 'glTF 2.0', parts: [], fix: 'Re-export as glTF 2.0 binary (.glb).' }],
    stats: null,
    meshes: [],
    budget,
    analyzedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };
}
