# Panel harness

Renders the real Asset Gate panel and settings page outside Jira, with `@forge/bridge` mocked, so UI bugs show up with a stack trace instead of a blank iframe. It found the blank-panel bug on multi-mesh assets (2026-12-02).

```bash
cd scripts/panel-harness
../../static/app/node_modules/.bin/vite build --config vite.harness.mjs      # empties dist/, so build first
node mkstate.mjs ../../demo/delivery_van.glb ../../demo/curator_v1_export.glb ../../demo/workbench_export.glb ../../demo/curator_v2_export.glb
../../static/app/node_modules/.bin/vite preview --config vite.harness.mjs --port 4870
```

Open `http://localhost:4870/?scenario=fail&theme=dark` at about 500 px wide. Parameters (see `bridge-mock.js`):

- `scenario`: `fail` (every file; the issue property's gate is forged to "pass"), `error` (error report, error entry without a report, a passing file), `pending` (re-check in progress plus a new upload), `settings` (the settings page).
- `theme`: `light` or `dark` (Atlaskit token values in `tokens.js`).
- `revalidate=refuse` answers Re-check like the server rate limit; otherwise a queued re-check runs through pending to done.
- `save=server-error` answers Save with a field error from the server.

`window.__harness.calls` lists every bridge call; `window.__harness.issueChanged()` fires `JIRA_ISSUE_CHANGED`.
