/**
 * Issue panel: the verdict derived from the asset reports, one card per glTF/GLB
 * attachment, and a single 3D preview that highlights the meshes behind a problem.
 */
import React, { useState } from 'react';
import { rovo } from '@forge/bridge';
import AssetCard from './AssetCard.jsx';
import { useIssueState } from './useIssueState.js';
import { panelVerdict, previewTarget, PREVIEW_AUTO, PREVIEW_HIDDEN } from './assetState.js';

const VERDICT_TEXT = {
  pass: 'Ready for build',
  fail: 'Blocked',
  pending: 'Checking…',
};

export default function Panel() {
  const { state, error, rechecking, cooldown, recheck } = useIssueState();
  const [rovoError, setRovoError] = useState(null);
  const [previewChoice, setPreviewChoice] = useState(PREVIEW_AUTO);

  const askAgent = (asset) =>
    rovo
      .open({
        type: 'forge',
        agentKey: 'tech-art-reviewer',
        agentName: 'Tech Art Reviewer',
        prompt: asset ? `Why did ${asset.attachment.filename} on ${state.issueKey} fail Asset Gate, and how do I fix it?` : `Review the 3D assets on ${state.issueKey}.`,
      })
      .catch((e) => setRovoError(`Rovo is not available here: ${e.message ?? e}`));

  if (error && !state) return <div className="panel"><div className="notice error">Asset Gate could not load: {error}</div></div>;
  if (!state) return <div className="panel"><div className="muted">Loading Asset Gate…</div></div>;

  const verdict = panelVerdict(state);
  const previewId = previewTarget(state.assets, previewChoice);
  const hasAssets = state.assets.length > 0;
  return (
    <div className="panel">
      <header className="panel-head">
        {verdict && <span className={`gate gate-${verdict}`}>{VERDICT_TEXT[verdict]}</span>}
        <span className="muted">Budget: {state.budget.label ?? state.budget.preset}</span>
        <span className="spacer" />
        {hasAssets && <button type="button" className="btn" onClick={() => askAgent(null)}>Ask Tech Art Reviewer</button>}
        {hasAssets && (
          <button type="button" className="btn" disabled={rechecking || cooldown !== null} onClick={recheck}>
            {rechecking ? 'Re-checking…' : 'Re-check'}
          </button>
        )}
        {cooldown && <span className="muted" aria-hidden="true">Re-check available in {cooldown.left} s</span>}
        {/* Always rendered, and its text set once per refusal, so screen readers announce it once. */}
        <span className="visually-hidden" role="status">{cooldown ? `Re-check available in ${cooldown.total} seconds` : ''}</span>
      </header>
      {error && <div className="notice error">{error}</div>}
      {rovoError && <div className="notice error">{rovoError}</div>}
      {!hasAssets && (
        <div className="empty">
          Attach a <b>.glb</b> or <b>.gltf</b> file to this work item. Asset Gate validates it with the Khronos glTF validator and
          checks it against the {state.projectKey} asset budget.
        </div>
      )}
      {state.assets.map((asset) => (
        <CardBoundary key={asset.attachment.id} name={asset.attachment.filename}>
          <AssetCard
            asset={asset}
            previewing={asset.attachment.id === previewId}
            onPreview={(show) => setPreviewChoice(show ? asset.attachment.id : PREVIEW_HIDDEN)}
            onAsk={() => askAgent(asset)}
          />
        </CardBoundary>
      ))}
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
