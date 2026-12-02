# Asset Gate

Codegeist 2026 entry (Atlassian Forge, Devpost). It is a 3D asset QA gate for Jira: every `.glb`/`.gltf` attached to a work item is validated with the Khronos glTF validator and checked against a per-project budget (triangles, textures, materials, draw calls, file size, normals/UVs, real-world scale). The issue panel shows the verdict and a three.js preview that highlights the failing meshes. A Jira workflow validator blocks transitions until assets pass. The Rovo agent "Tech Art Reviewer" and the `rovo:mcp` tools read the reports.

- Deadline: **2026-12-22 12:00 PT (21:00 CET)**. Target: Specialized Industries category + Best Agents bonus (`rovo:mcp` also present for the MCP bonus).
- Go/no-go research: `D:/Work/_research/2026-12-02-codegeist-2026-go-no-go/README.md`.
- AI use is disclosed honestly in the submission (Victor's hard gate). Never hide it.

## Status (2026-12-02)

- Working end to end on the dev site: attachment trigger -> queue -> validation -> issue property + KVS report -> issue panel and auto-shown `jira:issueContext` sidebar (lozenge Ready/Blocked/Checking). Validator expression verified on ART-1/2/3 via `/rest/api/3/expression/evaluate`. Rovo agent answered correctly on ART-1.
- Demo data: `node scripts/make-demo-assets.mjs` builds 8 GLBs from Victor's own game models into `D:/Work/_local/asset-gate-demo` (cm-scale curator, 300k-tri generated lectern, 6-material van, 228-draw-call kit, workbench without normals, plus passing assets). Attached to ART-4..ART-9; verdicts as designed.
- Registered on Devpost (solo, 2026-12-02).
- Workflow gate live on ART's "Done" transition (id 41), added through `POST /rest/api/3/workflows/update` with rule `forge:expression-validator` (parameters `key` = the extension ARI from `/rest/api/3/workflows/capabilities`, `config` = `{}`). Verified: ART-4 refused with Asset Gate's message, ART-9 allowed; fix loop (delete bad file -> gate none -> attach fix -> pass -> Done) verified on a scratch item, since deleted.
- Settings page verified (save persists, reset restores). Production deployed; distribution "Sharing with anyone" (Jira), app renamed "Asset Gate"; public repo https://github.com/vsolano9/asset-gate (history rewritten to the GitHub noreply email before the first push). README, PRIVACY.md, LICENSE, demo/ assets, skills/asset-gate/SKILL.md, docs/submission.md (Devpost draft).
- MCP verified 2026-12-02: tools exposed in admin.atlassian.com (site > Connected apps > Asset Gate > Tools: Enabled); endpoint `https://mcp.atlassian.com/forge/77bad5bd-c977-48fb-a8ca-d1c13bfdb4a9`; an SDK client via `mcp-remote@0.16.6` listed `get-asset-report_development`, `revalidate-assets_development`, `get-asset-budget_development`, `find-blocked-assets_development` and returned ART-5's real report. Tool names carry the environment suffix.
- JQL: `assetGate = fail`, `assetGateFailing > 0`, `assetGateAssets > 0` (jira:entityProperty). New action `find-blocked-assets` (asUser JQL search).
- Site now runs the **production** install (dev uninstalled 2026-12-02); the workflow validator points at the production extension ARI. MCP tools are enabled for the production installation too; a fresh client listed the four tools without an environment suffix and returned ART-5's report.
- Demo video: `D:/Work/_local/asset-gate-video/out/asset-gate-demo.mp4` (103.9 s, 1080p30, -14.3 LUFS, sha256 `2928d00d...b447339`; rebuild with `python -X utf8 tools/build.py` then `tools/render-parallel.sh 6`), published Public on @TheChosenVictor as `https://youtu.be/fIPWNZCGWhw` after two independent reviews (superseded private uploads deleted). Sources: `film.html`, `timeline.json`, `vo/`, `shots/`, `tools/render.mjs`, `tools/render-parallel.sh` in that folder (kept out of the public repo).
- Open: Devpost submission (Victor submits).

## Demo video (Victor delegated all choices, 2026-12-02)

- Under 5 minutes, screen capture of the real dev site, following the storyboard: problem, cm-scale Curator blocked then fixed, other faults, workflow gate refusing Done, Tech Art Reviewer answer, budget presets, Runs on Atlassian.
- Voice: ElevenLabs AI voiceover with captions, labelled as AI in the video and description. Upload public on Victor's YouTube channel (skills `video-production`, `youtube-studio-upload`, `record-motion`). No third-party music or trademarks beyond Atlassian's own product UI.
- Planned for about Dec 15-19, after the live workflow gate and the production share link.

## Commands

All Forge commands go through `scripts/forge.sh`. It uses the portable Node 24 at `D:/Work/_tools/node24` (Forge refuses the system Node 26) and reads credentials from `~/.config/forge-codegeist/{email,token}`. The API token expires 2027-01-31.

```bash
npm test                                   # unit tests (node:test; tests and src are ESM .js)
npm --prefix static/app run build          # build the Custom UI before every deploy
scripts/forge.sh lint
scripts/forge.sh deploy --non-interactive -e development
scripts/forge.sh install --non-interactive --upgrade --site one-atlas-pacv.atlassian.net --product jira --environment development
scripts/forge.sh logs -e development --since 15m
```

- Dev site: `https://one-atlas-pacv.atlassian.net` (Victor's free Codegeist developer site, expires 2027-03-02). Demo project `ART` (Game Art Pipeline, company-managed).
- Developer Space "Solano Technical"; app id `77bad5bd-c977-48fb-a8ca-d1c13bfdb4a9`.
- Test the workflow validator expression without a transition through `POST /rest/api/3/expression/evaluate` with `{"expression": ..., "context": {"issue": {"key": "ART-1"}}}`.

## Guardrails

- `package.json` must not set `"type": "module"`. With it, the Forge bundler imports CJS defaults as namespace objects and `new Resolver()` / `new Queue()` throw "is not a constructor".
- Jira expressions have no `String.endsWith`; use `slice(-4)`.
- Function keys must not collide with other module keys (hence the `-fn` suffix). Action descriptions must be 255 characters or fewer.
- The issue property `asset-gate` (`{gate, results: {attachmentId: {s, f}}}`) is the contract with the workflow validator expression. Change both together.
- The app is "Runs on Atlassian" eligible (no egress). Keep it that way: no external fetches, no CDN decoders.
- `$0` spend: the Developer Space has no payment method. Stay inside the Forge free usage tier.
