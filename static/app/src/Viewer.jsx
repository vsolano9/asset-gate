/**
 * three.js viewer for one glTF/GLB attachment.
 * Highlights the meshes named by the selected check, draws the bounding box with
 * its size in metres, and stands a 1.8 m human silhouette next to the asset so
 * scale mistakes (centimetres vs metres) are obvious at a glance.
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { requestJira } from '@forge/bridge';

const HIGHLIGHT = new THREE.Color('#E2483D');

async function fetchAttachment(id) {
  const res = await requestJira(`/rest/api/3/attachment/content/${id}`);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  return res.arrayBuffer();
}

/** Simple human reference: a 1.8 m capsule with a head, beside the asset. */
function makeHuman() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: '#8590A2', transparent: true, opacity: 0.55, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.0, 6, 12), mat);
  body.position.y = 0.2 + 0.5 + 0.0;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), mat);
  head.position.y = 1.67;
  group.add(body, head);
  group.name = 'human-reference-1.8m';
  return group;
}

function textSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(9,30,66,0.85)';
  ctx.roundRect?.(0, 0, 512, 96, 18);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '600 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 50);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false }));
  sprite.renderOrder = 10;
  return sprite;
}

export default function Viewer({ attachmentId, highlightMeshes, onMeshes }) {
  const mountRef = useRef(null);
  const stateRef = useRef(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);

  // Build the scene once per attachment.
  useEffect(() => {
    let disposed = false;
    const mount = mountRef.current;
    const width = mount.clientWidth || 600;
    const height = 340;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#ffffff', '#445566', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 2.0);
    sun.position.set(3, 6, 4);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.01, 10000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    let frame;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(loop);
    };
    loop();

    const onResize = () => {
      const w = mount.clientWidth || width;
      renderer.setSize(w, height);
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
    };
    window.addEventListener('resize', onResize);

    (async () => {
      try {
        const buffer = await fetchAttachment(attachmentId);
        const gltf = await new GLTFLoader().parseAsync(buffer, '');
        if (disposed) return;
        const root = gltf.scene;
        scene.add(root);

        // Map glTF mesh index -> three.js meshes, using the loader's associations.
        const byMeshIndex = new Map();
        root.traverse((obj) => {
          if (!obj.isMesh) return;
          const assoc = gltf.parser.associations.get(obj) ?? gltf.parser.associations.get(obj.parent);
          const index = assoc?.meshes;
          if (index === undefined) return;
          if (!byMeshIndex.has(index)) byMeshIndex.set(index, []);
          byMeshIndex.get(index).push(obj);
          obj.userData.originalMaterial = obj.material;
        });

        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        scene.add(new THREE.Box3Helper(box, '#1D7AFC'));
        const label = textSprite(`${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m`);
        const longest = Math.max(size.x, size.y, size.z, 0.01);
        label.scale.set(longest * 0.6, longest * 0.11, 1);
        label.position.set(center.x, box.max.y + longest * 0.12, center.z);
        scene.add(label);

        const human = makeHuman();
        human.position.set(box.max.x + Math.max(0.4, longest * 0.15), box.min.y, center.z);
        scene.add(human);

        const fit = new THREE.Box3().setFromObject(root).union(new THREE.Box3().setFromObject(human));
        const fitSize = fit.getSize(new THREE.Vector3());
        const fitCenter = fit.getCenter(new THREE.Vector3());
        const distance = Math.max(fitSize.x, fitSize.y, fitSize.z) * 1.6;
        camera.position.set(fitCenter.x + distance * 0.6, fitCenter.y + distance * 0.45, fitCenter.z + distance * 0.9);
        camera.near = distance / 1000;
        camera.far = distance * 100;
        camera.updateProjectionMatrix();
        controls.target.copy(fitCenter);

        stateRef.current = { byMeshIndex };
        onMeshes?.([...byMeshIndex.keys()]);
        setStatus('ready');
      } catch (e) {
        if (!disposed) {
          setError(e.message ?? String(e));
          setStatus('error');
        }
      }
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      stateRef.current = null;
    };
  }, [attachmentId]);

  // Re-apply highlight whenever the selected check changes.
  useEffect(() => {
    const state = stateRef.current;
    if (!state || status !== 'ready') return;
    const targets = new Set(highlightMeshes ?? []);
    for (const [index, meshes] of state.byMeshIndex) {
      for (const mesh of meshes) {
        const original = mesh.userData.originalMaterial;
        if (!targets.size) {
          mesh.material = original;
        } else if (targets.has(index)) {
          const m = (Array.isArray(original) ? original[0] : original).clone();
          m.color = HIGHLIGHT.clone();
          m.emissive = HIGHLIGHT.clone().multiplyScalar(0.45);
          m.map = null;
          mesh.material = m;
        } else {
          const m = (Array.isArray(original) ? original[0] : original).clone();
          m.transparent = true;
          m.opacity = 0.18;
          mesh.material = m;
        }
      }
    }
  }, [highlightMeshes, status]);

  return (
    <div className="viewer">
      <div ref={mountRef} className="viewer-canvas" />
      {status === 'loading' && <div className="viewer-overlay">Loading 3D preview…</div>}
      {status === 'error' && <div className="viewer-overlay error">Preview unavailable: {error}</div>}
      <div className="viewer-legend">
        <span><i className="swatch box" /> Bounds (m)</span>
        <span><i className="swatch human" /> 1.8 m person</span>
        {highlightMeshes?.length ? <span><i className="swatch hot" /> Meshes failing the selected check</span> : <span>Drag to orbit · scroll to zoom</span>}
      </div>
    </div>
  );
}
