# Codegeist 2026 submission notes

- Installation link (production, "Sharing with anyone", Jira): stored in the Developer Console under Asset Gate > Distribution. It installs the latest production deployment, so redeploy production (`scripts/forge.sh deploy --non-interactive -e production`) after the final change.
- Category: **Apps for Specialized Industries** (games / 3D production). Bonus: **Best Agents – Rovo/Assignable agents** (`rovo:agent` "Tech Art Reviewer" with three `action` modules). Also eligible for **Best app with Atlassian MCP** (`rovo:mcp` "Asset Gate" + `skills/asset-gate/SKILL.md`); only one bonus can win.
- Demo video (Public): https://youtu.be/fIPWNZCGWhw (1:44). AI voice clone, AI music, Meshy-generated lectern and the injected demo faults are disclosed on the end card and in the description. Two independent reviews (PASS WITH NITS, nits fixed).
- Source: https://github.com/vsolano9/asset-gate (public, MIT; demo models are not MIT).
- AI disclosure (Victor's rule): say plainly that the app was built with AI coding assistance under Victor's direction and that the video voiceover is AI.

## Devpost text (draft)

**Inspiration.** Game and 3D teams live in Jira, but the files that break builds don't. A character exported in centimetres is 186 metres tall. A generated prop arrives with 300,000 triangles. A texture is 4K on a mobile budget. A mesh ships without normals. These mistakes are cheap to fix at the moment of export and expensive once the build breaks, yet nothing in the tracker looks inside the file.

**What it does.** Asset Gate looks inside every `.glb`/`.gltf` attached to a Jira work item. It runs the official Khronos glTF Validator and checks the asset against the project's budget: triangles, draw calls, materials, texture resolution and power-of-two sizes, file size, normals, UVs and real-world scale in metres. The work item shows Ready, Blocked or Checking. The panel lists each check with its value, limit and a concrete fix. A 3D preview highlights the meshes behind the selected failure and puts a 1.8 m person next to the asset. A Jira workflow validator refuses transitions such as *Done* until every 3D attachment passes. The Tech Art Reviewer Rovo agent reads the reports, explains failures in plain language, orders fixes by impact and can re-check assets. The same actions are exposed as MCP tools for coding agents.

**How I built it.** Forge end to end, with no egress (eligible for Runs on Atlassian). An attachment trigger feeds an async queue with one job per work item. The consumer downloads the attachment, runs the Khronos validator (JavaScript build) and its own glTF inspection (world-space bounds through the node hierarchy, instanced triangle counts, texture-to-mesh attribution), stores the full report in Forge KVS and a compact summary in a Jira issue property. The workflow validator is a Jira expression over that property, so the gate costs no function call at transition time. The UI is Custom UI (React + three.js) with Draco, meshopt and KTX2 decoders bundled in the app. The issue panel, the sidebar context panel and the project budget page share one bundle. Rovo: `rovo:agent`, three `action` modules, `rovo:mcp`.

**Challenges.** Mapping validator pointers and budget failures back to visible meshes. Keeping the gate correct while a check is still running (the expression compares current attachments against the summary, so a new upload cannot slip through). Jira expressions lack `endsWith`.

**Accomplishments.** It runs on real art from my own shipped games. The heavy generated lectern, the van over the material budget and the modular kit with 228 draw calls are unmodified exports. The centimetre-scale Curator and the workbench without normals are the same real models with one common export mistake added by a script, so the before/after is reproducible.

**What I learned.** Forge queues, issue properties and Jira expressions combine into a cheap, reliable gate.

**What's next.** Per-issue-type budgets (character vs. prop), Bitbucket pull-request checks for assets in repos, texture compression suggestions, and a Marketplace listing.

**Built with AI.** Designed, directed and verified by Victor Solano. Code written with AI coding assistance (Claude Code), which also assembled the demo video from real screenshots of the live app. Voiceover: an AI clone of Victor's voice; music: AI-generated (both ElevenLabs). Demo models come from Victor's own games; the lectern was generated with Meshy AI, and two common export faults were added on purpose for the demo.
