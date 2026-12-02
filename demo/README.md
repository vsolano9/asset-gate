# Demo assets

Sample `.glb` files for trying Asset Gate. They come from Victor Solano's own games (Carry Me Out). Some have one realistic export mistake added by `scripts/make-demo-assets.mjs`:

| File | Expected result with the default Web budget |
| --- | --- |
| `curator_v1_export.glb` | **Blocked**: exported in centimetres, 186 m tall (real-world scale) |
| `curator_v2_export.glb` | **Ready**: the fixed export, 1.86 m tall |
| `workbench_export.glb` | **Blocked**: exported without normals |
| `delivery_van.glb` | **Blocked**: 6 materials (budget 4) |

These models are © Victor Solano. They are provided only for testing Asset Gate and are not covered by the repository's MIT license.
