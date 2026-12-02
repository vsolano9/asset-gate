/**
 * One glTF/GLB attachment: its verdict, stats, checks, heaviest meshes and, for the
 * single card the panel previews, the 3D viewer highlighting the selected problem.
 */
import React, { useState } from 'react';
import Viewer from './Viewer.jsx';
import { assetStatus, canPreview } from './assetState.js';

const STATUS_ICON = { pass: '✓', fail: '✕', warn: '!', pending: '…', error: '✕' };
const STATUS_TEXT = { pass: 'Passed', fail: 'Failed', warn: 'Warning', pending: 'Checking', error: 'Not analyzed' };
const MAX_PART_NAMES = 6;
const MAX_HEAVY_MESHES = 8;
const GENERIC_ANALYSIS_ERROR = 'The analysis stopped before it produced a report.';

const fmtInt = (n) => (n ?? 0).toLocaleString('en-US');
/** Checks that did not pass, failures before warnings. */
const problemChecks = (checks) => checks.filter((c) => c.status !== 'pass').sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1));

/**
 * @param {{ asset, previewing: boolean, onPreview: (show: boolean) => void, onAsk: () => void }} props
 */
export default function AssetCard({ asset, previewing, onPreview, onAsk }) {
  const { attachment, report } = asset;
  const status = assetStatus(asset);
  const previewable = canPreview(asset);
  // A job that ended in "error" outranks an older stored report that does not explain it.
  const shown = status === 'error' && report?.status !== 'error' ? null : report;
  const checks = shown?.checks ?? [];
  // undefined = not chosen yet (first failing check with parts), null = nothing selected.
  const [selection, setSelection] = useState(undefined);
  const current = selection === undefined ? defaultSelection(checks) : selection;

  const select = (next) => {
    const same = current?.check === next.check && current?.mesh === next.mesh;
    setSelection(same ? null : next);
    if (!same && previewable) onPreview(true);
  };

  return (
    <section className={`card card-${status}`}>
      <div className="card-head">
        <StatusDot status={status} />
        <b className="filename">{attachment.filename}</b>
        <span className="muted">{(attachment.size / 1e6).toFixed(2)} MB</span>
        <span className="spacer" />
        {status === 'fail' && <button type="button" className="btn link" onClick={onAsk}>How do I fix this?</button>}
        {previewable && (
          <button type="button" className="btn link" onClick={() => onPreview(!previewing)}>
            {previewing ? 'Hide preview' : 'Show preview'}
          </button>
        )}
      </div>
      {status === 'pending' && <div className="muted">Validating with the Khronos glTF validator…</div>}
      {status === 'error' && <AnalysisError message={shown?.error} />}
      {shown?.stats && <Stats stats={shown.stats} />}
      {previewing && <Viewer attachmentId={attachment.id} highlightMeshes={highlightFor(current, checks)} />}
      {checks.length > 0 && <CheckList checks={checks} selectedId={current?.check} onSelect={(check) => select({ check: check.id })} />}
      <HeavyMeshes meshes={shown?.meshes ?? []} totalTriangles={shown?.stats?.triangles} focusedIndex={current?.mesh} onFocus={(index) => select({ mesh: index })} />
      {shown && <ReportFooter report={shown} />}
    </section>
  );
}

/** The first failing check that names meshes (else the first failing one), so the preview shows the problem. */
function defaultSelection(checks) {
  const failing = problemChecks(checks);
  const first = failing.find((c) => c.parts.length) ?? failing[0];
  return first ? { check: first.id } : null;
}

/** Viewer targets for the current selection: one focused mesh, or the meshes of the selected check. */
function highlightFor(selection, checks) {
  if (selection?.mesh !== undefined) return [{ index: selection.mesh }];
  const check = checks.find((c) => c.id === selection?.check);
  return check ? check.parts.filter((p) => p.kind === 'mesh') : [];
}

function StatusDot({ status }) {
  return (
    <span className={`dot dot-${status}`}>
      <span aria-hidden="true">{STATUS_ICON[status] ?? '•'}</span>
      <span className="visually-hidden">{STATUS_TEXT[status] ?? status}</span>
    </span>
  );
}

function AnalysisError({ message }) {
  return (
    <div className="notice error analysis-error">
      <b>Asset Gate could not analyze this file</b>
      <div>{message || GENERIC_ANALYSIS_ERROR}</div>
      <div className="muted">Re-export as glTF 2.0 .glb and attach it again, or press Re-check.</div>
    </div>
  );
}

