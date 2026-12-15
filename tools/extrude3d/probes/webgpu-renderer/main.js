/**
 * C1 隔离探针：Three.js 官方 WebGPURenderer + MeshPhysicalMaterial。
 * 不进入生产 Vite 构建入口；用于 Codex 在真实浏览器 / GPU 上核对 WebGPU 与 WebGL2 的差异。
 */
import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const forceWebGL = params.get("backend") === "webgl2";

const PRESETS = {
  glass: {
    color: "#ffffff",
    metalness: 0,
    roughness: 0.03,
    transmission: 1,
    thickness: 1.2,
    ior: 1.5,
    dispersion: 0.09,
    envMapIntensity: 1
  },
  chrome: { color: "#f5f7fa", metalness: 1, roughness: 0.05, envMapIntensity: 1.35 },
  brushed: {
    color: "#b7bac0",
    metalness: 1,
    roughness: 0.32,
    anisotropy: 0.85,
    anisotropyRotation: 0,
    envMapIntensity: 1.2
  }
};

const canvas = $("probe-canvas");
const stage = $("stage");
const statusEl = $("status");
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
const controls = new OrbitControls(camera, canvas);

let ready = false;
let objectsGroup = null;
let pmrem = null;
let frameTimes = [];
let lastFrame = 0;
let benchEnd = 0;
let lastPng = null;
let selected = null;
let transformControls = null;
let transformHelper = null;
let objectSerial = 0;
let pointerDown = null;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const MAX_OBJECTS = 8;

function setStatus(text) {
  statusEl.textContent = text;
}

function materialFor(kind) {
  return new THREE.MeshPhysicalMaterial({ ...PRESETS[kind] });
}

function makeGeometry(i) {
  if (i === 0) return new THREE.TorusKnotGeometry(1.15, 0.38, 140, 24);
  return new THREE.BoxGeometry(1.8, 1.8, 1.2, 24, 24, 12);
}

function disposeObject(object) {
  if (!object) return;
  object.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) node.material.dispose();
  });
}

function selectObject(mesh) {
  selected = mesh || null;
  if (transformControls) {
    if (selected) transformControls.attach(selected);
    else transformControls.detach();
  }
  $("selection").textContent = selected
    ? `已选：${selected.userData.name} · 位置 ${selected.position.toArray().map((v) => v.toFixed(2)).join(", ")}`
    : "点击对象选择；拖动 gizmo 调整";
  renderOnce();
}

function addObject({ atIndex = null, preset = $("preset").value } = {}) {
  if (!objectsGroup) return null;
  if (objectsGroup.children.length >= MAX_OBJECTS) {
    setStatus(`对象预算上限 ${MAX_OBJECTS}，本次添加已拒绝，旧场景保留。`);
    return null;
  }
  const index = atIndex == null ? objectsGroup.children.length : atIndex;
  const mesh = new THREE.Mesh(makeGeometry(index % 2), materialFor(preset));
  mesh.userData.name = `对象 ${objectSerial + 1}`;
  objectSerial += 1;
  const count = objectsGroup.children.length;
  if (count === 0) {
    mesh.position.set(0, 0, 0);
  } else {
    mesh.position.set(count % 2 === 0 ? 1.35 : -1.35, count % 3 === 0 ? 0.35 : -0.15, 0);
    mesh.rotation.y = count % 2 === 0 ? 0.3 : -0.35;
  }
  objectsGroup.add(mesh);
  return mesh;
}

function rebuildObjects() {
  if (!objectsGroup) return;
  selectObject(null);
  disposeObject(objectsGroup);
  while (objectsGroup.children.length) objectsGroup.remove(objectsGroup.children[0]);
  objectSerial = 0;
  const count = Number($("objects").value) || 1;
  for (let i = 0; i < count; i += 1) {
    const mesh = addObject({ atIndex: i, preset: $("preset").value });
    if (count === 1) {
      mesh.position.set(0, 0, 0);
    } else {
      mesh.position.set(i === 0 ? -1.45 : 1.35, i === 0 ? 0.1 : -0.15, 0);
      mesh.scale.setScalar(i === 0 ? 0.9 : 1);
      mesh.rotation.y = i === 0 ? -0.35 : 0.3;
    }
  }
  renderOnce();
}

