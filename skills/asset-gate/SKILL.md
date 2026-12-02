---
name: asset-gate
description: Use when a coding or art-pipeline agent needs to know whether the 3D assets (glTF/GLB) attached to a Jira work item pass the project's asset budget, why they fail, or to re-check them after a new export. Requires the Asset Gate Forge app and its MCP tools (Atlassian Rovo MCP server, "Asset Gate" tools enabled by a site admin).
---

# Asset Gate

Asset Gate validates every `.glb`/`.gltf` attached to a Jira work item with the Khronos glTF validator and checks it against the project's budget. Its MCP tools return the results.

## Tools

- `get-asset-report` (`issueKey`): the gate verdict (`pass`, `fail`, `pending`, `none`), per-asset stats (triangles, draw calls, materials, size in metres, texture sizes) and every failing check with the meshes involved and a fix.
- `revalidate-assets` (`issueKey`): queues a fresh check. Results usually arrive within a minute.
- `get-asset-budget` (`projectKey`): the project's limits.
- `find-blocked-assets` (`projectKey`): the work items whose 3D attachments fail or are still being checked, with the files involved and a JQL query (`assetGate = fail`) to save as a filter.

## Setup

A site admin enables the tools in admin.atlassian.com (site → Connected apps → Asset Gate → Tools). The MCP endpoint is `https://mcp.atlassian.com/forge/77bad5bd-c977-48fb-a8ca-d1c13bfdb4a9`; a stdio client can reach it with `npx mcp-remote@0.16.6 <endpoint>`, which signs in through the browser once. Every call runs as the signed-in user, so it only sees work items that user can see.

## How to use them

1. Before you mark 3D work done, or before you change an exporter or pipeline script, call `get-asset-report` for the work item.
2. If the gate is `pending`, wait about 30 seconds and ask again. Don't treat `pending` as a pass.
3. Fix in this order: invalid glTF, then scale, then triangles, textures, materials, draw calls. glTF units are metres, so an asset about 100 times too large is almost always a centimetre export: apply 0.01 scale or export in metres.
4. After attaching a corrected export, delete the failing attachment (every glTF attachment must pass), call `revalidate-assets`, then check the report again.
5. Quote only numbers the tools return.
