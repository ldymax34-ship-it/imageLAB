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
let lastPng = null;
let selected = null;
let transformControls = null;
let transformHelper = null;
let objectSerial = 0;
let exportSerial = 0;
let exporting = false;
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
  objectsGroup.add(mesh);
  layoutObjects();
  return mesh;
}

/** 1 / 2 个对象沿用原有构图；3 个以上排成网格，避免旧公式让第 5/6/8 个对象完全重叠。 */
function layoutObjects() {
  if (!objectsGroup) return;
  const meshes = objectsGroup.children;
  const count = meshes.length;
  meshes.forEach((mesh, index) => {
    if (count === 1) {
      mesh.position.set(0, 0, 0);
      mesh.scale.setScalar(1);
      mesh.rotation.set(0, 0, 0);
    } else if (count === 2) {
      mesh.position.set(index === 0 ? -1.45 : 1.35, index === 0 ? 0.1 : -0.15, 0);
      mesh.scale.setScalar(index === 0 ? 0.9 : 1);
      mesh.rotation.set(0, index === 0 ? -0.35 : 0.3, 0);
    } else {
      const columns = 4;
      const rows = Math.ceil(count / columns);
      const column = index % columns;
      const row = Math.floor(index / columns);
      mesh.position.set((column - (columns - 1) / 2) * 1.55, ((rows - 1) / 2 - row) * 1.45, 0);
      mesh.scale.setScalar(0.33);
      mesh.rotation.set(row % 2 ? 0.08 : -0.08, column % 2 ? 0.35 : -0.35, 0);
    }
  });
}

function rebuildObjects() {
  if (!objectsGroup) return;
  selectObject(null);
  disposeObject(objectsGroup);
  while (objectsGroup.children.length) objectsGroup.remove(objectsGroup.children[0]);
  objectSerial = 0;
  const count = Number($("objects").value) || 1;
  for (let i = 0; i < count; i += 1) {
    addObject({ atIndex: i, preset: $("preset").value });
  }
  layoutObjects();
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
  // OrbitControls 的阻尼惯性会在重置后继续改写机位；关闭阻尼 update 一次可清空残余增量。
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.update();
  camera.position.set(4.2, 3.0, 6.6);
  controls.target.set(0, 0, 0);
  controls.update();
  controls.enableDamping = damping;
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
  if (!ready || exporting) return null;
  const width = Math.max(1, canvas.width);
  const height = Math.max(1, canvas.height);
  const transparent = $("transparent").checked;
  const target = new THREE.RenderTarget(width, height, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.SRGBColorSpace,
    samples: 4
  });
  const helperWasVisible = transformHelper ? transformHelper.visible : false;
  const controlsWereEnabled = controls.enabled;
  const transformWasEnabled = transformControls ? transformControls.enabled : false;
  // 导出期间冻结相机 / gizmo，并隐藏编辑辅助轴，保证导出帧不含 UI 且与当前机位一致。
  exporting = true;
  controls.enabled = false;
  if (transformControls) transformControls.enabled = false;
  if (transformHelper) transformHelper.visible = false;
  try {
    const oldTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(oldTarget);
    const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    const pixels = raw instanceof Uint8Array ? raw : new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength);
    if (pixels.length < width * height * 4) throw new Error(`读回长度不足：${pixels.length}`);
    // WebGPU readback 按 256 字节行对齐，且末行不补 padding：1090×4=4360 时整图长度为
    // (height-1)×4608 + 4360，不能靠 len/height 或 len%height 猜测；WebGL2 仍可能是紧密行。
    const alignedRowPitch = Math.ceil((width * 4) / 256) * 256;
    const paddedMinLength = (height - 1) * alignedRowPitch + width * 4;
    const rowPitch = alignedRowPitch !== width * 4 && pixels.length >= paddedMinLength && pixels.length < alignedRowPitch * height + 256
      ? alignedRowPitch
      : width * 4;
    if (rowPitch < width * 4 || (height - 1) * rowPitch + width * 4 > pixels.length) {
      throw new Error(`读回行步长非法：${rowPitch}，长度 ${pixels.length}`);
    }
    const scratch = document.createElement("canvas");
    scratch.width = width;
    scratch.height = height;
    const ctx = scratch.getContext("2d");
    const image = ctx.createImageData(width, height);
    // WebGPU readback 已是自上而下；WebGL2 readRenderTargetPixelsAsync 仍以左下为原点。
    const flipY = !!(renderer.backend && renderer.backend.isWebGLBackend);
    for (let y = 0; y < height; y += 1) {
      const src = (flipY ? height - 1 - y : y) * rowPitch;
      const dst = y * width * 4;
      for (let x = 0; x < width; x += 1) {
        const s = src + x * 4;
        const d = dst + x * 4;
        let a = pixels[s + 3];
        let r = pixels[s];
        let g = pixels[s + 1];
        let b = pixels[s + 2];
        if (transparent) {
          // WebGPURenderer 的透明输出按预乘 alpha 写回；PNG 需要直通 alpha。
          if (a > 0 && a < 255) {
            const inv = 255 / a;
            r = Math.min(255, Math.round(r * inv));
            g = Math.min(255, Math.round(g * inv));
            b = Math.min(255, Math.round(b * inv));
          }
        } else {
          a = 255;
        }
        image.data[d] = r;
        image.data[d + 1] = g;
        image.data[d + 2] = b;
        image.data[d + 3] = a;
      }
    }
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise((resolve) => scratch.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG 编码失败");
    lastPng = blob;
    exportSerial += 1;
    const stamp = Date.now();
    downloadBlob(blob, `c1-probe-${$("preset").value}-${width}x${height}-${stamp}-${String(exportSerial).padStart(3, "0")}.png`);
    return blob;
  } finally {
    exporting = false;
    if (transformHelper) transformHelper.visible = helperWasVisible;
    controls.enabled = controlsWereEnabled;
    if (transformControls) transformControls.enabled = transformWasEnabled;
    target.dispose();
  }
}

async function benchmark(seconds = 10) {
  if (!ready) return null;
  // 基准期间每帧都真实 renderer.render，而不是只统计空闲 rAF 节拍。
  const samples = [];
  let last = performance.now();
  const endAt = last + seconds * 1000;
  await new Promise((resolve) => {
    const step = (now) => {
      samples.push(now - last);
      last = now;
      renderOnce();
      if (now < endAt) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
  const sorted = samples.slice(1).sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] || 0;
  return { frames: sorted.length, medianMs: pick(0.5), p95Ms: pick(0.95), renders: sorted.length };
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
  transformControls.addEventListener("change", renderOnce);
  transformHelper = transformControls.getHelper();
  scene.add(transformHelper);
  resetView();
  ready = true;
  resize();
  objectsGroup = new THREE.Group();
  scene.add(objectsGroup);
  rebuildObjects();
  applyTransparency();
  renderer.setAnimationLoop(() => {
    if (!ready) return;
    // 导出读回期间冻结 OrbitControls 阻尼，否则相机在导出 Promise 完成前仍会漂移。
    if (exporting) return;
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
$("mode-translate").addEventListener("click", () => {
  if (!transformControls) return;
  transformControls.setMode("translate");
  renderOnce();
});
$("mode-rotate").addEventListener("click", () => {
  if (!transformControls) return;
  transformControls.setMode("rotate");
  renderOnce();
});
$("mode-scale").addEventListener("click", () => {
  if (!transformControls) return;
  transformControls.setMode("scale");
  renderOnce();
});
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
