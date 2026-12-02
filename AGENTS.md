# Asset Gate

Updated: 2026-12-02

## Purpose and status

Codegeist 2026 entry (Atlassian Forge, Devpost): a 3D asset QA gate for Jira. Every `.glb`/`.gltf` attached to a work item is validated with the Khronos glTF validator and checked against a per-project budget (triangles, textures, materials, draw calls, file size, normals/UVs, embedded resources, real-world scale). The panel shows the verdict and a three.js preview that highlights the failing meshes. A workflow validator (a Forge function over the app's own reports) blocks transitions until assets pass. The Rovo agent "Tech Art Reviewer" and the `rovo:mcp` tools read the reports.

- Deadline: **2026-12-22 12:00 PT (21:00 CET)**. Target: Specialized Industries category plus the Best Agents bonus (`rovo:mcp` is also present for the MCP bonus).
- Go/no-go research: `D:/Work/_research/2026-12-02-codegeist-2026-go-no-go/README.md`.
- AI use is disclosed honestly in the submission (Victor's hard gate). Never hide it.
- Submitted on Devpost on 2026-12-02 at Victor's request (https://devpost.com/software/asset-gate, submission 1331337). It stays editable until the deadline; keep the Devpost page, `docs/submission.md` and the video in step with any change.

## Where things are

- `manifest.yml`: modules (attachment and work-item-deleted trigger, `asset-sync` queue, issue panel, `jira:issueContext` sidebar, project settings page, function workflow validator, `jira:entityProperty` JQL aliases, Rovo agent, four actions, `rovo:mcp`), CSP, `app.rovo` metadata.
- `src/index.js`: entry points. `src/lib/`: `gltf-inspect.js` (pure glTF inspection), `budgets.js` (presets, checks, input validation), `analyze.js` (report, error report, `fitReport`), `sync.js` (per-issue sync), `gate.js` (workflow and sidebar decision), `store.js` (KVS), `jira.js`, `access.js`, `agent.js`.
- `static/app/src/`: Custom UI (React 19, three.js 0.187 with bundled Draco/meshopt/KTX2 decoders). `scripts/panel-harness/`: the real UI on a mocked Forge bridge for local checks in light and dark themes.
- `test/`: node:test suites (`npm test`). `demo/`: sample GLBs (not MIT). `docs/submission.md`: Devpost draft and links. `docs/images/`: README screenshots and GIF.
- Demo video sources live outside the repo in `D:/Work/_local/asset-gate-video` (`film.html`, `timeline.json`, `vo/`, `live/`, `tools/`).

## Commands

- Verify: `npm test && npm --prefix static/app run build && scripts/forge.sh lint`

All Forge commands go through `scripts/forge.sh`. It uses the portable Node 24 at `D:/Work/_tools/node24` (Forge refuses the system Node 26) and reads credentials from `~/.config/forge-codegeist/{email,token}`. The API token expires 2027-01-31.

```bash
npm test                                   # unit tests (node:test; tests and src are ESM .js)
npm --prefix static/app run build          # build the Custom UI before every deploy
scripts/forge.sh lint
scripts/forge.sh deploy --non-interactive -e production
scripts/forge.sh install --non-interactive --upgrade --site one-atlas-pacv.atlassian.net --product jira --environment production
scripts/forge.sh logs -e production --since 15m
```

- Site: `https://one-atlas-pacv.atlassian.net` (Victor's free Codegeist developer site, expires 2027-03-02), demo project `ART` (Game Art Pipeline, company-managed). It runs the **production** install; the development install was removed.
- Developer Space "Solano Technical"; app id `77bad5bd-c977-48fb-a8ca-d1c13bfdb4a9`; production environment id `6c2ebc48-cbbc-4a44-9319-9845b5cdae02`.
- Test the workflow gate with a REST transition: `POST /rest/api/3/issue/<key>/transitions` with `{"transition":{"id":"41"}}` (ART's Done) returns 400 with Asset Gate's message when blocked and 204 when allowed.
- Demo assets: `node scripts/make-demo-assets.mjs` writes the GLBs to `D:/Work/_local/asset-gate-demo`; compressed test files (Draco, meshopt, KTX2) are in its `compressed/` folder.

## Guardrails

- `package.json` must not set `"type": "module"`. With it, the Forge bundler imports CJS defaults as namespace objects and `new Resolver()` / `new Queue()` throw "is not a constructor".
- Function keys must not collide with other module keys (hence the `-fn` suffix). Action descriptions must be 255 characters or fewer. Quote CSP values in YAML (`'blob:'` otherwise parses as a mapping).
- Only Asset Gate's KVS reports (`report:<issueId>:<attachmentId>`, report version 6) decide the workflow gate and the sidebar lozenge (`src/lib/gate.js`). The issue property `asset-gate` (`{gate, results: {attachmentId: {s, f}}}`) feeds JQL and Rovo listings only, because users with Edit permission can overwrite it.
- Every report must fit the 240 KiB KVS value limit (`fitReport`), and every failure must store an error report so nothing re-analyzes in a loop.
- Write repo files with LF endings. Python `open(..., 'w')` on Windows writes CRLF; pass `newline=''`.
- The app is "Runs on Atlassian" eligible (no egress). Keep it that way: no external fetches, no CDN decoders.
- `$0` spend: the Developer Space has no payment method. Stay inside the Forge free usage tier.
- Never commit or keep the Jira session cookies used for headless capture.

## Current state

- Commits `e4d97bd` and `2900b58` fix two independent code reviews; commit `5e34c5d` adds the result flag (a `jira:issueViewBackgroundScript` that announces finished checks, because Jira cannot refresh the sidebar status from the background). Production runs v3.3.0 (major version 3, because the unused `read:jira-user` scope was removed). The fixes cover failed analyses looping, a gate that editing the issue property could fake, real per-instance bounds for GPU instancing, transient download retries and crash-proof report storage.
- The workflow validator is now `function: validate-transition-fn`. Jira still lists it under rule key `forge:expression-validator` with the same extension ARI, so ART's Done rule kept working without being re-added.
- Verified on production 2026-12-02:
  - The gate refuses a forged "pass" property, still-pending files and failing files, and allows passing ones (scratch ART-12, since deleted). The work-item-deleted trigger removed ART-12's 3 reports.
  - Saving the budget re-queued all 7 work items with assets.
  - Draco, meshopt and KTX2 previews render inside Jira.
  - MCP tools are enabled for the production installation in admin.atlassian.com; re-tested on 3.3.0 from an outside client (mcp-remote 0.16.6 + MCP SDK 1.32.2): four tools listed, real reports for ART-5 and ART-13, the budget and the blocked list.
  - The result flag appears live with the panel collapsed: "Asset Gate: blocked" (with an Ask Tech Art Reviewer action) and "Asset Gate: ready for build".
  - The app avatar is set in the Developer Console.
- Tests: `npm test` runs the backend and pure UI-logic suites.
- Demo items: ART-4..ART-9 (fixed curator, lectern, van, kit, workbench, passing assets), ART-11 and ART-13 (cm-scale curator; ART-13 is the live take: Blocked about 10.5 s after the attachment, Done refused).
- Demo video (Public): https://youtu.be/ztxAUSCBYc8 (106.8 s, -14.3 LUFS, SHA-256 `c5e874d3...0a26`, AI label on, independent review: 0 must-fix, 0 should-fix). Earlier cuts `fIPWNZCGWhw` and `JVVh2sLxuoE` are private. Sources and the live take are in `D:/Work/_local/asset-gate-video`: `python -X utf8 tools/build.py` (two-pass mix, music stretched by whole bars), then `bash tools/render-parallel.sh 6`. Gallery images and the YouTube thumbnail are in its `gallery/` folder.
- Devpost: SUBMITTED 2026-12-02. Category Apps for Specialized Industries, bonus Best app with Atlassian MCP (chosen over Best Agents: the MCP track is new and less crowded; in 2025, 5 of the 6 Best Rovo winners were also podium winners). The survey answers "A lot" (skills) and "Likely" (use Forge again) were the agent's picks; Victor can change them until the deadline.

## Docs

- `README.md`: features, install steps for judges, how it works, limits, AI disclosure.
- `docs/submission.md`: Devpost text, links and disclosure.
- `PRIVACY.md`: data handled and retention.
- `scripts/panel-harness/README.md`: running the UI outside Jira.
- `skills/asset-gate/SKILL.md`: how a coding agent uses the MCP tools.
