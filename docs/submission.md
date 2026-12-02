# Codegeist 2026 submission notes

- Installation link (production, "Sharing with anyone", Jira): stored in the Developer Console under Asset Gate > Distribution. It installs the latest production deployment, so redeploy production (`scripts/forge.sh deploy --non-interactive -e production`) after the final change.
- Submitted 2026-12-02: https://devpost.com/software/asset-gate (editable until 2026-12-22 12:00 PT). Category: **Apps for Specialized Industries** (games / 3D production). Bonus: **Best app with Atlassian MCP** (`rovo:mcp` "Asset Gate" + `skills/asset-gate/SKILL.md`). The app also qualifies for Best Agents (`rovo:agent` "Tech Art Reviewer" with four `action` modules), but one submission can win only one bonus, and the MCP track is new and less crowded.
- Demo video (Public): https://youtu.be/ztxAUSCBYc8 (1:47). The attach-and-check and Done-transition scenes are a real-time screen recording of the live app; the other scenes are screenshots of the current version of the same site, including the workflow editor with the validator on Done. AI voice clone, AI music, the Meshy-generated lectern and the injected demo faults are disclosed on the end card and in the description. Independent review of the published master: ready, 0 must-fix, 0 should-fix. Earlier cuts (fIPWNZCGWhw, JVVh2sLxuoE) are private.
- Source: https://github.com/vsolano9/asset-gate (public, MIT; demo models are not MIT).
- AI disclosure (Victor's rule): say plainly that the app was built with AI coding assistance under Victor's direction and that the video voiceover is AI.

## Gallery (3:2, 1500x1000, upload in this order)

Files are in `D:/Work/_local/asset-gate-video/gallery/` (kept out of the repo). Every image is a real capture of the live app or a frame of the demo video.

1. `01-title.jpg`: Asset Gate, a 3D asset gate for Jira built on Atlassian Forge.
2. `02-blocked-live.jpg`: A centimetre-scale export attached to a work item is blocked: 186 m tall next to the 1.8 m person.
3. `03-failing-parts.jpg`: Failing checks highlight the parts that caused them (the two extra materials on the van).
4. `04-workflow-gate.jpg`: The workflow validator refuses *Done* and says why.
5. `05-rovo-agent.jpg`: Tech Art Reviewer (Rovo agent) explains the fix in plain language.
6. `06-jql.jpg`: The verdict is searchable in JQL: `assetGate = fail`.
7. `07-mcp-tools.jpg`: The same tools through the Atlassian MCP server (real response, abridged).
8. `08-budget.jpg`: Per-project budgets: pick a preset, override any limit.

YouTube thumbnail: `youtube-thumbnail.jpg` (1280x720). App icon: `icon-512.png`.

## Devpost text (draft)

**Inspiration.** Game and 3D teams live in Jira, but the files that break builds don't. A character exported in centimetres is 186 metres tall. A generated prop arrives with 300,000 triangles. A texture is 4K on a mobile budget. A mesh ships without normals. These mistakes are cheap to fix at the moment of export and expensive once the build breaks, yet nothing in the tracker looks inside the file.

**What it does.** Asset Gate looks inside every `.glb`/`.gltf` attached to a Jira work item. It runs the official Khronos glTF Validator and checks the asset against the project's budget: triangles, draw calls, materials, texture resolution and power-of-two sizes, file size, normals, UVs and real-world scale in metres. The work item shows Ready, Blocked or Checking. The panel lists each check with its value, limit and a concrete fix. A 3D preview highlights the meshes behind the selected failure and puts a 1.8 m person next to the asset. A Jira workflow validator refuses transitions such as *Done* until every 3D attachment passes. The Tech Art Reviewer Rovo agent reads the reports, explains failures in plain language, orders fixes by impact and can re-check assets. The same actions are exposed as MCP tools for coding agents.

**How I built it.** Forge end to end, with no egress (eligible for Runs on Atlassian). An attachment trigger feeds an async queue with one job per work item. The consumer downloads the attachment, runs the Khronos validator (JavaScript build) and its own glTF inspection (world-space bounds through the node hierarchy, instanced triangle counts, texture-to-mesh attribution), stores the full report in Forge KVS and a compact summary in a Jira issue property for JQL (`assetGate = fail`) and the sidebar. The workflow validator is a Forge function that reads only the app's own reports, so editing a work item cannot fake a pass. The UI is Custom UI (React + three.js) with Draco, meshopt and KTX2 decoders bundled in the app. The issue panel, the sidebar context panel and the project budget page share one bundle. Rovo: `rovo:agent`, four `action` modules, `rovo:mcp`.

**Challenges.** Mapping validator pointers and budget failures back to visible meshes. Making the gate tamper-proof: the first version was a Jira expression over the issue property, but anyone who can edit a work item can rewrite its properties, so the validator became a function over the app's own storage. Keeping the gate correct while a check is still running: an attachment without a current report blocks the transition as "still being checked". Surviving hostile files: truncated GLBs, null entries and 3,000-mesh kits become clear failing reports instead of crashes or retry loops.

**Accomplishments.** It runs on real art from my own shipped games. The heavy generated lectern, the van over the material budget and the modular kit with 228 draw calls are unmodified exports. The centimetre-scale Curator and the workbench without normals are the same real models with one common export mistake added by a script, so the before/after is reproducible.

**What I learned.** Forge queues and storage make a cheap, reliable gate. Issue properties are ideal for JQL but are editable by users, so they cannot be the source of truth for a workflow rule.

**What's next.** Per-issue-type budgets (character vs. prop), Bitbucket pull-request checks for assets in repos, texture compression suggestions, and a Marketplace listing.

**Built with AI.** Designed, directed and verified by Victor Solano. Code written with AI coding assistance (Claude Code), which also assembled the demo video from a live screen recording and real screenshots of the app. Voiceover: an AI clone of Victor's voice; music: AI-generated (both ElevenLabs). Demo models come from Victor's own games; the lectern was generated with Meshy AI, and two common export faults were added on purpose for the demo.
