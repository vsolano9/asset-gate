/**
 * three.js viewer for one glTF/GLB attachment.
 * Highlights the meshes named by the selected check, draws the bounding box with
 * its size in metres, and stands a 1.8 m human silhouette next to the asset so
 * scale mistakes (centimetres vs metres) are obvious at a glance.
 *
 * It renders on demand (orbit, damping, resize, highlight) and releases its WebGL
 * context, GPU resources and decoder workers on unmount.
 */
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { requestJira } from '@forge/bridge';

const DIMMED_OPACITY = 0.18;
const VIEW_DIRECTION = new THREE.Vector3(0.6, 0.45, 0.9).normalize();

async function fetchAttachment(id) {
  const res = await requestJira(`/rest/api/3/attachment/content/${id}`);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  return res.arrayBuffer();
}

/**
 * Viewer colours come from the theme-aware custom properties on `.viewer` (styles.css),
 * resolved by the browser to rgb() so three.js and canvas 2D can use them.
 */
function readPalette(element) {
  const resolve = (property) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${property})`;
    element.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    return rgb;
  };
  return {
    bounds: resolve('--viewer-bounds'),
    person: resolve('--viewer-person'),
    highlight: resolve('--viewer-highlight'),
    labelBackground: resolve('--viewer-label-bg'),
    labelText: resolve('--viewer-label-text'),
  };
}

/** Simple human reference: a 1.8 m capsule with a head, beside the asset. */
function makeHuman(color) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.55, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.0, 6, 12), mat);
  body.position.y = 0.7;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), mat);
  head.position.y = 1.67;
  group.add(body, head);
  group.name = 'human-reference-1.8m';
  return group;
}

/** Screen-facing text label; returns the sprite and its width/height ratio. */
function textSprite(text, palette) {
  const font = '600 44px system-ui, sans-serif';
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = font;
  const width = Math.ceil(measure.measureText(text).width) + 48;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = palette.labelBackground;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.roundRect(0, 0, width, 80, 16);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = palette.labelText;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, 42);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.renderOrder = 10;
  return { sprite, aspect: width / 80 };
}

/** GLTF loader that also decodes Draco, meshopt and KTX2 from decoders shipped in the app bundle. */
function makeLoader(renderer) {
  const loader = new GLTFLoader();
  const draco = new DRACOLoader().setDecoderPath('./decoders/draco/');
  const ktx2 = new KTX2Loader().setTranscoderPath('./decoders/basis/').detectSupport(renderer);
  loader.setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  return { loader, dispose: () => { draco.dispose(); ktx2.dispose(); } };
}

const materialsOf = (value) => (Array.isArray(value) ? value : value ? [value] : []);

function disposeMaterial(material) {
  for (const value of Object.values(material)) {
    if (!value?.isTexture) continue;
    value.dispose();
    value.image?.close?.(); // decoded ImageBitmaps hold memory until closed
  }
  material.dispose();
}

/** Frees the GPU buffers, materials and textures of everything under `root`, highlight originals included. */
function disposeObject(root) {
  const materials = new Set();
  root.traverse((obj) => {
    obj.geometry?.dispose();
    for (const m of materialsOf(obj.material)) materials.add(m);
    for (const m of materialsOf(obj.userData.originalMaterial)) materials.add(m);
  });
  materials.forEach(disposeMaterial);
}

/** Renderer, scene, camera and controls that draw a frame only when something changed. Sized by the mount's CSS box. */
function createStage(mount) {
  const width = Math.max(1, mount.clientWidth);
  const height = Math.max(1, mount.clientHeight);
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

  let frame = null;
  const renderFrame = () => {
    frame = null;
    controls.update(); // emits 'change' while damping still moves the camera, which requests the next frame
    renderer.render(scene, camera);
  };
  const requestRender = () => {
    if (frame === null) frame = requestAnimationFrame(renderFrame);
  };
  controls.addEventListener('change', requestRender);

  const resizeObserver = new ResizeObserver(() => {
    const w = mount.clientWidth;
    const h = mount.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  });
  resizeObserver.observe(mount);

  const dispose = () => {
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    controls.removeEventListener('change', requestRender);
    controls.dispose();
    disposeObject(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
  return { renderer, scene, camera, controls, requestRender, dispose };
}

/** glTF mesh index -> three.js meshes, using the loader's associations; remembers each original material. */
function indexMeshes(gltf) {
  const byMeshIndex = new Map();
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    const assoc = gltf.parser.associations.get(obj) ?? gltf.parser.associations.get(obj.parent);
    const index = assoc?.meshes;
    if (index === undefined) return;
    obj.userData.primitive = assoc?.primitives ?? 0;
    obj.userData.originalMaterial = obj.material;
    if (!byMeshIndex.has(index)) byMeshIndex.set(index, []);
    byMeshIndex.get(index).push(obj);
  });
  return byMeshIndex;
}

/** Adds the bounds box, its size label and the 1.8 m person, then frames the camera on all of it. */
function stageAsset({ scene, camera, controls }, root, palette) {
  scene.add(root);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  scene.add(new THREE.Box3Helper(box, new THREE.Color(palette.bounds)));
  const { sprite: label, aspect } = textSprite(`${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m`, palette);
  const longest = Math.max(size.x, size.y, size.z, 0.01);
  const labelHeight = longest * 0.09;
  label.scale.set(labelHeight * aspect, labelHeight, 1);
  label.position.set(center.x, box.max.y + labelHeight * 1.2, center.z);
  scene.add(label);

  const human = makeHuman(new THREE.Color(palette.person));
  human.position.set(box.max.x + Math.max(0.4, longest * 0.15), box.min.y, center.z);
  scene.add(human);
  // Fixed-size marker so the reference person stays visible next to a mis-scaled asset.
  const { sprite: tag, aspect: tagAspect } = textSprite('1.8 m person ▼', palette);
  tag.material.sizeAttenuation = false;
  tag.scale.set(0.05 * tagAspect, 0.05, 1);
  tag.center.set(0.5, 0);
  tag.position.set(human.position.x, human.position.y + 1.9, human.position.z);
  scene.add(tag);

  // Frame the asset, the person and the size label from a raised three-quarter view.
  const fit = new THREE.Box3().setFromObject(root).union(new THREE.Box3().setFromObject(human));
  fit.expandByPoint(new THREE.Vector3(center.x, label.position.y + labelHeight, center.z));
  const sphere = fit.getBoundingSphere(new THREE.Sphere());
  const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const narrowestHalfAngle = Math.min(halfFov, Math.atan(Math.tan(halfFov) * camera.aspect));
  const distance = sphere.radius / Math.sin(narrowestHalfAngle);
  camera.position.copy(sphere.center).addScaledVector(VIEW_DIRECTION, distance);
  camera.near = distance / 1000;
  camera.far = distance * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(sphere.center);
  controls.update();
}

/**
 * Swaps materials so the targeted meshes glow and the rest fade; no targets restores the originals.
 * Each target is { index, primitives? }: a whole mesh, or only some of its primitives.
 * Returns the materials it created so the next call can dispose them.
 */
function applyHighlight(byMeshIndex, targets, color, previousClones) {
  previousClones.forEach((m) => m.dispose());
  const clones = [];
  const wanted = new Map(targets.map((t) => [t.index, Array.isArray(t.primitives) ? t.primitives : null]));
  const restyle = (original, change) => {
    const material = (Array.isArray(original) ? original[0] : original).clone();
    change(material);
    clones.push(material);
    return material;
  };
  for (const [index, meshes] of byMeshIndex) {
    const prims = wanted.get(index);
    for (const mesh of meshes) {
      const original = mesh.userData.originalMaterial;
      const hit = wanted.has(index) && (prims === null || prims.includes(mesh.userData.primitive));
      if (!wanted.size) {
        mesh.material = original;
      } else if (hit) {
        mesh.material = restyle(original, (m) => {
          m.color = color.clone();
          m.emissive = color.clone().multiplyScalar(0.45);
          m.map = null;
        });
      } else {
        mesh.material = restyle(original, (m) => {
          m.transparent = true;
          m.opacity = DIMMED_OPACITY;
        });
      }
    }
  }
  return clones;
}

/** Stable key so the highlight is re-applied only when its content changes, not on every poll. */
const highlightKeyOf = (targets) => JSON.stringify(targets ?? []);

/** Jira's colour mode ('light' | 'dark'), following changes to data-color-mode on <html>. */
function useColorMode() {
  const root = document.documentElement;
  const [mode, setMode] = useState(root.dataset.colorMode ?? 'light');
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(root.dataset.colorMode ?? 'light'));
    observer.observe(root, { attributes: true, attributeFilter: ['data-color-mode'] });
    return () => observer.disconnect();
  }, [root]);
  return mode;
}

/** The viewer is rebuilt when Jira switches colour mode, so the scene picks up the new token colours. */
export default function Viewer(props) {
  return <ThemedViewer key={useColorMode()} {...props} />;
}

function ThemedViewer({ attachmentId, highlightMeshes }) {
  const mountRef = useRef(null);
  const loadedRef = useRef(null); // { byMeshIndex, highlightColor, clones, requestRender } once the asset is on stage
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const highlightKey = highlightKeyOf(highlightMeshes);

  // Build the stage and load the asset once per attachment.
  useEffect(() => {
    let disposed = false;
    const mount = mountRef.current;
    const fail = (e) => {
      if (disposed) return;
      setError(e.message ?? String(e));
      setStatus('error');
    };
    let stage;
    try {
      stage = createStage(mount);
    } catch (e) {
      fail(e);
      return undefined;
    }
    const palette = readPalette(mount);
    const loaders = makeLoader(stage.renderer);

    (async () => {
      try {
        const buffer = await fetchAttachment(attachmentId);
        if (disposed) return; // the decoders are already disposed
        const gltf = await loaders.loader.parseAsync(buffer, '');
        if (disposed) {
          disposeObject(gltf.scene);
          return;
        }
        const byMeshIndex = indexMeshes(gltf);
        stageAsset(stage, gltf.scene, palette);
        loadedRef.current = { byMeshIndex, highlightColor: new THREE.Color(palette.highlight), clones: [], requestRender: stage.requestRender };
        setStatus('ready');
        stage.requestRender();
      } catch (e) {
        fail(e);
      }
    })();

    return () => {
      disposed = true;
      loadedRef.current = null;
      loaders.dispose();
      stage.dispose();
    };
  }, [attachmentId]);

  // Re-apply the highlight when the selected check changes.
  useEffect(() => {
    const loaded = loadedRef.current;
    if (!loaded || status !== 'ready') return;
    loaded.clones = applyHighlight(loaded.byMeshIndex, JSON.parse(highlightKey), loaded.highlightColor, loaded.clones);
    loaded.requestRender();
  }, [highlightKey, status]);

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