function Stats({ stats }) {
  return (
    <div className="stats">
      <Stat label="Triangles" value={fmtInt(stats.triangles)} />
      <Stat label="Draw calls" value={fmtInt(stats.drawCalls)} />
      <Stat label="Materials" value={fmtInt(stats.materials)} />
      <Stat label="Size (m)" value={stats.bounds ? stats.bounds.size.map((v) => v.toFixed(2)).join(' × ') : '—'} />
      <Stat label="Textures" value={stats.images.length ? summarizeTextures(stats.images) : 'none'} />
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function CheckList({ checks, selectedId, onSelect }) {
  const [showPassing, setShowPassing] = useState(false);
  const failing = problemChecks(checks);
  const passing = checks.filter((c) => c.status === 'pass');
  return (
    <ul className="checks">
      {[...failing, ...(showPassing ? passing : [])].map((check) => (
        <li key={check.id}>
          <CheckRow check={check} selected={selectedId === check.id} onSelect={() => onSelect(check)} />
        </li>
      ))}
      {passing.length > 0 && (
        <li>
          <button type="button" className="check-toggle" aria-expanded={showPassing} onClick={() => setShowPassing((v) => !v)}>
            {showPassing ? 'Hide passing checks' : `✓ ${passing.length} checks passed — show`}
          </button>
        </li>
      )}
    </ul>
  );
}

function CheckRow({ check, selected, onSelect }) {
  const open = check.status !== 'pass';
  const hasParts = check.parts.length > 0 || check.partsMore > 0;
  return (
    <button
      type="button"
      className={`check check-${check.status}`}
      aria-pressed={selected}
      onClick={onSelect}
      title={check.parts.length ? 'Highlight the meshes involved' : undefined}
    >
      <StatusDot status={check.status} />
      <span className="check-label">{check.label}</span>
      <span className="check-value">
        <span className="check-actual">{check.actual}</span>
        <span className="check-limit muted"> {check.limit}</span>
      </span>
      {open && check.fix && <span className="check-fix">{check.fix}</span>}
      {open && hasParts && <span className="check-parts muted">Meshes: {listNames(check.parts.map((p) => p.name), MAX_PART_NAMES, check.partsMore)}</span>}
    </button>
  );
}

function HeavyMeshes({ meshes, totalTriangles, focusedIndex, onFocus }) {
  const heaviest = meshes
    .filter((m) => m.instances > 0)
    .sort((a, b) => b.triangles * b.instances - a.triangles * a.instances)
    .slice(0, MAX_HEAVY_MESHES);
  if (heaviest.length < 2) return null;
  return (
    <details className="meshes">
      <summary>Heaviest meshes</summary>
      <ul>
        {heaviest.map((m) => {
          const triangles = m.triangles * m.instances;
          return (
            <li key={m.index}>
              <button type="button" className="mesh-row" aria-pressed={focusedIndex === m.index} onClick={() => onFocus(m.index)}>
                <span className="mesh-name">{m.name}{m.instances > 1 ? ` ×${m.instances}` : ''}</span>
                <span className="mesh-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, (triangles / (totalTriangles || 1)) * 100)}%` }} /></span>
                <span className="muted">{fmtInt(triangles)} tris</span>
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function ReportFooter({ report }) {
  const { validator } = report;
  const parts = validator?.version ? [`Khronos glTF Validator ${validator.version}`, `${validator.errors} errors`, `${validator.warnings} warnings`] : [];
  parts.push(`Checked ${new Date(report.analyzedAt).toLocaleString()}`);
  return <div className="foot muted">{parts.join(' · ')}</div>;
}

/** "15 × 1024×1024, 2048×1024" instead of fifteen repeats. */
function summarizeTextures(images) {
  const counts = new Map();
  for (const i of images) {
    const key = `${i.width}×${i.height}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([size, n]) => (n > 1 ? `${n} × ${size}` : size)).join(', ');
}

/** First `max` names, then "+N more" for the rest, including `unlisted` names the report left out. */
function listNames(names, max, unlisted = 0) {
  const hidden = Math.max(0, names.length - max) + unlisted;
  const listed = names.slice(0, max).join(', ');
  return [listed, hidden ? `+${hidden} more` : ''].filter(Boolean).join(' ');
}
