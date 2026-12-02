/**
 * Issue panel: gate verdict, one card per glTF/GLB attachment with its checks,
 * and a 3D preview that highlights the meshes behind the selected failing check.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, events, rovo } from '@forge/bridge';
import Viewer from './Viewer.jsx';

const GATE_TEXT = {
  pass: 'Ready for build',
  fail: 'Blocked',
  pending: 'Checking…',
  none: 'No 3D assets',
};
const STATUS_ICON = { pass: '✓', fail: '✕', warn: '!', pending: '…', error: '✕' };
const POLL_MS = 4000;
const POLL_LIMIT = 45;

const fmtInt = (n) => (n ?? 0).toLocaleString('en-US');

export default function Panel() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const polls = useRef(0);

  const load = useCallback(async () => {
    try {
      const next = await invoke('getIssueState');
      setState(next);
      setError(null);
      return next;
    } catch (e) {
      setError(e.message ?? String(e));
      return null;
    }
  }, []);

  // Poll while anything is pending (new attachments, re-checks).
  useEffect(() => {
    let timer;
    const tick = async () => {
      const next = await load();
      const pending = next?.stale || next?.assets?.some((a) => a.entry.s === 'pending' || !a.report);
      if (pending && polls.current < POLL_LIMIT) {
        polls.current += 1;
        timer = setTimeout(tick, POLL_MS);
      }
    };
    tick();
    const sub = events.on('JIRA_ISSUE_CHANGED', () => {
      polls.current = 0;
      clearTimeout(timer);
      tick();
    });
    return () => {
      clearTimeout(timer);
      sub.then((s) => s.unsubscribe());
    };
  }, [load]);

  const recheck = async () => {
    setBusy(true);
    try {
      await invoke('revalidate');
      polls.current = 0;
      setState((s) => s && { ...s, assets: s.assets.map((a) => ({ ...a, entry: { ...a.entry, s: 'pending' } })) });
      setTimeout(async function again() {
        const next = await load();
        if (next?.assets?.some((a) => a.entry.s === 'pending') && polls.current++ < POLL_LIMIT) setTimeout(again, POLL_MS);
      }, POLL_MS);
    } finally {
      setBusy(false);
    }
  };

  const askAgent = (asset) =>
    rovo
      .open({
        type: 'forge',
        agentKey: 'tech-art-reviewer',
        agentName: 'Tech Art Reviewer',
        prompt: asset ? `Why did ${asset.attachment.filename} on ${state.issueKey} fail Asset Gate, and how do I fix it?` : `Review the 3D assets on ${state.issueKey}.`,
      })
      .catch((e) => setError(`Rovo is not available here: ${e.message ?? e}`));

  if (error && !state) return <div className="panel"><div className="notice error">Asset Gate could not load: {error}</div></div>;
  if (!state) return <div className="panel"><div className="muted">Loading Asset Gate…</div></div>;

  const gate = state.assets.length === 0 ? 'none' : state.summary?.gate ?? 'pending';
  return (
    <div className="panel">
      <header className="panel-head">
        <span className={`gate gate-${gate}`}>{GATE_TEXT[gate]}</span>
        <span className="muted">Budget: {state.budget.label ?? state.budget.preset}</span>
        <span className="spacer" />
        {state.assets.length > 0 && <button className="btn" onClick={() => askAgent(null)}>Ask Tech Art Reviewer</button>}
        {state.assets.length > 0 && <button className="btn" disabled={busy} onClick={recheck}>Re-check</button>}
      </header>
      {error && <div className="notice error">{error}</div>}
      {state.assets.length === 0 && (
        <div className="empty">
          Attach a <b>.glb</b> or <b>.gltf</b> file to this work item. Asset Gate validates it with the Khronos glTF validator and
          checks it against the {state.projectKey} asset budget.
        </div>
      )}
      {state.assets.map((asset) => (
        <CardBoundary key={asset.attachment.id} name={asset.attachment.filename}>
          <AssetCard asset={asset} onAsk={() => askAgent(asset)} />
        </CardBoundary>
      ))}
    </div>
  );
}

function AssetCard({ asset, onAsk }) {
  const { attachment, entry, report } = asset;
  const [selected, setSelected] = useState(null);
  const [focusMesh, setFocusMesh] = useState(null);
  const [showViewer, setShowViewer] = useState(true);
  const status = report && entry.s !== 'pending' ? report.status : entry.s;
  const checks = report?.checks ?? [];
  const failing = checks.filter((c) => c.status !== 'pass').sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1));
  const passing = checks.filter((c) => c.status === 'pass');
  const [showPassing, setShowPassing] = useState(false);
  const selectedCheck = checks.find((c) => c.id === selected);
  const highlight = focusMesh !== null ? [{ index: focusMesh }] : selectedCheck ? selectedCheck.parts.filter((p) => p.kind === 'mesh') : [];
  const heavyMeshes = [...(report?.meshes ?? [])].filter((m) => m.instances > 0).sort((a, b) => b.triangles * b.instances - a.triangles * a.instances).slice(0, 8);
  const totalTris = report?.stats?.triangles || 1;

  // Select the first failing check with parts so the preview shows the problem.
  useEffect(() => {
    if (selected === null && failing.length) setSelected((failing.find((c) => c.parts.length) ?? failing[0]).id);
  }, [report]);

  return (
    <section className={`card card-${status}`}>
      <div className="card-head">
        <span className={`dot dot-${status}`}>{STATUS_ICON[status] ?? '•'}</span>
        <b className="filename">{attachment.filename}</b>
        <span className="muted">{(attachment.size / 1e6).toFixed(2)} MB</span>
        <span className="spacer" />
        {status === 'fail' && <button className="btn link" onClick={onAsk}>How do I fix this?</button>}
        <button className="btn link" onClick={() => setShowViewer((v) => !v)}>{showViewer ? 'Hide preview' : 'Show preview'}</button>
      </div>
      {status === 'pending' && <div className="muted">Validating with the Khronos glTF validator…</div>}
      {report?.stats && (
        <div className="stats">
          <Stat label="Triangles" value={fmtInt(report.stats.triangles)} />
          <Stat label="Draw calls" value={fmtInt(report.stats.drawCalls)} />
          <Stat label="Materials" value={fmtInt(report.stats.materials)} />
          <Stat label="Size (m)" value={report.stats.bounds ? report.stats.bounds.size.map((v) => v.toFixed(2)).join(' × ') : '—'} />
          <Stat label="Textures" value={report.stats.images.length ? summarizeTextures(report.stats.images) : 'none'} />
        </div>
      )}
      {showViewer && entry.s !== 'pending' && <Viewer attachmentId={attachment.id} highlightMeshes={highlight} />}
      {checks.length > 0 && (
        <ul className="checks">
          {[...failing, ...(showPassing ? passing : [])].map((c) => (
            <li
              key={c.id}
              className={`check check-${c.status} ${selected === c.id ? 'selected' : ''}`}
              onClick={() => {
                setFocusMesh(null);
                setSelected(selected === c.id ? null : c.id);
              }}
              title={c.parts.length ? 'Click to highlight the meshes involved' : undefined}
            >
              <span className={`dot dot-${c.status}`}>{STATUS_ICON[c.status]}</span>
              <span className="check-label">{c.label}</span>
              <span className="check-value">
                <span className="check-actual">{c.actual}</span>
                <span className="check-limit muted"> {c.limit}</span>
              </span>
              {c.status !== 'pass' && c.fix && <div className="check-fix">{c.fix}</div>}
              {c.status !== 'pass' && c.parts.length > 0 && <div className="check-parts muted">Meshes: {listNames(c.parts.map((p) => p.name), 6)}</div>}
            </li>
          ))}
          {passing.length > 0 && (
            <li className="check-toggle" onClick={() => setShowPassing((v) => !v)}>
              {showPassing ? 'Hide passing checks' : `✓ ${passing.length} checks passed — show`}
            </li>
          )}
        </ul>
      )}
      {heavyMeshes.length > 1 && (
        <details className="meshes">
          <summary>Heaviest meshes</summary>
          <ul>
            {heavyMeshes.map((m) => {
              const share = (m.triangles * m.instances) / totalTris;
              return (
                <li key={m.index} className={focusMesh === m.index ? 'selected' : ''} onClick={() => setFocusMesh(focusMesh === m.index ? null : m.index)}>
                  <span className="mesh-name">{m.name}{m.instances > 1 ? ` ×${m.instances}` : ''}</span>
                  <span className="mesh-bar"><i style={{ width: `${Math.max(2, share * 100)}%` }} /></span>
                  <span className="muted">{fmtInt(m.triangles * m.instances)} tris</span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {report && (
        <div className="foot muted">
          Khronos glTF Validator {report.validator.version ?? ''} · {report.validator.errors} errors · {report.validator.warnings} warnings · checked{' '}
          {new Date(report.analyzedAt).toLocaleString()}
        </div>
      )}
    </section>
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

/** Keeps one broken card (or preview) from blanking the whole panel, and says what failed. */
class CardBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return <div className="notice error">Asset Gate could not display {this.props.name}: {String(this.state.error.message ?? this.state.error)}</div>;
    }
    return this.props.children;
  }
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

/** First `max` names, then "and N more". */
function listNames(names, max) {
  return names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', ');
}
