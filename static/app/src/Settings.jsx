/**
 * Project settings page: choose a budget preset and override individual limits.
 * Values are checked here against the resolver's field definitions; saving requires
 * project admin rights and the resolver validates again.
 */
import React, { Fragment, useEffect, useId, useState } from 'react';
import { invoke } from '@forge/bridge';
import { formatBudgetValue, toStoredBudget, validateBudgetForm } from './budgetForm.js';

const savedText = (requeued) =>
  requeued > 0 ? `Saved. Re-checking ${requeued} work item${requeued === 1 ? '' : 's'}.` : 'Saved.';

const withoutKey = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));

export default function Settings() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [message, setMessage] = useState(null); // { kind: 'ok' | 'error', text, budget? }
  const [saving, setSaving] = useState(false);
  const idPrefix = useId();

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
  const errors = { ...serverErrors, ...validateBudgetForm(form, data.fields, base) };
  const fieldErrors = Object.keys(errors).filter((key) => key in data.fields);
  const otherErrors = Object.entries(errors).filter(([key]) => !(key in data.fields)).map(([, text]) => text);

  const edit = (field, value) => {
    setForm((f) => ({ ...f, [field]: value }));
    setServerErrors((current) => withoutKey(current, field)); // an edited value awaits the next save's verdict
  };
  const startOver = (nextPreset) => {
    setForm({ preset: nextPreset });
    setServerErrors({});
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const out = await invoke('saveBudgetSettings', { stored: toStoredBudget({ ...form, preset }, data.fields) });
      if (out?.ok === false) {
        setServerErrors(out.errors ?? {});
        setMessage({ kind: 'error', text: 'Not saved.' });
        return;
      }
      setData((d) => ({ ...d, stored: out.stored, budget: out.budget }));
      setForm(out.stored);
      setServerErrors({});
      setMessage({ kind: 'ok', text: savedText(out.requeued ?? 0), budget: out.budget });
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
        <select value={preset} onChange={(e) => startOver(e.target.value)}>
          {Object.entries(data.presets).map(([key, p]) => (
            <option key={key} value={key}>{p.label}</option>
          ))}
        </select>
      </label>
      <div className="grid">
        {Object.entries(data.fields).map(([field, spec]) => (
          <BudgetField
            key={field}
            id={`${idPrefix}-${field}`}
            label={spec.label}
            placeholder={formatBudgetValue(base[field])}
            value={form[field] ?? ''}
            error={errors[field]}
            onChange={(value) => edit(field, value)}
          />
        ))}
      </div>
      <div className="flags">
        {Object.entries(data.flags).map(([flag, label]) => (
          <label key={flag} className="flag">
            <input type="checkbox" checked={form[flag] ?? base[flag]} onChange={(e) => edit(flag, e.target.checked)} /> {label}
          </label>
        ))}
      </div>
      <div className="actions">
        <button type="button" className="btn primary" disabled={saving || Object.keys(errors).length > 0} onClick={save}>
          {saving ? 'Saving…' : 'Save budget'}
        </button>
        <button type="button" className="btn" disabled={saving} onClick={() => startOver(preset)}>Reset to preset</button>
        {fieldErrors.length > 0 && <span className="field-error">Fix {fieldErrors.length === 1 ? 'the highlighted value' : `${fieldErrors.length} highlighted values`} to save.</span>}
      </div>
      {otherErrors.map((text) => <div key={text} className="notice error">{text}</div>)}
      {/* Always rendered so screen readers announce each new message. */}
      <div role="status">
        {message && (
          <div className={`notice ${message.kind}`}>
            {message.text}
            {message.budget && <EffectiveBudget budget={message.budget} data={data} />}
          </div>
        )}
      </div>
    </div>
  );
}

function BudgetField({ id, label, placeholder, value, error, onChange }) {
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <span id={errorId} className="field-error">{error}</span>}
    </div>
  );
}

/** The budget the checks now use: the preset with the project's overrides applied. */
function EffectiveBudget({ budget, data }) {
  return (
    <dl className="budget-summary">
      <dt>Preset</dt>
      <dd>{data.presets[budget.preset]?.label ?? budget.preset}</dd>
      {Object.entries(data.fields).map(([field, spec]) => (
        <Fragment key={field}>
          <dt>{spec.label}</dt>
          <dd>{formatBudgetValue(budget[field])}</dd>
        </Fragment>
      ))}
      {Object.entries(data.flags).map(([flag, label]) => (
        <Fragment key={flag}>
          <dt>{label}</dt>
          <dd>{budget[flag] ? 'Yes' : 'No'}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
