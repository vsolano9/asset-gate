/**
 * Project settings page: choose a budget preset and override individual limits.
 * Saving requires project admin rights (checked again in the resolver).
 */
import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

export default function Settings() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({});
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    invoke('getBudgetSettings')
      .then((d) => {
        setData(d);
        setForm(d.stored);
      })
      .catch((e) => setMessage({ kind: 'error', text: e.message ?? String(e) }));
  }, []);

  if (!data) return <div className="panel">{message ? <div className="notice error">{message.text}</div> : <div className="muted">Loading budget…</div>}</div>;

  const preset = data.presets[form.preset] ? form.preset : data.budget.preset;
  const base = data.presets[preset];
  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }));

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const out = await invoke('saveBudgetSettings', { stored: { ...form, preset } });
      setData((d) => ({ ...d, stored: out.stored, budget: out.budget }));
      setForm(out.stored);
      setMessage({ kind: 'ok', text: 'Budget saved. Assets are re-checked against it the next time their work item is opened or re-checked.' });
    } catch (e) {
      setMessage({ kind: 'error', text: e.message ?? String(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel settings">
      <h2>Asset budget for {data.project.name}</h2>
      <p className="muted">
        Every .glb/.gltf attached to a work item in {data.project.key} is validated with the Khronos glTF validator and checked
        against these limits. Add the “Asset Gate – 3D assets pass budget” validator to a workflow transition to block it until
        assets pass.
      </p>
      <label className="field">
        <span>Preset</span>
        <select value={preset} onChange={(e) => setForm({ preset: e.target.value })}>
          {Object.entries(data.presets).map(([key, p]) => (
            <option key={key} value={key}>{p.label}</option>
          ))}
        </select>
      </label>
      <div className="grid">
        {Object.entries(data.fields).map(([field, spec]) => (
          <label className="field" key={field}>
            <span>{spec.label}</span>
            <input
              type="number"
              min={spec.min}
              max={spec.max}
              step="any"
              placeholder={String(base[field])}
              value={form[field] ?? ''}
              onChange={(e) => set(field, e.target.value === '' ? undefined : e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="flags">
        {Object.entries(data.flags).map(([flag, label]) => (
          <label key={flag} className="flag">
            <input type="checkbox" checked={form[flag] ?? base[flag]} onChange={(e) => set(flag, e.target.checked)} /> {label}
          </label>
        ))}
      </div>
      <div className="actions">
        <button className="btn primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save budget'}</button>
        <button className="btn" disabled={saving} onClick={() => setForm({ preset })}>Reset to preset</button>
      </div>
      {message && <div className={`notice ${message.kind}`}>{message.text}</div>}
    </div>
  );
}
