# Panel harness

Renders the real Asset Gate panel outside Jira, with `@forge/bridge` mocked, so UI bugs show up with a stack trace instead of a blank iframe. It found the blank-panel bug on multi-mesh assets (2026-12-02).

```bash
cd scripts/panel-harness
../../static/app/node_modules/.bin/vite build --config vite.harness.mjs
node mkstate.mjs ../../demo/delivery_van.glb
npx serve dist                              # or any static server; open index.html at 500 px wide
```
