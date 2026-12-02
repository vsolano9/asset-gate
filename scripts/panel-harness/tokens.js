// Atlaskit token values (atlassian-light / atlassian-dark) for every --ds-* token the app uses,
// applied the way Jira's themed iframe does: data-color-mode on <html> plus the token values.
const LIGHT = {
  text: '#172B4D',
  'text-subtle': '#44546F',
  'text-inverse': '#FFFFFF',
  'text-warning-inverse': '#172B4D',
  'text-danger': '#AE2E24',
  'text-success': '#216E4E',
  link: '#0C66E4',
  surface: '#FFFFFF',
  'surface-raised': '#FFFFFF',
  'surface-sunken': '#F7F8F9',
  'background-neutral': '#091E420F',
  'background-neutral-bold': '#44546F',
  'background-brand-bold': '#0C66E4',
  'background-success-bold': '#1F845A',
  'background-success': '#DCFFF1',
  'background-danger-bold': '#C9372C',
  'background-danger': '#FFECEB',
  'background-warning-bold': '#F5CD47',
  'background-information': '#E9F2FF',
  'background-selected': '#E9F2FF',
  'background-input': '#FFFFFF',
  border: '#091E4224',
  'border-brand': '#0C66E4',
  'border-focused': '#388BFF',
  'border-input': '#8590A2',
  'border-danger': '#E2483D',
  'icon-subtle': '#626F86',
};

const DARK = {
  text: '#B6C2CF',
  'text-subtle': '#9FADBC',
  'text-inverse': '#1D2125',
  'text-warning-inverse': '#1D2125',
  'text-danger': '#FD9891',
  'text-success': '#7EE2B8',
  link: '#579DFF',
  surface: '#1D2125',
  'surface-raised': '#22272B',
  'surface-sunken': '#161A1D',
  'background-neutral': '#A1BDD914',
  'background-neutral-bold': '#9FADBC',
  'background-brand-bold': '#579DFF',
  'background-success-bold': '#4BCE97',
  'background-success': '#164B35',
  'background-danger-bold': '#F87168',
  'background-danger': '#5D1F1A',
  'background-warning-bold': '#F5CD47',
  'background-information': '#092957',
  'background-selected': '#1C2B41',
  'background-input': '#22272B',
  border: '#A6C5E229',
  'border-brand': '#579DFF',
  'border-focused': '#85B8FF',
  'border-input': '#738496',
  'border-danger': '#E2483D',
  'icon-subtle': '#9FADBC',
};

/** Sets the colour mode attributes and token values for 'light' or 'dark'. */
export function applyTheme(mode) {
  const root = document.documentElement;
  root.dataset.colorMode = mode;
  root.dataset.theme = `${mode}:${mode}`;
  for (const [name, value] of Object.entries(mode === 'dark' ? DARK : LIGHT)) root.style.setProperty(`--ds-${name}`, value);
}
