/**
 * Plain-text and compact JSON views of reports for Rovo actions and MCP tools.
 * Agents read these, so they lead with the verdict and give concrete fixes.
 */

/** Compact per-asset summary an agent can reason over. */
export function agentAssetView(attachmentId, entry, report) {
  if (!report) return { attachmentId, file: entry.f, status: entry.s };
  const failing = report.checks.filter((c) => c.status !== 'pass');
  return {
    attachmentId,
    file: report.filename,
    status: report.status,
    ...(report.error ? { error: report.error } : {}),
    stats: report.stats && {
      triangles: report.stats.triangles,
      drawCalls: report.stats.drawCalls,
      materials: report.stats.materials,
      sizeMetres: report.stats.bounds?.size?.map((v) => Number(v.toFixed(3))) ?? null,
      textures: report.stats.images?.map((i) => `${i.width}x${i.height}`) ?? [],
      fileMB: Number((report.fileBytes / 1e6).toFixed(2)),
    },
    problems: failing.map((c) => ({
      check: c.label,
      status: c.status,
      actual: c.actual,
      limit: c.limit,
      parts: c.parts.map((p) => p.name),
      ...(c.partsMore ? { moreParts: c.partsMore } : {}),
      fix: c.fix,
    })),
    validator: { errors: report.validator.errors, warnings: report.validator.warnings },
    analyzedAt: report.analyzedAt,
  };
}

/** Budget as agents and settings pages show it. */
export function budgetView(project, budget) {
  return { project: project.key, preset: budget.preset, budget };
}
