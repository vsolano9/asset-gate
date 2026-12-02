/**
 * Client-side rules for the budget settings form. Field definitions come from the
 * resolver (`fields`: { [field]: { label, min, max } }); the resolver checks again on save.
 */

const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';
const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });

/**
 * One message per invalid field. A blank field means "use the preset" and is valid.
 * @param {object} form current form values (strings while edited, numbers once stored)
 * @param {object} fields field definitions from getBudgetSettings
 * @param {object} presetBudget the preset the blank fields fall back to
 */
export function validateBudgetForm(form, fields, presetBudget) {
  const errors = {};
  for (const [field, spec] of Object.entries(fields)) {
    if (isBlank(form[field])) continue;
    const value = Number(form[field]);
    if (!Number.isFinite(value)) errors[field] = 'Enter a number.';
    else if (value < spec.min || value > spec.max) errors[field] = `Enter a value from ${fmt(spec.min)} to ${fmt(spec.max)}.`;
  }
  if (fields.minSizeM && fields.maxSizeM && !errors.minSizeM && !errors.maxSizeM) {
    const effective = (field) => (isBlank(form[field]) ? presetBudget[field] : Number(form[field]));
    const max = effective('maxSizeM');
    if (effective('minSizeM') >= max) errors.minSizeM = `Must be less than the max longest side (${fmt(max)} m).`;
  }
  return errors;
}

/** The form as the resolver stores it: numbers for filled fields, blanks left out. */
export function toStoredBudget(form, fields) {
  const stored = {};
  for (const [key, value] of Object.entries(form)) {
    if (isBlank(value)) continue;
    stored[key] = key in fields ? Number(value) : value;
  }
  return stored;
}

/** "1,000,000" / "0.01" for budget numbers. */
export const formatBudgetValue = (value) => (typeof value === 'number' ? fmt(value) : String(value ?? '—'));