function applyPresetToSelection() {
  const preset = $("preset").value;
  if (!selected) {
    for (const object of objectsGroup ? objectsGroup.children : []) {
      object.material.dispose();
      object.material = materialFor(preset);
    }
  } else {
    selected.material.dispose();
    selected.material = materialFor(preset);
  }
  renderOnce();
}

function pickObject(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = objectsGroup ? raycaster.intersectObjects(objectsGroup.children, false) : [];
  return hits.length ? hits[0].object : null;
}

function resize() {
  const width = Math.max(1, stage.clientWidth);
  const height = Math.max(1, stage.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderOnce();
}

function applyTransparency() {
  const transparent = $("transparent").checked;
  renderer.setClearColor(0x000000, transparent ? 0 : 1);
  renderer.setClearAlpha(transparent ? 0 : 1);
  scene.background = transparent ? null : new THREE.Color("#ffffff");
  renderOnce();
}

function renderOnce() {
  if (!ready) return;
  renderer.render(scene, camera);
}

function resetView() {
  camera.position.set(4.2, 3.0, 6.6);
  controls.target.set(0, 0, 0);
  controls.update();
  renderOnce();
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

async function exportPng() {
  if (!ready) return null;
  const width = Math.max(1, canvas.width);
  const height = Math.max(1, canvas.height);
  const target = new THREE.RenderTarget(width, height, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.SRGBColorSpace,
    samples: 4
  });
  try {
    const oldTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(oldTarget);
    const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    const bytes = pixels instanceof Uint8Array ? pixels : new Uint8Array(pixels.buffer);
    if (bytes.length < width * height * 4) throw new Error(`读回长度不足：${bytes.length}`);
    const scratch = document.createElement("canvas");
    scratch.width = width;
    scratch.height = height;
    const ctx = scratch.getContext("2d");
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      const src = (height - 1 - y) * width * 4;
      const dst = y * width * 4;
      image.data.set(bytes.subarray(src, src + width * 4), dst);
    }
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise((resolve) => scratch.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG 编码失败");
    lastPng = blob;
    downloadBlob(blob, `c1-probe-${$("preset").value}-${width}x${height}.png`);
    return blob;
  } finally {
    target.dispose();
  }
}

async function benchmark(seconds = 10) {
  if (!ready) return null;
  frameTimes = [];
  lastFrame = performance.now();
  benchEnd = performance.now() + seconds * 1000;
  await new Promise((resolve) => {
    const stop = () => (performance.now() >= benchEnd ? resolve() : requestAnimationFrame(stop));
    requestAnimationFrame(stop);
  });
  const sorted = [...frameTimes].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] || 0;
  return { frames: sorted.length, medianMs: pick(0.5), p95Ms: pick(0.95) };
}

