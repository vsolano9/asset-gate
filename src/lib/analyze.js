/**
 * Turns the bytes of one glTF/GLB attachment into an Asset Gate report:
 * Khronos validation, inspection facts, budget checks and a verdict.
 */
import { validateBytes } from 'gltf-validator';
import { inspectGltf, readGltfJson, GltfFormatError } from './gltf-inspect.js';
import { runChecks, verdict } from './budgets.js';

export const REPORT_VERSION = 1;
const MAX_MESSAGES = 50;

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
  try {
    inspection = inspectGltf(readGltfJson(bytes));
  } catch (error) {
    if (!(error instanceof GltfFormatError) && !(error instanceof SyntaxError)) throw error;
    return unreadableReport(bytes, budget, meta, { ...validator, messages: messages.slice(0, MAX_MESSAGES) }, error.message, started);
  }

  const images = (result.info?.resources ?? [])
    .filter((r) => r.image && /^\/images\/\d+$/.test(r.pointer ?? ''))
    .map((r) => ({ index: Number(r.pointer.split('/')[2]), width: r.image.width ?? null, height: r.image.height ?? null, mimeType: r.mimeType ?? null }));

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
      images,
      bounds: inspection.bounds,
      generator: inspection.generator,
      extensionsUsed: inspection.extensionsUsed,
    },
    meshes: inspection.meshes.map(({ index, name, triangles, vertices, instances }) => ({ index, name, triangles, vertices, instances })),
    validator: { ...validator, messages: messages.slice(0, MAX_MESSAGES) },
    budget,
    analyzedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
  };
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
