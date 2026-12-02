// Copies three.js Draco and Basis (KTX2) decoders into public/ so the viewer can decode
// compressed assets from the app bundle itself (no CDN egress; keeps "Runs on Atlassian").
import { cpSync, mkdirSync } from 'node:fs';
const libs = 'node_modules/three/examples/jsm/libs';
mkdirSync('public/decoders', { recursive: true });
cpSync(`${libs}/draco/gltf`, 'public/decoders/draco', { recursive: true });
cpSync(`${libs}/basis`, 'public/decoders/basis', { recursive: true });
