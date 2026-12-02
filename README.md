# Asset Gate

**A 3D asset QA gate for Jira, built on Atlassian Forge.** Demo video: https://youtu.be/ztxAUSCBYc8

Game and 3D teams track art in Jira, but broken exports usually surface only when they reach the build: a character exported in centimetres (186 m tall), a raw generated model with 300,000 triangles, textures that blow the memory budget, meshes without normals. Asset Gate catches them the moment the file is attached.

- **Automatic validation.** Every `.glb`/`.gltf` attached to a work item is checked with the official [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator) and against the project's asset budget: triangles, draw calls, materials, texture resolution and power-of-two sizes, file size, normals, UVs, embedded resources, and real-world scale in metres.
- **See the problem.** The work item shows Ready / Blocked / Checking, and a Jira flag announces the result as soon as a check finishes, even with the panel collapsed. The panel lists every check with its value, limit and a concrete fix. A 3D preview highlights the meshes behind the selected failure and stands a 1.8 m person next to the asset, so scale mistakes are obvious.
- **Gate the workflow.** Add the *Asset Gate – 3D assets pass budget* validator to a transition (for example to *Done*), and Jira refuses the move until every 3D attachment passes. The validator reads only Asset Gate's own reports in Forge storage, so editing the work item cannot fake a pass.
- **Ask the Tech Art Reviewer.** A Rovo agent reads the reports, explains failures in plain language, orders fixes by impact and can re-check assets. The same actions are exposed as MCP tools through the `rovo:mcp` module.
- **Budgets per project.** Presets for Web/three.js, Mobile, and PC/console, with per-field overrides.
- **Runs on Atlassian.** No external calls: validation, storage and the viewer's Draco/meshopt/KTX2 decoders all run inside Forge.

![A .glb attached in Jira: Asset Gate shows Checking, then Blocked (live recording, real time)](docs/images/live-attach-blocked.gif)

| Blocked report with the 3D preview | Workflow gate refusing *Done* | Meshopt + KTX2 asset, failing mesh highlighted |
| --- | --- | --- |
| ![Asset Gate panel: blocked, 186 m tall curator next to a 1.8 m person](docs/images/panel-blocked.png) | ![Jira toast: Transition failed. Asset Gate: curator_v1_export.glb did not pass the asset budget](docs/images/transition-refused.png) | ![Preview of a meshopt and KTX2 compressed workbench with the mesh missing normals highlighted](docs/images/ktx2-meshopt-preview.png) |

## Install (judges and testers)

1. Open the installation link from the Devpost submission and install Asset Gate on a Jira Cloud site.
2. Attach a `.glb` file to any work item. Within a few seconds the **Asset Gate** item in the right sidebar shows the verdict; expand it for the full report and 3D preview. Sample files are in [`demo/`](demo/).
3. Optional, workflow gate: *Project settings → Workflows*, edit the workflow, open a transition (for example *Done*), *Add rule → Validator → Asset Gate – 3D assets pass budget*, and publish. Work items with failing 3D attachments then cannot take that transition.
4. Optional, budget: *Project settings → Apps → Asset Gate budget*.
5. Optional, Rovo: open Rovo chat and pick **Tech Art Reviewer**, or click *Ask Tech Art Reviewer* in the panel. Try "Why did the 3D asset on this work item fail?".
6. Optional, MCP (for coding agents): a site admin enables the tools in *admin.atlassian.com → your site → Connected apps → Asset Gate → Tools*. Then point any MCP client at `https://mcp.atlassian.com/forge/77bad5bd-c977-48fb-a8ca-d1c13bfdb4a9`, for example `npx mcp-remote@0.16.6 https://mcp.atlassian.com/forge/77bad5bd-c977-48fb-a8ca-d1c13bfdb4a9` (it opens an Atlassian sign-in once). The tools are `get-asset-report`, `revalidate-assets`, `get-asset-budget` and `find-blocked-assets`; [`skills/asset-gate/SKILL.md`](skills/asset-gate/SKILL.md) tells an agent how to use them.

## How it works

```
Jira attachment created/deleted ──► trigger ──► async queue (one job per work item)
                                                    │
                     Khronos glTF Validator + glTF inspection + budget checks
                                                    │
                    report ► Forge KVS        summary ► Jira issue property "asset-gate"
                                                    │                     │
                     issue panel / sidebar (Custom UI + three.js)   JQL: assetGate = fail
                     workflow validator (Forge function, reads the KVS reports)
                     Rovo agent + actions + rovo:mcp tools
```

- `src/lib/gltf-inspect.js`: pure glTF/GLB inspection (world-space bounds, instanced triangle counts including `EXT_mesh_gpu_instancing`, draw calls, texture usage including KTX2/WebP/AVIF, external resources).
- `src/lib/budgets.js`: budget presets and the checks, each naming the meshes involved.
- `src/lib/sync.js`: idempotent per-issue sync. Saving a project budget re-queues every work item in the project that has 3D attachments.
- `src/lib/gate.js`: the workflow gate decision (pending, failing or unreadable assets block the transition).
- `static/app`: React + three.js Custom UI shared by the issue panel, the sidebar and the settings page.

## Limits

- Files are analyzed up to 100 MB. A `.gltf` must embed its buffers and images (data URIs); attachments are single files, so anything external fails the *Self-contained file* check. Export `.glb` when in doubt.
- The issue property `asset-gate` powers JQL (`assetGate = fail`) and the Rovo project listing. Users who can edit a work item can also edit its properties, so the property is informational: the workflow gate, the sidebar status and the asset report read only Asset Gate's own stored reports.
- Jira re-reads the sidebar status only when the page loads or the panel is expanded or collapsed; an app cannot refresh it from the background. The completion flag covers checks that finish while the page is open.
- A forced re-check is limited to one per work item every 30 seconds. A failed download is retried automatically after about two minutes.
- GPU-instanced meshes (`EXT_mesh_gpu_instancing`) are measured from their real per-instance transforms; for sparse or very large instance data (over 200,000 instances) the size is approximated from the accessor ranges.

## Develop

```bash
npm install && npm --prefix static/app install
npm test                                  # unit tests (node:test)
npm --prefix static/app run build
forge deploy -e development && forge install --site <your-site>.atlassian.net --product jira
```

## Built with AI assistance

Asset Gate was designed, directed and verified by Victor Solano. The code was written with AI coding assistants (Claude Code), and the demo video uses an AI voiceover. Every feature shown was tested on a live Jira Cloud site.

## License

MIT for the source code; see [LICENSE](LICENSE). The sample models in `demo/` are not MIT-licensed (see `demo/README.md`). Privacy: [PRIVACY.md](PRIVACY.md).