async function init() {
  try {
    await renderer.init();
  } catch (error) {
    setStatus(`WebGPURenderer 初始化失败：${error && error.message ? error.message : String(error)}`);
    throw error;
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 5);
  scene.add(key);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 0.6));
  controls.enableDamping = true;
  controls.addEventListener("change", renderOnce);
  transformControls = new TransformControls(camera, canvas);
  transformControls.setMode("translate");
  transformControls.setSize(0.8);
  transformControls.addEventListener("dragging-changed", (event) => {
    controls.enabled = !event.value;
  });
  transformControls.addEventListener("objectChange", () => {
    if (selected) {
      $("selection").textContent = `已选：${selected.userData.name} · 位置 ${selected.position.toArray().map((v) => v.toFixed(2)).join(", ")}`;
    }
    renderOnce();
  });
  transformHelper = transformControls.getHelper();
  scene.add(transformHelper);
  resetView();
  ready = true;
  resize();
  objectsGroup = new THREE.Group();
  scene.add(objectsGroup);
  rebuildObjects();
  applyTransparency();
  renderer.setAnimationLoop((time) => {
    if (!ready) return;
    if (benchEnd && time <= benchEnd) {
      if (lastFrame) frameTimes.push(time - lastFrame);
      lastFrame = time;
    } else if (benchEnd) {
      benchEnd = 0;
    }
    const changed = controls.update();
    if (changed) renderer.render(scene, camera);
  });
  const backend = forceWebGL ? "WebGL2 (forceWebGL)" : "WebGPU";
  setStatus(`就绪 · 后端请求=${backend} · fallback=${renderer.backend && renderer.backend.isWebGLBackend ? "是" : "否"} · ${renderer.backend && renderer.backend.constructor ? renderer.backend.constructor.name : "unknown"}`);
}

$("mode").value = forceWebGL ? "webgl2" : "webgpu";
$("mode").addEventListener("change", () => {
  const next = $("mode").value === "webgl2" ? "backend=webgl2" : "";
  location.search = next ? `?${next}` : "";
});
$("preset").addEventListener("change", applyPresetToSelection);
$("objects").addEventListener("change", rebuildObjects);
$("transparent").addEventListener("change", applyTransparency);
$("reset").addEventListener("click", resetView);
$("mode-translate").addEventListener("click", () => transformControls && transformControls.setMode("translate"));
$("mode-rotate").addEventListener("click", () => transformControls && transformControls.setMode("rotate"));
$("mode-scale").addEventListener("click", () => transformControls && transformControls.setMode("scale"));
$("add-object").addEventListener("click", () => {
  const mesh = addObject();
  if (mesh) selectObject(mesh);
});
$("delete-object").addEventListener("click", () => {
  if (!selected) {
    setStatus("先选中要删除的对象。");
    return;
  }
  const target = selected;
  selectObject(null);
  objectsGroup.remove(target);
  disposeObject(target);
  renderOnce();
  setStatus(`已删除对象；剩余 ${objectsGroup.children.length} 个。`);
});
canvas.addEventListener("pointerdown", (event) => {
  pointerDown = { x: event.clientX, y: event.clientY };
});
canvas.addEventListener("pointerup", (event) => {
  if (!pointerDown) return;
  const moved = Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y);
  pointerDown = null;
  if (moved > 4 || !ready) return;
  selectObject(pickObject(event));
});
$("export").addEventListener("click", () => {
  exportPng().catch((error) => setStatus(`PNG 导出失败：${error && error.message ? error.message : String(error)}`));
});
$("bench").addEventListener("click", async () => {
  setStatus("测量 10 秒帧间隔…");
  const result = await benchmark(10);
  setStatus(`帧间隔中位数 ${result.medianMs.toFixed(2)} ms · P95 ${result.p95Ms.toFixed(2)} ms · ${result.frames} 帧`);
});
window.addEventListener("resize", resize);

window.__webgpuProbe = {
  get ready() {
    return ready;
  },
  renderer,
  scene,
  camera,
  setPreset(id) {
    if (!PRESETS[id]) return;
    $("preset").value = id;
    applyPresetToSelection();
  },
  setObjects(count) {
    $("objects").value = String(count);
    rebuildObjects();
  },
  getSceneState() {
    return {
      objects: objectsGroup ? objectsGroup.children.length : 0,
      selected: selected ? selected.userData.name : null,
      preset: $("preset").value,
      transformMode: transformControls ? transformControls.getMode() : null
    };
  },
  setTransparent(value) {
    $("transparent").checked = !!value;
    applyTransparency();
  },
  exportPng,
  benchmark,
  getLastPng: () => lastPng
};

init().catch(() => {});
