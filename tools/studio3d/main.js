/**
 * ImageLAB 3D Studio V2 · 单工作区（Three.js 官方 WebGPURenderer / WebGL2 回退）
 *
 * 组合官方能力：WebGPURenderer + MeshPhysicalMaterial（透射 / 色散 / 各向异性 / 贴图）、
 * OrbitControls、TransformControls、AnimationMixer 兼容的姿态函数、GLTFExporter / GLTFLoader、
 * Mediabunny + WebCodecs 视频编码。旧版 vgpu 精细玻璃与色散光束保留在 ../extrude3d/ 入口。
 * 不改变全局渲染约定，不引入新着色算法或后端服务。
 */
import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RectAreaLightTexturesLib } from "three/addons/lights/RectAreaLightTexturesLib.js";
import { RectAreaLightHelper } from "three/addons/helpers/RectAreaLightHelper.js";
import { buildExtrudedGeometry } from "@visant/extrude3d";
import { inspectSvg, LIMITS } from "../extrude3d/svg-guard.js";
import { parseFont, textToSvg, fontLabel, TEXT_LIMITS } from "../extrude3d/text-to-svg.js";
import fontUrl from "../extrude3d/fonts/ZCOOLQingKeHuangYou-Regular.ttf?url";
import ringSvgText from "../extrude3d/samples/square-ring.svg?raw";
import {
  MATERIAL_PRESETS, MATERIAL_BY_ID, LIGHTING_PRESETS, ANIMATION_TYPES, ASPECTS,
  animationPose, exportDimensions, videoFrameCount, formatBytes, clampNumber, cloneLightingPreset
} from "./core.js";
import fabricColorUrl from "./assets/textures/fabric_pattern_05_col_01_1k.jpg?url";
import fabricRoughUrl from "./assets/textures/fabric_pattern_05_rough_1k.jpg?url";
import fabricNormalUrl from "./assets/textures/fabric_pattern_05_nor_gl_1k.jpg?url";
import fabricAoUrl from "./assets/textures/fabric_pattern_05_ao_1k.jpg?url";
import wornColorUrl from "./assets/textures/rusty_metal_02_diff_1k.jpg?url";
import wornRoughUrl from "./assets/textures/rusty_metal_02_rough_1k.jpg?url";
import wornNormalUrl from "./assets/textures/rusty_metal_02_nor_gl_1k.jpg?url";
import wornAoUrl from "./assets/textures/rusty_metal_02_ao_1k.jpg?url";

const ui = (sel) => document.querySelector(sel);
const uiAll = (sel) => [...document.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

const els = {
  app: ui("#app"), frame: ui("#stage-frame"), bgLayer: ui("#bg-layer"), canvas: ui("#stage"),
  loading: ui("#stage-loading"), pill: ui("#selection-pill"), emptyHint: ui("#empty-hint"),
  objectList: ui("#object-list"), objectRows: ui("#object-rows"), objectCount: ui("#object-count"),
  toggleObjects: ui("#toggle-objects"), duplicate: ui("#duplicate-object"), rename: ui("#rename-object"),
  hideObject: ui("#hide-object"), deleteObject: ui("#delete-object"), addCube: ui("#add-cube"),
  materialBrowser: ui("#material-browser"), materialGrid: ui("#material-grid"),
  inspector: ui("#inspector"), inspectorTitle: ui("#inspector-title"), inspectorBody: ui("#inspector-body"),
  contextBar: ui("#context-bar"), transformBar: ui("#transform-bar"), toast: ui("#toast"),
  undo: ui("#undo"), redo: ui("#redo"), play: ui("#play-toggle"),
  openMaterials: ui("#open-materials"), openLighting: ui("#open-lighting"), openAnimation: ui("#open-animation"),
  openBackground: ui("#open-background"), openExport: ui("#open-export"),
  addText: ui("#add-text"), addRing: ui("#add-ring"), addSvg: ui("#add-svg"), svgFile: ui("#svg-file")
};

const STUDIO = {
  presets: MATERIAL_PRESETS,
  bg: { mode: "studio", color: "#f3f0ea", imageName: "", imageUrl: "", zoom: 1, panX: 0, panY: 0 },
  lighting: cloneLightingPreset("chrome-red"), selectedLightId: "key", lightEditPart: "position", soloLightId: null,
  aspect: "view", exportScale: 1, quality: "hd", format: "png", transparent: false,
  activePanel: null, selectedId: null, playing: false, loop: true, time: 0,
  exporting: false, cancelExport: false, exportProgress: 0, exportStatus: "",
  renameId: null, objectListCollapsed: true
};

const studio = {
  renderer: null, scene: null, camera: null, controls: null, transformControls: null, transformHelper: null,
  selectionBox: null, objectsRoot: null, environment: null, hemiLight: null, lightGroup: null,
  lightInstances: new Map(), lightEditGroup: null, lightPickMeshes: [], bgImage: null,
  fonts: new Map(), defaultFontKey: null, textures: {}, texturesReady: false,
  materialThumbs: new Map(), lightingThumbs: new Map(), thumbsPromise: null, thumbBusy: false,
  objects: [], nextId: 1, undoStack: [], redoStack: [], dirty: true, lastTick: performance.now(),
  raycaster: new THREE.Raycaster(), pointer: new THREE.Vector2(), pointerDown: null,
  exporting: false, videoCodecSupport: { avc: null, vp: null }, resizeObserver: null
};

/* ------------------------------------------------------------------ 工具 */

function showToast(message, { error = false, ms = 4800 } = {}) {
  els.toast.textContent = message;
  els.toast.classList.toggle("is-error", error);
  els.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { els.toast.hidden = true; }, ms);
}
function byId(id) { return studio.objects.find((o) => o.id === id) || null; }
function selectedEntry() { return byId(STUDIO.selectedId); }
function getCanvasSize() {
  return [Math.max(2, els.canvas.width || 2), Math.max(2, els.canvas.height || 2)];
}
function viewSizeCss() {
  const r = els.frame.getBoundingClientRect();
  return { width: Math.max(2, Math.round(r.width)), height: Math.max(2, Math.round(r.height)) };
}
function fileSafe(name) {
  return String(name || "object").replace(/[\\/:*?"<>|\[\].]/g, "_").trim().slice(0, 48) || "object";
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function textureClone(src, repeat = 1) {
  if (!src) return null;
  const t = src.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.needsUpdate = true;
  return t;
}

/* ------------------------------------------------------------------ 初始化 */

async function boot() {
  await initRenderer();
  await loadAssets();
  // 材质球在主屏第一次渲染前用独立 WebGPURenderer 生成并缓存；之后首屏 / 导出不再触发 GPU 目标切换。
  await buildMaterialThumbs().catch((e) => console.warn("材质预览生成失败", e));
  studio.thumbsPromise = Promise.resolve();
  initScene();
  bindGlobalUi();
  await createInitialScene();
  buildMaterialThumbPlaceholders();
  renderAll();
  setupResize();
  studio.renderer.setAnimationLoop(loop);
  els.loading.hidden = true;
  // 材质球按需生成：只在首次打开材质库时启动，避免与首屏 / 用户操作并发渲染导致 WebGPU 目标竞争。
}

async function initRenderer() {
  const forceWebGL = new URLSearchParams(location.search).get("webgl") === "1" || !navigator.gpu;
  const renderer = new THREE.WebGPURenderer({ canvas: els.canvas, antialias: true, alpha: true, forceWebGL });
  await renderer.init();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  studio.renderer = renderer;
  if (THREE.RectAreaLightNode && RectAreaLightTexturesLib) THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
}

async function loadAssets() {
  const [fontBuf, textures] = await Promise.all([
    fetch(fontUrl).then((r) => { if (!r.ok) throw new Error(`内置字体载入失败 HTTP ${r.status}`); return r.arrayBuffer(); }),
    loadStudioTextures()
  ]);
  const font = parseFont(fontBuf);
  studio.fonts.set("zcool", { font, label: "站酷庆科黄油体（内置）" });
  studio.defaultFontKey = "zcool";
  studio.textures = textures;
  studio.texturesReady = true;
}

async function loadStudioTextures() {
  const loader = new THREE.TextureLoader();
  const load = async (url, srgb, repeat) => {
    const t = await loader.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const [fabricColor, fabricRough, fabricNormal, fabricAo, wornColor, wornRough, wornNormal, wornAo] = await Promise.all([
    load(fabricColorUrl, true, 1.8), load(fabricRoughUrl, false, 1.8), load(fabricNormalUrl, false, 1.8), load(fabricAoUrl, false, 1.8),
    load(wornColorUrl, true, 1.4), load(wornRoughUrl, false, 1.4), load(wornNormalUrl, false, 1.4), load(wornAoUrl, false, 1.4)
  ]);
  return { fabric: { color: fabricColor, rough: fabricRough, normal: fabricNormal, ao: fabricAo }, worn: { color: wornColor, rough: wornRough, normal: wornNormal, ao: wornAo } };
}

function initScene() {
  const scene = new THREE.Scene();
  studio.scene = scene;
  const pmrem = new THREE.PMREMGenerator(studio.renderer);
  studio.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = studio.environment;

  const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 100);
  camera.position.set(0.35, 0.86, 7.35);
  camera.lookAt(0, 0.08, 0);
  studio.camera = camera;

  const controls = new OrbitControls(camera, els.canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minDistance = 1.4;
  controls.maxDistance = 30;
  controls.target.set(0, 0.08, 0);
  controls.addEventListener("change", () => { studio.dirty = true; });
  studio.controls = controls;

  studio.objectsRoot = new THREE.Group();
  scene.add(studio.objectsRoot);

  // V3 动态灯组：HemisphereLight 负责环境补光，直接光来自可编辑灯列表（RectAreaLight / DirectionalLight）。
  studio.hemiLight = new THREE.HemisphereLight(0xffffff, 0x24272c, 0.14);
  studio.lightGroup = new THREE.Group(); studio.lightGroup.name = "StudioLights"; scene.add(studio.lightGroup);
  studio.lightEditGroup = new THREE.Group(); studio.lightEditGroup.name = "LightEditHelpers"; studio.lightEditGroup.visible = false; scene.add(studio.lightEditGroup);
  scene.add(studio.hemiLight);
  // RectAreaLight 需要官方 LTC 贴图；WebGPURenderer 的 WebGL2 后端同样走 RectAreaLightNode。
  if (THREE.RectAreaLightNode && RectAreaLightTexturesLib) THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());

  const tc = new TransformControls(camera, els.canvas);
  tc.setMode("translate");
  tc.setSize(0.72);
  tc.addEventListener("dragging-changed", (event) => {
    controls.enabled = !event.value;
    if (event.value) {
      studio._dragSnapshot = takeSnapshot();
      if (studio._tcContext === "object") { pausePlayback(); applyAllAnimations(0); }
    } else if (studio._dragSnapshot) {
      if (studio._tcContext === "light") {
        pushHistorySnapshot(studio._dragSnapshot); studio._dragSnapshot = null;
        updateLightEditor(); renderInspector();
      } else {
        syncTransformsFromObjects();
        pushHistorySnapshot(studio._dragSnapshot);
        studio._dragSnapshot = null;
        scheduleBgPreview();
        tc.setSize(0.55); // 拖动结束后保留选择并淡化手柄
      }
    }
    studio.dirty = true;
  });
  tc.addEventListener("objectChange", () => {
    if (studio._tcContext === "light") { syncLightFromProxy(studio._tcPart); studio.dirty = true; return; }
    syncTransformsFromObjects();
    studio.selectionBox?.update();
    studio.dirty = true;
    renderPill();
  });
  tc.addEventListener("change", () => { studio.dirty = true; });
  studio.transformControls = tc;
  studio.transformHelper = tc.getHelper();
  scene.add(studio.transformHelper);

  studio.selectionBox = new THREE.BoxHelper(new THREE.Object3D(), 0xff7a2f);
  studio.selectionBox.visible = false;
  studio.selectionBox.material.depthTest = false;
  studio.selectionBox.material.transparent = true;
  scene.add(studio.selectionBox);

  setupCanvasPointerEvents();
  applyLighting();
  syncAspectFrame(false);
}

/* ------------------------------------------------------------------ 材质 */

function makeMaterial(id, overrides = {}) {
  const preset = MATERIAL_BY_ID.get(id) || MATERIAL_PRESETS[0];
  const p = { ...preset.params, ...overrides };
  const mat = new THREE.MeshPhysicalMaterial({
    color: p.color,
    roughness: clampNumber(p.roughness, 0, 1, 0.4),
    metalness: p.metalness === undefined ? 0 : clampNumber(p.metalness, 0, 1, 0),
    envMapIntensity: p.envMapIntensity === undefined ? 1 : clampNumber(p.envMapIntensity, 0, 3, 1)
  });
  mat.name = preset.id;
  if (preset.kind === "glass" || p.transmission) {
    mat.transmission = clampNumber(p.transmission ?? 1, 0, 1, 1);
    mat.thickness = clampNumber(p.thickness ?? 1, 0, 4, 1);
    mat.ior = clampNumber(p.ior ?? 1.5, 1, 2.5, 1.5);
    mat.dispersion = clampNumber(p.dispersion ?? 0, 0, 1, 0);
    mat.transparent = false;
    if (p.attenuationColor) {
      mat.attenuationColor = new THREE.Color(p.attenuationColor);
      mat.attenuationDistance = clampNumber(p.attenuationDistance ?? 1, 0.01, 20, 1);
    }
  }
  if (p.anisotropy) {
    mat.anisotropy = clampNumber(p.anisotropy, 0, 1, 0);
    mat.anisotropyRotation = Number(p.anisotropyRotation) || 0;
  }
  if (p.clearcoat) {
    mat.clearcoat = clampNumber(p.clearcoat, 0, 1, 0);
    mat.clearcoatRoughness = clampNumber(p.clearcoatRoughness ?? 0.15, 0, 1, 0.15);
  }
  if (p.sheen) {
    mat.sheen = clampNumber(p.sheen, 0, 1, 0);
    mat.sheenRoughness = clampNumber(p.sheenRoughness ?? 0.5, 0, 1, 0.5);
    mat.sheenColor = new THREE.Color(p.sheenColor || "#ffffff");
  }
  const texSet = p.textures && studio.textures[p.textures];
  if (texSet) {
    mat.map = textureClone(texSet.color, p.textures === "fabric" ? 1.8 : 1.4);
    mat.roughnessMap = textureClone(texSet.rough, p.textures === "fabric" ? 1.8 : 1.4);
    mat.normalMap = textureClone(texSet.normal, p.textures === "fabric" ? 1.8 : 1.4);
    mat.aoMap = textureClone(texSet.ao, p.textures === "fabric" ? 1.8 : 1.4);
    mat.aoMapIntensity = 0.9;
    mat.normalScale = new THREE.Vector2(p.textures === "worn-metal" ? 0.45 : 0.75, p.textures === "worn-metal" ? 0.45 : 0.75);
  }
  return mat;
}

function disposeMaterial(mat) {
  if (!mat) return;
  for (const key of ["map", "roughnessMap", "normalMap", "aoMap"]) mat[key]?.dispose?.();
  mat.dispose?.();
}

function buildMaterialThumbPlaceholders() {
  for (const preset of MATERIAL_PRESETS) {
    const card = document.createElement("button");
    card.type = "button"; card.className = "mat-card"; card.dataset.material = preset.id;
    card.title = preset.hint || preset.label;
    card.setAttribute("aria-label", `材质：${preset.label}`);
    card.setAttribute("aria-selected", "false");
    const c = document.createElement("canvas"); c.width = 144; c.height = 144;
    const name = document.createElement("span"); name.className = "mat-name"; name.textContent = preset.label;
    card.append(c, name);
    card.addEventListener("click", () => applyMaterialToSelection(preset.id));
    els.materialGrid.appendChild(card);
    if (studio.materialThumbs.has(preset.id)) paintMaterialThumb(preset.id);
  }
}

function paintMaterialThumb(id) {
  const card = els.materialGrid.querySelector(`[data-material="${id}"] canvas`);
  const url = studio.materialThumbs.get(id);
  if (!card || typeof url !== "string") return;
  const img = new Image();
  img.onload = () => { const ctx = card.getContext("2d"); ctx.clearRect(0, 0, card.width, card.height); ctx.drawImage(img, 0, 0, card.width, card.height); };
  img.src = url;
}

async function buildMaterialThumbs() {
  if (studio.materialThumbs.size) return;
  const previewScene = new THREE.Scene();
  previewScene.background = new THREE.Color("#17171a");
  previewScene.add(new THREE.HemisphereLight(0xffffff, 0x38322c, 0.45));
  const key = new THREE.DirectionalLight(0xfff0df, 1.9); key.position.set(3, 5, 4); previewScene.add(key);
  const fill = new THREE.DirectionalLight(0xbcd4ff, 0.35); fill.position.set(-4, 1, 2); previewScene.add(fill);
  const rim = new THREE.DirectionalLight(0xff7a2f, 1.0); rim.position.set(2, 2, -4); previewScene.add(rim);
  const backdropMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#b9b1a6"), toneMapped: false });
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), backdropMat);
  backdrop.position.z = -1.6; previewScene.add(backdrop);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 20); camera.position.set(0, 0, 4.0);
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 56, 36), null); previewScene.add(sphere);
  const size = 144;
  const target = new THREE.RenderTarget(size, size, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.SRGBColorSpace, samples: 4 });
  // 独立预览渲染器：材质球不能借用主屏 WebGPURenderer 的普通 RenderTarget，否则会重建主屏内部帧缓冲，
  // 恢复主循环时提交引用已销毁的 1440×960 目标（WebGPU 校验错误）。独立实例只做 144px 球体并立即 dispose。
  let thumbRenderer = null;
  let thumbEnv = null;
  const generatedThumbs = [];
  try {
    thumbRenderer = new THREE.WebGPURenderer({ canvas: document.createElement("canvas"), antialias: true, alpha: false, forceWebGL: false });
    await thumbRenderer.init();
    thumbRenderer.setSize(size, size, false); thumbRenderer.setPixelRatio(1); thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping; thumbRenderer.toneMappingExposure = 0.9; thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(thumbRenderer);
    thumbEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; previewScene.environment = thumbEnv;
    sphere.material = makeMaterial("metal");
    await thumbRenderer.compileAsync(previewScene, camera);
    for (const preset of MATERIAL_PRESETS) {
      const mat = makeMaterial(preset.id);
      sphere.material = mat;
      await thumbRenderer.compileAsync(previewScene, camera);
      thumbRenderer.setRenderTarget(target);
      thumbRenderer.render(previewScene, camera);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      thumbRenderer.render(previewScene, camera);
      thumbRenderer.setRenderTarget(null);
      const raw = await thumbRenderer.readRenderTargetPixelsAsync(target, 0, 0, size, size);
      const data = targetToRgba(raw, size, size, { unpremultiply: false, renderer: thumbRenderer });
      const tmp = document.createElement("canvas"); tmp.width = size; tmp.height = size;
      tmp.getContext("2d").putImageData(new ImageData(data, size, size), 0, 0);
      generatedThumbs.push([preset.id, tmp.toDataURL("image/png")]);
      disposeMaterial(mat);
    }
    for (const [id, url] of generatedThumbs) { studio.materialThumbs.set(id, url); paintMaterialThumb(id); }
    // V3：四套灯光的真实效果缩略图（同一台独立预览渲染器，chrome 球，按预设灯组实际渲染）。
    for (const l of [key, fill, rim]) l.visible = false;
    const hemiLight = previewScene.children.find((o) => o.isHemisphereLight); if (hemiLight) hemiLight.visible = false;
    const thumbMat = makeMaterial("chrome"); const ls = 112; const ltarget = new THREE.RenderTarget(ls, ls, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.SRGBColorSpace, samples: 4 });
    for (const preset of LIGHTING_PRESETS) {
      const tempLights = [];
      for (const d of preset.lights) {
        let L;
        if (d.type === "rect") { L = new THREE.RectAreaLight(d.color, d.intensity, d.width, d.height); L.position.set(...d.position); L.lookAt(...d.target); L.rotateZ(d.roll || 0); previewScene.add(L); }
        else { L = new THREE.DirectionalLight(d.color, d.intensity); L.position.set(...d.position); L.target.position.set(...d.target); previewScene.add(L, L.target); }
        tempLights.push(L);
      }
      previewScene.environmentIntensity = preset.envIntensity || 0; thumbRenderer.toneMappingExposure = preset.exposure || 1; sphere.material = thumbMat;
      await thumbRenderer.compileAsync(previewScene, camera);
      thumbRenderer.setRenderTarget(ltarget); thumbRenderer.render(previewScene, camera); await new Promise((r) => requestAnimationFrame(r)); thumbRenderer.render(previewScene, camera); thumbRenderer.setRenderTarget(null);
      const rawL = await thumbRenderer.readRenderTargetPixelsAsync(ltarget, 0, 0, ls, ls); const dataL = targetToRgba(rawL, ls, ls, { unpremultiply: false, renderer: thumbRenderer });
      const cL = document.createElement("canvas"); cL.width = ls; cL.height = ls; cL.getContext("2d").putImageData(new ImageData(dataL, ls, ls), 0, 0); studio.lightingThumbs.set(preset.id, cL.toDataURL("image/png"));
      for (const L of tempLights) { L.removeFromParent(); L.target?.removeFromParent?.(); }
    }
    ltarget.dispose(); thumbMat.dispose();
  } finally {
    sphere.material = null;
    sphere.geometry.dispose(); backdrop.geometry.dispose(); backdropMat.dispose();
    target.dispose(); thumbEnv?.dispose?.();
    if (thumbRenderer) { try { await thumbRenderer.dispose(); } catch { /* ignore */ } }
    // 预览结束后强制主屏目标重新创建一次，防止恢复渲染时引用旧目标。
    if (studio.renderer) {
      studio.renderer.setOutputRenderTarget(null); studio.renderer.setRenderTarget(null);
      if (studio.rendererSize?.w && studio.rendererSize?.h) studio.renderer.setSize(studio.rendererSize.w, studio.rendererSize.h, false);
    }
    studio.dirty = true;
  }
}

/* ------------------------------------------------------------------ 几何与对象 */

function buildSvgGeometry(svgText, params) {
  const depth = clampNumber(params.depthPercent, 2, 100, 16) / 10;
  const bevel = clampNumber(params.bevel, 0, 2, 0.4);
  const smoothness = clampNumber(params.smoothness, 0, 1, 0.35);
  const res = buildExtrudedGeometry(svgText, {
    depth, smoothness,
    bevelEnabled: bevel > 0.002,
    bevelThickness: bevel,
    bevelSize: bevel,
    vertexBudget: 600000
  });
  if (!res) throw new Error("轮廓没有形成可挤出的闭合形状");
  const g = res.geometry;
  g.translate(-res.center.x, -res.center.y, -res.center.z);
  g.scale(res.baseScale, res.baseScale, res.baseScale);
  // SVG / 字体轮廓的 Y 向下；只在共用几何入口翻转一次，与经典页 mesh.rotation.x = π 等价。
  g.rotateX(Math.PI);
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

function makeTextSvg(text, fontKey) {
  const item = studio.fonts.get(fontKey) || studio.fonts.get(studio.defaultFontKey);
  if (!item) throw new Error("文字字体尚未就绪");
  return textToSvg(text, item.font);
}

function makeEntry({ type, name, svgText, source, params, materialId = "brushed", position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1], animation = { type: "none", duration: 3, reverse: false }, visible = true, customName = false, overrides = {} }) {
  const id = `obj-${studio.nextId++}`;
  const entry = {
    id, type, name, svgText: svgText || null,
    source: source || {}, params: { ...params }, materialId, overrides: { ...overrides },
    position: [...position], rotation: [...rotation], scale: [...scale],
    visible, animation: { ...animation }, customName,
    node: new THREE.Group(), mesh: null
  };
  studio.objects.push(entry);
  return entry;
}

function attachObject(entry) {
  let geometry;
  if (entry.type === "cube") {
    geometry = new RoundedBoxGeometry(2.2, 2.2, 2.2, 6, 0.22);
  } else if (entry.type === "sphere") {
    geometry = new THREE.SphereGeometry(1.3, 96, 64);
  } else {
    if (!entry.svgText) throw new Error("缺少轮廓数据");
    geometry = buildSvgGeometry(entry.svgText, entry.params);
  }
  const material = makeMaterial(entry.materialId, entry.overrides);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.userData.entryId = entry.id;
  entry.mesh = mesh;
  entry.node.clear();
  entry.node.add(mesh);
  entry.node.position.set(...entry.position);
  entry.node.rotation.set(...entry.rotation);
  entry.node.scale.set(...entry.scale);
  entry.node.visible = entry.visible;
  entry.node.userData.entryId = entry.id;
  studio.objectsRoot.add(entry.node);
}


function disposeEntryObject(entry) {
  if (!entry) return;
  entry.node.removeFromParent();
  if (entry.mesh) {
    entry.mesh.geometry?.dispose();
    disposeMaterial(entry.mesh.material);
    entry.mesh = null;
  }
}

function rebuildGeometry(entry, nextParams, { push = true } = {}) {
  const params = { ...entry.params, ...nextParams };
  let geometry;
  try {
    if (entry.type === "cube") {
      geometry = new RoundedBoxGeometry(2.2, 2.2, 2.2, 6, clampNumber(params.bevel, 0.02, 1, 0.22));
    } else {
      if (!entry.svgText) throw new Error("缺少轮廓数据");
      geometry = buildSvgGeometry(entry.svgText, params);
    }
  } catch (error) {
    showToast(`无法更新几何：${error && error.message ? error.message : error}`, { error: true });
    return false;
  }
  if (push) pushHistory();
  const old = entry.mesh.geometry;
  entry.mesh.geometry = geometry;
  old?.dispose();
  entry.params = params;
  studio.dirty = true;
  renderPill();
  return true;
}

function rebuildText(entry, text, fontKey, { push = true } = {}) {
  let result;
  try {
    result = makeTextSvg(text, fontKey);
  } catch (error) {
    showToast(error && error.message ? error.message : String(error), { error: true });
    return false;
  }
  const svg = result.svg;
  let geometry;
  try {
    geometry = buildSvgGeometry(svg, entry.params);
  } catch (error) {
    showToast(`无法生成文字几何：${error && error.message ? error.message : error}`, { error: true });
    return false;
  }
  if (push) pushHistory();
  const old = entry.mesh.geometry;
  entry.mesh.geometry = geometry;
  old?.dispose();
  entry.svgText = svg;
  entry.source = { kind: "text", text: result.text, fontKey: fontKey || entry.source.fontKey };
  if (!entry.customName) entry.name = result.text;
  studio.dirty = true;
  renderObjectList(); renderPill();
  return true;
}

function replaceObjectMaterial(entry, materialId, overrides = entry.overrides) {
  if (!MATERIAL_BY_ID.has(materialId)) return;
  entry.materialId = materialId;
  entry.overrides = { ...overrides };
  const old = entry.mesh.material;
  entry.mesh.material = makeMaterial(materialId, entry.overrides);
  disposeMaterial(old);
  studio.dirty = true;
}

async function createInitialScene() {
  applyLighting();
  const text = makeEntry({
    type: "text", name: "FORM",
    source: { kind: "text", text: "FORM", fontKey: studio.defaultFontKey },
    svgText: makeTextSvg("FORM", studio.defaultFontKey).svg,
    params: { depthPercent: 6, bevel: 0.7, smoothness: 0.22 },
    materialId: "chrome", position: [0, 0.22, 0], rotation: [0.035, -0.21, 0], scale: [1.17, 1.17, 1.17]
  });
  attachObject(text);
  // V3 首屏：干净成品，不选中、不显示参数条 / 三轴 / 侧栏；对象入口默认折叠。
  setSelected(null, { silent: true });
  STUDIO.objectListCollapsed = true;
  els.objectList.classList.add("is-collapsed");
  els.toggleObjects.setAttribute("aria-expanded", "false"); els.toggleObjects.textContent = "+";
  applyAllAnimations(0);
}

function addTextObject() {
  const textValue = "新文字";
  let result;
  try { result = makeTextSvg(textValue, studio.defaultFontKey); }
  catch (error) { showToast(error.message || String(error), { error: true }); return; }
  pushHistory();
  const count = studio.objects.length;
  const entry = makeEntry({
    type: "text", name: textValue,
    source: { kind: "text", text: textValue, fontKey: studio.defaultFontKey }, svgText: result.svg,
    params: { depthPercent: 4, bevel: 0.55, smoothness: 0.28 },
    materialId: "plastic", position: [((count % 3) - 1) * 0.9, -1.15, 0.7], scale: [0.6, 0.6, 0.6]
  });
  try { attachObject(entry); } catch (error) { removeEntrySilently(entry); showToast(`文字添加失败：${error.message || error}`, { error: true }); return; }
  setSelected(entry.id);
  renderAll();
}

function addRingObject() {
  pushHistory();
  const count = studio.objects.filter((o) => o.id !== STUDIO.selectedId).length;
  const entry = makeEntry({
    type: "svg", name: "环形",
    source: { kind: "svg", fileName: "square-ring.svg" }, svgText: ringSvgText,
    params: { depthPercent: 18, bevel: 0.5, smoothness: 0.45 },
    materialId: "color-glass", position: [0.92, -0.02, -1.15], rotation: [0, 0, 0.12], scale: [0.9, 0.9, 0.9],
    animation: { type: "rotate", duration: 3, reverse: false }
  });
  try { attachObject(entry); } catch (error) { removeEntrySilently(entry); showToast(`环形添加失败：${error.message || error}`, { error: true }); return; }
  setSelected(entry.id);
  renderAll();
}

function addCubeObject() {
  pushHistory();
  const entry = makeEntry({
    type: "cube", name: "立方体", source: { kind: "cube" }, svgText: null,
    params: { depthPercent: 100, bevel: 0.22, smoothness: 0.5 }, materialId: "ceramic",
    position: [0, 0, 0.9], rotation: [0.12, 0.35, 0], scale: [0.8, 0.8, 0.8]
  });
  try { attachObject(entry); } catch (error) { removeEntrySilently(entry); showToast(`立方体添加失败：${error.message || error}`, { error: true }); return; }
  setSelected(entry.id);
  renderAll();
}

async function addSvgFromFile(file) {
  if (!file) return;
  if (!/\.svg$/i.test(file.name) && file.type !== "image/svg+xml") { showToast("请选择 .svg 文件。", { error: true }); return; }
  if (file.size > LIMITS.maxBytes) { showToast(`SVG 过大：${formatBytes(file.size)}，上限 1 MiB。`, { error: true }); return; }
  const text = await file.text();
  const guard = inspectSvg(text);
  if (!guard.ok) { showToast(guard.reason || "SVG 未通过安全校验。", { error: true }); return; }
  let entry;
  try {
    entry = makeEntry({
      type: "svg", name: file.name.replace(/\.svg$/i, "") || "SVG",
      source: { kind: "svg", fileName: file.name }, svgText: text,
      params: { depthPercent: 16, bevel: 0.5, smoothness: 0.4 }, materialId: "glass",
      position: [((studio.objects.length % 3) - 1) * 0.8, 0, -0.7], scale: [0.9, 0.9, 0.9]
    });
    pushHistory();
    attachObject(entry);
  } catch (error) {
    if (entry) removeEntrySilently(entry);
    showToast(`SVG 导入失败：${error && error.message ? error.message : error}`, { error: true });
    return;
  }
  setSelected(entry.id); renderAll();
}

function removeEntrySilently(entry) {
  const idx = studio.objects.indexOf(entry);
  if (idx >= 0) studio.objects.splice(idx, 1);
  disposeEntryObject(entry);
}

function duplicateSelected() {
  const src = selectedEntry();
  if (!src) return;
  let svgText = src.svgText;
  let source = { ...src.source };
  if (src.type === "text") {
    try { source = { ...src.source, text: `${src.source.text}` }; svgText = makeTextSvg(source.text, source.fontKey).svg; } catch { /* keep */ }
  }
  pushHistory();
  const entry = makeEntry({
    type: src.type, name: `${src.name} 副本`, svgText, source,
    params: { ...src.params }, materialId: src.materialId, overrides: { ...src.overrides },
    position: [src.position[0] + 0.42, src.position[1] - 0.32, src.position[2] + 0.2],
    rotation: [...src.rotation], scale: [...src.scale], visible: src.visible,
    animation: { ...src.animation }, customName: true
  });
  try { attachObject(entry); } catch (error) { removeEntrySilently(entry); showToast(`复制失败：${error.message || error}`, { error: true }); return; }
  setSelected(entry.id); renderAll();
}

function deleteSelected() {
  const entry = selectedEntry();
  if (!entry) return;
  pushHistory();
  const idx = studio.objects.indexOf(entry);
  disposeEntryObject(entry);
  studio.objects.splice(idx, 1);
  const next = studio.objects[Math.min(idx, studio.objects.length - 1)] || null;
  setSelected(next ? next.id : null);
  renderAll();
}
function clearScene() {
  if (!studio.objects.length) return;
  pushHistory();
  for (const entry of [...studio.objects]) disposeEntryObject(entry);
  studio.objects = []; setSelected(null, { silent: true }); STUDIO.time = 0; pausePlayback(); renderAll();
  showToast("场景已清空；可用撤销恢复，或自行添加文字 / SVG / 形状。");
}

function renameSelected() {
  const entry = selectedEntry();
  if (!entry) return;
  const name = window.prompt("对象名称", entry.name);
  if (name === null) return;
  const trimmed = name.trim().slice(0, 32);
  if (!trimmed || trimmed === entry.name) return;
  pushHistory();
  entry.name = trimmed; entry.customName = true;
  renderObjectList(); renderPill();
}

function toggleSelectedVisibility() {
  const entry = selectedEntry();
  if (!entry) return;
  pushHistory();
  entry.visible = !entry.visible;
  entry.node.visible = entry.visible;
  if (!entry.visible && studio.transformControls) studio.transformControls.detach();
  studio.dirty = true;
  renderAll();
}

function setSelected(id, { silent = false } = {}) {
  STUDIO.selectedId = id && byId(id) ? id : null;
  const entry = selectedEntry();
  // V3：选中只显示细轮廓；三轴只在用户明确选择移动 / 旋转 / 缩放后出现。
  if (studio.transformControls && studio._tcContext !== "light") studio.transformControls.detach();
  studio._transformArmed = false;
  studio.transformControls?.setSize(0.72);
  if (studio.selectionBox) {
    if (entry && entry.visible && STUDIO.activePanel !== "lighting") {
      studio.selectionBox.setFromObject(entry.node);
      studio.selectionBox.visible = true;
    } else {
      studio.selectionBox.visible = false;
    }
  }
  studio.dirty = true;
  if (!silent) {
    renderObjectList(); renderContextBar(); renderInspector(); renderPill(); updateTransformBar(); renderEmptyHint();
  }
}

function applyMaterialToSelection(id) {
  const entry = selectedEntry();
  if (!entry) { showToast("先在画面或对象列表选择一个对象，再选材质。", { error: true }); return; }
  if (!MATERIAL_BY_ID.has(id)) return;
  pushHistory();
  replaceObjectMaterial(entry, id, {});
  syncMaterialGrid(); renderInspector(); renderContextBar(); renderPill();
}

/* ------------------------------------------------------------------ 变换 / 动画 */

const _q1 = new THREE.Quaternion();
function syncTransformsFromObjects() {
  for (const entry of studio.objects) {
    if (!entry.node) continue;
    entry.position = entry.node.position.toArray();
    entry.rotation = [entry.node.rotation.x, entry.node.rotation.y, entry.node.rotation.z];
    entry.scale = entry.node.scale.toArray();
  }
}
function applyAllAnimations(time) {
  for (const entry of studio.objects) {
    const baseP = entry.position, baseR = entry.rotation, baseS = entry.scale;
    const anim = entry.animation || { type: "none", duration: 3, reverse: false };
    const d = Math.max(0.1, Number(anim.duration) || 3);
    const phaseTime = ((time % d) + d) % d;
    const pose = animationPose(anim.type || "none", phaseTime, d, !!anim.reverse);
    entry.node.position.set(baseP[0], baseP[1], baseP[2]);
    entry.node.rotation.set(baseR[0] + pose.rotation[0], baseR[1] + pose.rotation[1], baseR[2] + pose.rotation[2]);
    entry.node.scale.set(baseS[0] * pose.scale[0], baseS[1] * pose.scale[1], baseS[2] * pose.scale[2]);
  }
  studio.selectionBox?.update();
}
function timelineDuration() {
  const durations = studio.objects.filter((o) => o.animation && o.animation.type !== "none").map((o) => Math.max(0.5, Number(o.animation.duration) || 3));
  return durations.length ? Math.max(...durations) : 3;
}
function hasAnyAnimation() { return studio.objects.some((o) => o.animation && o.animation.type !== "none"); }
function pausePlayback() {
  if (!STUDIO.playing) return;
  STUDIO.playing = false;
  updatePlayButton();
}
function togglePlayback() {
  if (!hasAnyAnimation()) {
    if (STUDIO.selectedId) showToast("当前对象没有动作，先在「动效」中选择旋转、轻摆或呼吸。");
    return;
  }
  if (!STUDIO.playing && !STUDIO.loop && STUDIO.time >= timelineDuration() - 0.001) STUDIO.time = 0;
  STUDIO.playing = !STUDIO.playing;
  if (STUDIO.playing) {
    studio.lastTick = performance.now();
    if (STUDIO.activePanel === "animation") renderInspector();
  }
  updatePlayButton();
  renderObjectList();
}
function updatePlayButton() {
  els.play.disabled = !hasAnyAnimation();
  els.play.textContent = STUDIO.playing ? "⏸" : "▶";
  els.play.setAttribute("aria-label", STUDIO.playing ? "暂停动效" : "播放动效");
  els.play.setAttribute("aria-pressed", String(STUDIO.playing));
}
function resetSelectedTransform() {
  const entry = selectedEntry();
  if (!entry) return;
  pushHistory();
  const isForm = entry.type === "text" && entry.name === "FORM";
  entry.position = isForm ? [0, 0.22, 0] : entry.type === "text" ? [-0.05, 0.08, 0] : entry.position;
  entry.rotation = isForm ? [0.035, -0.21, 0] : [0, 0, entry.name === "环形" ? 0.12 : 0];
  entry.scale = isForm ? [1.17, 1.17, 1.17] : entry.type === "text" ? [1.08, 1.08, 1.08] : [0.9, 0.9, 0.9];
  applyAllAnimations(STUDIO.time);
  studio.dirty = true;
  renderPill();
}
function updateTransformBar() {
  const entry = selectedEntry();
  els.transformBar.hidden = !entry || STUDIO.activePanel === "lighting";
  if (studio.transformControls) studio.transformControls.setMode(studio._transformMode || "translate");
  for (const btn of uiAll("#transform-bar [data-transform]")) btn.setAttribute("aria-pressed", String(!!studio._transformArmed && btn.dataset.transform === (studio._transformMode || "translate")));
}
function setTransformMode(mode) {
  if (STUDIO.activePanel === "lighting") return;
  const entry = selectedEntry();
  if (!entry || !entry.visible) { showToast("先选择可见对象，再选择移动 / 旋转 / 缩放。"); return; }
  studio._transformMode = mode; studio._transformArmed = true; studio._tcContext = "object";
  studio.transformControls.setSize(0.72); studio.transformControls.setMode(mode); studio.transformControls.attach(entry.node); studio.transformControls.enabled = true;
  if (studio.selectionBox) { studio.selectionBox.setFromObject(entry.node); studio.selectionBox.visible = true; }
  updateTransformBar();
}

/* ------------------------------------------------------------------ 渲染循环 / 背景 / 尺寸 */

function renderScreen() {
  if (!studio.renderer || STUDIO.exporting || studio.thumbBusy) return;
  studio.selectionBox?.update();
  studio.renderer.render(studio.scene, studio.camera);
  studio.renderCount = (studio.renderCount || 0) + 1;
}

function loop() {
  const now = performance.now();
  const delta = Math.min(0.1, (now - studio.lastTick) / 1000);
  studio.lastTick = now;
  if (!studio.renderer || studio.thumbBusy || studio.sizePending) return;
  let need = studio.dirty;
  if (STUDIO.playing && !STUDIO.exporting) {
    const duration = timelineDuration();
    let next = STUDIO.time + delta;
    if (next >= duration) {
      if (STUDIO.loop) next %= duration;
      else { next = duration; STUDIO.playing = false; updatePlayButton(); }
    }
    STUDIO.time = Math.min(duration, next);
    applyAllAnimations(STUDIO.time);
    need = true;
    schedulePlaybackUi();
  }
  if (studio.controls && studio.controls.enabled && studio.controls.update()) need = true;
  updateLightEdgeHints();
  if (need && !STUDIO.exporting) {
    renderScreen();
    studio.dirty = false;
  }
}
let playbackUiScheduled = false;
function schedulePlaybackUi() {
  if (playbackUiScheduled) return;
  playbackUiScheduled = true;
  requestAnimationFrame(() => {
    playbackUiScheduled = false;
    const progress = ui("#anim-progress");
    if (progress) {
      const duration = timelineDuration();
      progress.max = String(duration);
      progress.value = String(Math.min(duration, STUDIO.time));
      const out = ui("#anim-time"); if (out) out.textContent = `${STUDIO.time.toFixed(1)} / ${duration.toFixed(1)} s`;
    }
  });
}

function syncRendererSize(w, h) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cur = studio.rendererSize || (studio.rendererSize = { w: 0, h: 0, dpr: 0 });
  if (cur.w === w && cur.h === h && cur.dpr === dpr) return false;
  cur.w = w; cur.h = h; cur.dpr = dpr;
  const apply = () => { if (!studio.renderer) return; studio.renderer.setPixelRatio(dpr); studio.renderer.setSize(w, h, false); studio.sizePending = false; studio.dirty = true; };
  const queue = studio.renderer?.backend?.device?.queue;
  if (queue && typeof queue.onSubmittedWorkDone === "function") {
    // 等待上一帧 GPU 提交结束再销毁 renderer 旧目标，避免 V3 正式 smoke 捕获到的 Destroyed texture 校验错误。
    studio.sizePending = true;
    queue.onSubmittedWorkDone().then(() => { if (studio.rendererSize.w === w && studio.rendererSize.h === h && studio.rendererSize.dpr === dpr) apply(); }).catch(apply);
    return true;
  }
  apply();
  return true;
}

function setupResize() {
  const apply = () => {
    const r = els.frame.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height));
    if (studio.renderer) syncRendererSize(w, h);
    if (studio.camera) { studio.camera.aspect = w / h; studio.camera.updateProjectionMatrix(); }
    drawBackgroundPreview();
    studio.dirty = true;
    renderPill();
  };
  studio.resizeObserver = new ResizeObserver(apply);
  studio.resizeObserver.observe(els.frame);
  window.addEventListener("resize", apply);
  apply();
}

function syncAspectFrame(animate = false) {
  const frame = els.frame;
  const aspect = STUDIO.aspect;
  frame.dataset.aspect = aspect;
  if (aspect === "view") {
    frame.style.width = ""; frame.style.height = "";
  } else {
    const [aw, ah] = aspect.split(":").map(Number);
    const padX = window.innerWidth > 820 ? 52 : 20;
    const padTop = 72, padBottom = 96;
    const availW = Math.max(200, window.innerWidth - padX * 2);
    const availH = Math.max(200, window.innerHeight - padTop - padBottom);
    let w, h;
    if (aw / ah > availW / availH) { w = availW; h = w * ah / aw; }
    else { h = availH; w = h * aw / ah; }
    frame.style.width = `${Math.round(w)}px`; frame.style.height = `${Math.round(h)}px`;
  }
  requestAnimationFrame(() => {
    const r = frame.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width)), h = Math.max(2, Math.round(r.height));
    if (studio.renderer) syncRendererSize(w, h);
    if (studio.camera) { studio.camera.aspect = w / h; studio.camera.updateProjectionMatrix(); }
    drawBackgroundPreview();
    studio.dirty = true;
    renderPill();
    if (STUDIO.activePanel === "export") updateExportInfo();
  });
}

function lightDefs() {
  if (!STUDIO.lighting.lights) STUDIO.lighting.lights = cloneLightingPreset(STUDIO.lighting.preset || "chrome-red").lights;
  return STUDIO.lighting.lights;
}
function activeLightDef() { return lightDefs().find((x) => x.id === STUDIO.selectedLightId) || null; }

function createLightInstance(def) {
  let light, helper, target = null;
  if (def.type === "rect") {
    light = new THREE.RectAreaLight(def.color || "#ffffff", def.intensity || 10, Math.max(0.02, def.width || 1), Math.max(0.02, def.height || 1));
    helper = new RectAreaLightHelper(light);
  } else {
    light = new THREE.DirectionalLight(def.color || "#ffffff", def.intensity || 2.8);
    helper = new THREE.DirectionalLightHelper(light, 0.65, def.color || "#ffffff");
    target = light.target;
  }
  studio.lightGroup.add(light); if (target) studio.lightGroup.add(target);
  studio.lightEditGroup.add(helper); helper.visible = false;
  const proxy = new THREE.Object3D(); studio.lightEditGroup.add(proxy);
  const targetProxy = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.95, depthTest: false }));
  targetProxy.visible = false; studio.lightEditGroup.add(targetProxy);
  const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0001, depthWrite: false, colorWrite: false, side: THREE.DoubleSide });
  const hit = def.type === "rect" ? new THREE.Mesh(new THREE.PlaneGeometry(1, 1), pickMat) : new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), pickMat);
  hit.userData.lightId = def.id; hit.renderOrder = -1; studio.lightEditGroup.add(hit); studio.lightPickMeshes.push(hit);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0xaab2c0, transparent: true, opacity: 0.6, depthTest: false }));
  line.visible = false; studio.lightEditGroup.add(line);
  return { light, helper, hit, proxy, targetProxy, line, target };
}

function syncThreeLights() {
  if (!studio.lightGroup) return;
  const l = STUDIO.lighting; const defs = lightDefs(); const solo = STUDIO.soloLightId;
  for (const [id, inst] of [...studio.lightInstances]) {
    if (defs.some((d) => d.id === id)) continue;
    for (const obj of [inst.light, inst.target, inst.helper, inst.proxy, inst.targetProxy, inst.hit, inst.line]) obj?.removeFromParent?.();
    // 删除灯时释放辅助器与代理的几何 / 材质，避免 20 轮加删灯后 geometries 持续增长。
    const disposeTree = (root) => root?.traverse?.((o) => { o.geometry?.dispose?.(); const mats = Array.isArray(o.material) ? o.material : [o.material]; for (const m of mats) m?.dispose?.(); });
    disposeTree(inst.helper); disposeTree(inst.hit); disposeTree(inst.targetProxy); disposeTree(inst.line);
    studio.lightPickMeshes = studio.lightPickMeshes.filter((m) => m !== inst.hit);
    studio.lightInstances.delete(id);
  }
  for (const def of defs) {
    let inst = studio.lightInstances.get(def.id); if (!inst) { inst = createLightInstance(def); studio.lightInstances.set(def.id, inst); }
    const pos = Array.isArray(def.position) ? def.position : [0, 2, 3.5]; const tar = Array.isArray(def.target) ? def.target : [0, 0, 0];
    inst.light.color.set(def.color || "#ffffff");
    inst.light.intensity = Math.max(0, Number(def.intensity) || 0);
    inst.light.position.set(pos[0], pos[1], pos[2]);
    inst.light.visible = def.enabled !== false && (!solo || solo === def.id);
    if (def.type === "rect") {
      inst.light.width = Math.max(0.02, Number(def.width) || 1); inst.light.height = Math.max(0.02, Number(def.height) || 1);
      inst.light.lookAt(tar[0], tar[1], tar[2]); inst.light.rotateZ(Number(def.roll) || 0);
    } else {
      inst.light.target.position.set(tar[0], tar[1], tar[2]); inst.light.target.updateMatrixWorld();
    }
    inst.proxy.position.set(pos[0], pos[1], pos[2]); inst.targetProxy.position.set(tar[0], tar[1], tar[2]);
    inst.hit.position.set(pos[0], pos[1], pos[2]);
    if (def.type === "rect") { inst.hit.scale.set(inst.light.width, inst.light.height, 1); inst.hit.quaternion.copy(inst.light.quaternion); }
    const linePos = inst.line.geometry.attributes.position; linePos.setXYZ(0, pos[0], pos[1], pos[2]); linePos.setXYZ(1, tar[0], tar[1], tar[2]); linePos.needsUpdate = true;
    if (inst.helper.update) inst.helper.update();
  }
  studio.hemiLight.visible = !solo && l.ambientEnabled !== false;
  studio.hemiLight.intensity = studio.hemiLight.visible ? Math.max(0, Number(l.hemiIntensity) || 0) : 0;
  studio.scene.environmentIntensity = solo ? 0 : Math.max(0, Number(l.envIntensity) || 0);
  studio.renderer.toneMappingExposure = clampNumber(l.exposure, 0.3, 2.5, 1);
  studio.dirty = true;
  drawBackgroundPreview();
}

function applyLighting() { syncThreeLights(); }
function updateLightEdgeHints() {
  const host = ui("#light-edge-hints"); if (!host) return;
  const on = STUDIO.activePanel === "lighting" && !STUDIO.exporting;
  if (!on) { if (!host.hidden) { host.hidden = true; host.innerHTML = ""; studio.edgeHintEls = new Map(); } return; }
  const W = els.canvas.clientWidth, H = els.canvas.clientHeight; if (!W || !H) return;
  host.hidden = false; const defs = lightDefs(); if (!studio.edgeHintEls) studio.edgeHintEls = new Map(); const alive = new Set(defs.map((d) => d.id));
  for (const [id, el] of [...studio.edgeHintEls]) if (!alive.has(id)) { el.remove(); studio.edgeHintEls.delete(id); }
  const margin = 30;
  for (const d of defs) {
    const v = new THREE.Vector3(...d.position).project(studio.camera);
    const inside = Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
    let el = studio.edgeHintEls.get(d.id);
    if (inside) { if (el) el.style.display = "none"; continue; }
    if (!el) { el = document.createElement("div"); el.className = "light-edge-hint"; const arrow = document.createElement("i"); arrow.textContent = "→"; const name = document.createElement("span"); el.append(arrow, name); host.appendChild(el); studio.edgeHintEls.set(d.id, el); }
    el.style.display = "flex"; el.dataset.lightId = d.id; el.querySelector("span").textContent = d.name;
    const px = (v.x * 0.5 + 0.5) * W, py = (-v.y * 0.5 + 0.5) * H, ang = Math.atan2(py - H / 2, px - W / 2);
    el.style.left = `${Math.max(margin, Math.min(W - margin, W / 2 + Math.cos(ang) * (W / 2 - margin)))}px`;
    el.style.top = `${Math.max(margin, Math.min(H - margin, H / 2 + Math.sin(ang) * (H / 2 - margin)))}px`;
    el.style.transform = "translate(-50%, -50%)"; el.querySelector("i").style.transform = `rotate(${ang}rad)`;
  }
}
function updateLightEditor() {
  const on = STUDIO.activePanel === "lighting";
  if (studio.lightEditGroup) studio.lightEditGroup.visible = on;
  if (studio.selectionBox) {
    if (on) studio.selectionBox.visible = false;
    else { const sel = selectedEntry(); if (sel && sel.visible) { studio.selectionBox.setFromObject(sel.node); studio.selectionBox.visible = true; } else studio.selectionBox.visible = false; }
  }
  for (const [id, inst] of studio.lightInstances) {
    const def = lightDefs().find((d) => d.id === id); if (!def) continue;
    const selected = on && id === STUDIO.selectedLightId;
    inst.helper.visible = selected; inst.targetProxy.visible = selected; inst.line.visible = selected;
    inst.hit.visible = on;
  }
  if (!on) { STUDIO.soloLightId = null; syncThreeLights(); if (studio.transformControls) studio.transformControls.detach(); studio.controls.enabled = true; }
  else attachLightGizmo();
  studio.dirty = true;
}
function selectLight(id, { attach = true } = {}) {
  const def = lightDefs().find((d) => d.id === id); if (!def) return;
  STUDIO.selectedLightId = id; STUDIO.lightEditPart = "position";
  if (attach && STUDIO.activePanel === "lighting") attachLightGizmo();
  updateLightEditor(); renderInspector();
}
function attachLightGizmo() {
  if (STUDIO.activePanel !== "lighting") return;
  const inst = studio.lightInstances.get(STUDIO.selectedLightId); if (!inst) { studio.transformControls?.detach(); return; }
  studio._tcContext = "light"; studio._tcPart = STUDIO.lightEditPart || "position";
  studio.transformControls.setMode("translate"); studio.transformControls.setSize(0.62);
  studio.transformControls.attach(studio._tcPart === "target" ? inst.targetProxy : inst.proxy);
}
function syncLightFromProxy(part) {
  const def = activeLightDef(), inst = studio.lightInstances.get(def?.id); if (!def || !inst) return;
  const p = (part === "target" ? inst.targetProxy : inst.proxy).position;
  if (part === "target") def.target = [p.x, p.y, p.z];
  else def.position = [p.x, p.y, p.z];
  syncThreeLights();
}
function fitView() {
  const aspect = els.canvas.width / Math.max(1, els.canvas.height);
  studio.camera.position.set(0.35, 0.86, 7.35);
  studio.controls.target.set(0, 0.08, 0);
  studio.camera.lookAt(0, 0.08, 0); studio.controls.update(); studio.camera.updateProjectionMatrix();
  studio.dirty = true; showToast("已适配视图（不改动构图与作品角度）");
}

function scheduleBgPreview() {
  if (scheduleBgPreview.queued) return;
  scheduleBgPreview.queued = true;
  requestAnimationFrame(() => { scheduleBgPreview.queued = false; drawBackgroundPreview(); });
}

function drawBackgroundTo(ctx, w, h) {
  const bg = STUDIO.bg;
  if (bg.mode === "pure") {
    ctx.fillStyle = bg.color || "#f3f0ea"; ctx.fillRect(0, 0, w, h); return;
  }
  if (bg.mode === "image" && studio.bgImage) {
    const img = studio.bgImage;
    const zoom = clampNumber(bg.zoom, 1, 3, 1);
    const scale = Math.max(w / img.width, h / img.height) * zoom;
    const dw = img.width * scale, dh = img.height * scale;
    const roomX = Math.max(0, dw - w), roomY = Math.max(0, dh - h);
    const x = (w - dw) / 2 + (clampNumber(bg.panX, -100, 100, 0) / 100) * (roomX / 2);
    const y = (h - dh) / 2 + (clampNumber(bg.panY, -100, 100, 0) / 100) * (roomY / 2);
    ctx.fillStyle = "#171512"; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, x, y, dw, dh); return;
  }
  // V3 舞台：冷白上场 → 约 60% 画高处的朱红窄带 → 近黑下场；曝光只影响棚拍 / 舞台，不影响纯色和图片。
  ctx.save();
  ctx.filter = `brightness(${clampNumber(STUDIO.lighting.exposure, 0.3, 2.5, 1)})`;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#f3f8fc"); g.addColorStop(0.34, "#dce6ec"); g.addColorStop(0.50, "#aeb8bf");
  g.addColorStop(0.575, "#b45b4b"); g.addColorStop(0.598, "#ef5a3c"); g.addColorStop(0.614, "#bf3c29");
  g.addColorStop(0.642, "#341611"); g.addColorStop(0.675, "#141517"); g.addColorStop(1, "#090a0c");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * 0.30, h * 0.15, 0, w * 0.30, h * 0.15, Math.max(w, h) * 0.62);
  glow.addColorStop(0, "rgba(255,255,255,0.46)"); glow.addColorStop(0.5, "rgba(240,248,255,0.12)"); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawBackgroundPreview() {
  const c = els.bgLayer;
  const r = els.frame.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  drawBackgroundTo(ctx, w, h);
}

/* ------------------------------------------------------------------ 帧读取 / 导出 */

function targetToRgba(raw, width, height, { unpremultiply = true, renderer = null } = {}) {
  const pixels = raw instanceof Uint8Array ? raw : new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength);
  const rr = renderer || studio.renderer;
  const webgl = !!(rr.backend && rr.backend.isWebGLBackend);
  const aligned = Math.ceil((width * 4) / 256) * 256;
  const paddedMin = (height - 1) * aligned + width * 4;
  const rowPitch = !webgl && aligned !== width * 4 && pixels.length >= paddedMin && pixels.length < aligned * height + 256 ? aligned : width * 4;
  if ((height - 1) * rowPitch + width * 4 > pixels.length) throw new Error("读回缓冲不足");
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcRow = (webgl ? height - 1 - y : y) * rowPitch;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 4, d = (y * width + x) * 4;
      let r = pixels[s], g = pixels[s + 1], b = pixels[s + 2], a = pixels[s + 3];
      if (unpremultiply && a > 0 && a < 255) {
        const k = 255 / a; r = Math.min(255, Math.round(r * k)); g = Math.min(255, Math.round(g * k)); b = Math.min(255, Math.round(b * k));
      }
      data[d] = r; data[d + 1] = g; data[d + 2] = b; data[d + 3] = a;
    }
  }
  return data;
}

async function renderFramePixels(width, height, time, { unpremultiply = true } = {}) {
  const renderer = studio.renderer, camera = studio.camera;
  const prevTime = STUDIO.time;
  const prevTarget = renderer.getRenderTarget();
  const prevOutput = renderer.getOutputRenderTarget();
  const prevAspect = camera.aspect;
  const wasTcVisible = studio.transformHelper.visible;
  const wasBoxVisible = studio.selectionBox.visible;
  const wasLightEditVisible = studio.lightEditGroup?.visible;
  const prevSolo = STUDIO.soloLightId;
  studio.transformHelper.visible = false; studio.selectionBox.visible = false;
  if (studio.lightEditGroup) studio.lightEditGroup.visible = false;
  if (prevSolo) { STUDIO.soloLightId = null; syncThreeLights(); }
  const target = new THREE.RenderTarget(width, height, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.SRGBColorSpace, samples: 4 });
  try {
    applyAllAnimations(time);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    renderer.setClearColor(0x000000, 0);
    // 官方输出目标：让离屏导出与屏幕预览共用同一套色调映射、曝光和 sRGB 输出。
    renderer.setOutputRenderTarget(target);
    renderer.setRenderTarget(null);
    renderer.render(studio.scene, camera);
    renderer.setOutputRenderTarget(prevOutput);
    renderer.setRenderTarget(prevTarget);
    const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    return targetToRgba(raw, width, height, { unpremultiply });
  } finally {
    target.dispose();
    renderer.setOutputRenderTarget(prevOutput);
    renderer.setRenderTarget(prevTarget);
    applyAllAnimations(prevTime);
    camera.aspect = prevAspect; camera.updateProjectionMatrix();
    studio.transformHelper.visible = wasTcVisible; studio.selectionBox.visible = wasBoxVisible;
    if (prevSolo && STUDIO.soloLightId === null) { STUDIO.soloLightId = prevSolo; syncThreeLights(); }
    if (studio.lightEditGroup) studio.lightEditGroup.visible = !!wasLightEditVisible;
    studio.dirty = true;
    renderScreen();
  }
}

async function renderFrameToCanvas(frameCanvas, width, height, time, { transparent = false } = {}) {
  const data = await renderFramePixels(width, height, time, { unpremultiply: true });
  const ctx = frameCanvas.getContext("2d");
  ctx.clearRect(0, 0, width, height);
  if (!transparent) drawBackgroundTo(ctx, width, height);
  const temp = document.createElement("canvas"); temp.width = width; temp.height = height;
  temp.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
  ctx.drawImage(temp, 0, 0);
}

async function captureFrameCanvas(width, height, time, { transparent = false } = {}) {
  const c = document.createElement("canvas"); c.width = width; c.height = height;
  await renderFrameToCanvas(c, width, height, time, { transparent });
  return c;
}

function exportDims(format = STUDIO.format) {
  const [vw, vh] = getCanvasSize();
  if (format === "video") return exportDimensions({ aspect: STUDIO.aspect, scale: STUDIO.exportScale, quality: STUDIO.quality, viewWidth: vw, viewHeight: vh });
  return exportDimensions({ aspect: STUDIO.aspect, scale: STUDIO.exportScale, quality: STUDIO.quality, viewWidth: vw, viewHeight: vh });
}

function checkExportSize(dims) {
  if (dims.width > 8192 || dims.height > 8192) throw new Error(`目标尺寸 ${dims.width}×${dims.height} 超过当前实现上限 8192px，请降低分辨率或切换比例。`);
  if (dims.width * dims.height > 36_000_000) throw new Error(`目标像素数 ${dims.width * dims.height} 过大，请降低分辨率。`);
}

let exportSeq = 0;
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(++exportSeq).padStart(3, "0")}`;
}

function setExportStatus(message, { error = false } = {}) {
  STUDIO.exportStatus = message;
  const el = ui("#export-status");
  if (el) { el.textContent = message; el.classList.toggle("note-warn", error); }
  if (error) showToast(message, { error: true });
}
function setExportProgress(progress) {
  STUDIO.exportProgress = Math.max(0, Math.min(1, progress));
  const bar = ui("#export-progress-bar"); if (bar) bar.style.width = `${Math.round(STUDIO.exportProgress * 100)}%`;
  const label = ui("#export-progress-label"); if (label) label.textContent = `${Math.round(STUDIO.exportProgress * 100)}%`;
}
function setExporting(value) {
  STUDIO.exporting = value; studio.exporting = value;
  const btn = ui("#run-export"); if (btn) btn.disabled = value;
  const cancel = ui("#cancel-export"); if (cancel) cancel.hidden = !value;
  if (value) { STUDIO.cancelExport = false; }
  renderObjectList(); renderContextBar(); renderInspector();
}

async function exportPng() {
  const dims = exportDims("png"); checkExportSize(dims);
  setExporting(true); setExportProgress(0.1); setExportStatus("正在按目标像素重新渲染当前帧…");
  try {
    if (STUDIO.transparent) setExportStatus("正在渲染透明画面（玻璃的折射环境会被烘焙进模型，贴到新背景不会重算）。");
    const c = await captureFrameCanvas(dims.width, dims.height, STUDIO.time, { transparent: STUDIO.transparent });
    if (STUDIO.cancelExport) { setExportProgress(0); setExportStatus("PNG 导出已取消"); return; }
    setExportProgress(0.8);
    const blob = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG 编码失败");
    const name = `imagelab-3d-${stamp()}.png`;
    downloadBlob(blob, name);
    setExportProgress(1); setExportStatus(`PNG 已导出：${dims.width}×${dims.height}，${formatBytes(blob.size)}，${STUDIO.transparent ? "透明背景" : "带背景"}。`);
  } finally { setExporting(false); }
}

function buildExportScene() {
  const group = new THREE.Group(); group.name = "ImageLAB_Studio3D";
  const animations = [];
  const timeSamples = [0, 0.25, 0.5, 0.75, 1];
  studio.objects.forEach((entry, index) => {
    if (!entry.visible) return;
    const safe = `${fileSafe(entry.name)}_${index}`;
    const node = new THREE.Group(); node.name = safe;
    node.position.set(...entry.position); node.rotation.set(...entry.rotation); node.scale.set(...entry.scale);
    const mesh = new THREE.Mesh(entry.mesh.geometry, entry.mesh.material);
    mesh.name = `${safe}_mesh`;
    node.add(mesh); group.add(node);
    const anim = entry.animation || { type: "none" };
    if (anim.type && anim.type !== "none") {
      const d = Math.max(0.5, Number(anim.duration) || 3);
      const times = timeSamples.map((f) => f * d);
      const values = [];
      for (const t of times) {
        const pose = animationPose(anim.type, t, d, !!anim.reverse);
        _q1.setFromEuler(new THREE.Euler(entry.rotation[0] + pose.rotation[0], entry.rotation[1] + pose.rotation[1], entry.rotation[2] + pose.rotation[2]));
        values.push(_q1.x, _q1.y, _q1.z, _q1.w);
      }
      animations.push(new THREE.QuaternionKeyframeTrack(`${safe}.quaternion`, times, values));
      if (anim.type === "breathe") {
        const scales = [];
        for (const t of times) {
          const pose = animationPose(anim.type, t, d, !!anim.reverse);
          scales.push(entry.scale[0] * pose.scale[0], entry.scale[1] * pose.scale[1], entry.scale[2] * pose.scale[2]);
        }
        animations.push(new THREE.VectorKeyframeTrack(`${safe}.scale`, times, scales));
      }
    }
  });
  return { group, animations, duration: timelineDuration() };
}

async function exportGlb() {
  setExporting(true); setExportProgress(0.1); setExportStatus("正在整理可见对象、PBR 材质与动画…");
  try {
    const { group, animations, duration } = buildExportScene();
    if (!group.children.length) throw new Error("场景没有可见对象，无法导出 GLB。");
    const clips = animations.length ? [new THREE.AnimationClip("StudioAction", duration, animations)] : [];
    const exporter = new GLTFExporter();
    setExportProgress(0.35);
    const result = await exporter.parseAsync(group, { binary: true, onlyVisible: true, animations: clips });
    const buffer = result instanceof ArrayBuffer ? result : new Uint8Array(result).buffer;
    setExportProgress(0.7); setExportStatus("GLB 已生成，正在用 GLTFLoader 回读校验…");
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(buffer.slice(0), "");
    let meshes = 0; gltf.scene.traverse((o) => { if (o.isMesh) meshes++; });
    if (meshes !== group.children.length) throw new Error(`GLB 回读网格数不符（期望 ${group.children.length}，实际 ${meshes}）`);
    if (STUDIO.cancelExport) { setExportProgress(0); setExportStatus("GLB 导出已取消"); return; }
    const blob = new Blob([buffer], { type: "model/gltf-binary" });
    downloadBlob(blob, `imagelab-3d-${stamp()}.glb`);
    setExportProgress(1);
    setExportStatus(`GLB 已导出并回读：${meshes} 个网格、${gltf.animations.length} 段动画，${formatBytes(blob.size)}。玻璃折射 / 色散与编辑辅助物不在 GLB 内。`);
  } finally { setExporting(false); }
}

async function detectVideoSupport(dims) {
  try {
    const mb = await import("mediabunny");
    const base = { width: dims.width, height: dims.height, frameRate: 30 };
    studio.videoCodecSupport.avc = await mb.getFirstEncodableVideoCodec(["avc"], base);
    studio.videoCodecSupport.vp = await mb.getFirstEncodableVideoCodec(["vp9", "vp8"], base);
  } catch (error) {
    studio.videoCodecSupport = { avc: null, vp: null, error: String(error && error.message ? error.message : error) };
  }
  return studio.videoCodecSupport;
}

async function exportVideo(format) {
  const total = videoFrameCount(timelineDuration(), 30);
  const dims = exportDims("video"); checkExportSize(dims);
  setExporting(true); setExportProgress(0.02); setExportStatus("正在探测浏览器视频编码能力（WebCodecs / Mediabunny）…");
  let output = null;
  try {
    const mb = await import("mediabunny");
    const support = await detectVideoSupport(dims);
    const wanted = format === "mp4" ? ["avc"] : ["vp9", "vp8"];
    const codec = format === "mp4" ? support.avc : support.vp;
    if (!codec) {
      throw new Error(format === "mp4"
        ? `当前浏览器无法编码 H.264 / MP4（${dims.width}×${dims.height}）。请改用 WebM（VP9/VP8）或降低分辨率。`
        : `当前浏览器无法编码 VP9/VP8 / WebM（${dims.width}×${dims.height}）。请改用 MP4 或降低分辨率。`);
    }
    const container = format === "mp4" ? new mb.Mp4OutputFormat() : new mb.WebMOutputFormat();
    output = new mb.Output({ format: container, target: new mb.BufferTarget() });
    const frameCanvas = document.createElement("canvas"); frameCanvas.width = dims.width; frameCanvas.height = dims.height;
    const source = new mb.CanvasSource(frameCanvas, { codec, bitrate: new mb.Quality("high") });
    output.addVideoTrack(source);
    await output.start();
    const fps = 30, clipDuration = timelineDuration(), frameCount = videoFrameCount(clipDuration, fps);
    for (let i = 0; i < frameCount; i++) {
      if (STUDIO.cancelExport) { await output.cancel(); output = null; throw new Error("视频导出已取消"); }
      const t = i / fps;
      await renderFrameToCanvas(frameCanvas, dims.width, dims.height, t, { transparent: false });
      await source.add(t, 1 / fps);
      setExportProgress((i + 1) / (frameCount * 0.94));
      setExportStatus(`正在逐帧编码 ${codec.toUpperCase()} · ${i + 1} / ${frameCount} 帧 · ${dims.width}×${dims.height} · ${fps} fps`);
    }
    setExportStatus("正在封装视频文件…"); setExportProgress(0.97);
    await output.finalize();
    const buffer = output.target.buffer; output = null;
    const mime = format === "mp4" ? "video/mp4" : "video/webm";
    const blob = new Blob([buffer], { type: mime });
    downloadBlob(blob, `imagelab-3d-${stamp()}.${format}`);
    setExportProgress(1);
    setExportStatus(`${format.toUpperCase()} 已导出：${frameCount} 帧 · ${clipDuration}s · ${fps}fps · ${dims.width}×${dims.height} · ${formatBytes(blob.size)}。仅带背景视频。`);
  } catch (error) {
    if (output) { try { await output.cancel(); } catch { /* ignore */ } }
    setExportProgress(0);
    setExportStatus(error && error.message ? error.message : String(error), { error: true });
  } finally { setExporting(false); }
}

async function runExport() {
  if (STUDIO.exporting) return;
  if (studio.thumbsPromise) { try { await studio.thumbsPromise; } catch { /* 预览失败不阻塞导出 */ } }
  if (STUDIO.format === "png") return exportPng();
  if (STUDIO.format === "glb") return exportGlb();
  if (STUDIO.format === "mp4" || STUDIO.format === "webm") return exportVideo(STUDIO.format);
}

/* ------------------------------------------------------------------ 状态快照 / 撤销 */

function takeSnapshot() {
  return {
    objects: studio.objects.map((e) => ({
      id: e.id, type: e.type, name: e.name, svgText: e.svgText, source: { ...e.source }, params: { ...e.params },
      materialId: e.materialId, overrides: { ...e.overrides }, position: [...e.position], rotation: [...e.rotation], scale: [...e.scale],
      visible: e.visible, animation: { ...e.animation }, customName: e.customName
    })),
    selectedId: STUDIO.selectedId,
    bg: { ...STUDIO.bg }, bgImageName: STUDIO.bg.imageName,
    lighting: JSON.parse(JSON.stringify(STUDIO.lighting)), aspect: STUDIO.aspect,
    selectedLightId: STUDIO.selectedLightId, lightEditPart: STUDIO.lightEditPart,
    time: STUDIO.time, playing: STUDIO.playing, loop: STUDIO.loop
  };
}
function pushHistorySnapshot(snapshot) {
  studio.undoStack.push(snapshot);
  if (studio.undoStack.length > 30) studio.undoStack.shift();
  studio.redoStack = [];
  updateHistoryButtons();
}
function pushHistory() {
  syncTransformsFromObjects();
  pushHistorySnapshot(takeSnapshot());
}
function updateHistoryButtons() {
  els.undo.disabled = studio.undoStack.length === 0;
  els.redo.disabled = studio.redoStack.length === 0;
}
async function restoreSnapshot(snap) {
  pausePlayback();
  if (studio.transformControls) studio.transformControls.detach();
  for (const entry of [...studio.objects]) disposeEntryObject(entry);
  studio.objects = [];
  studio.nextId = 1;
  Object.assign(STUDIO, {
    selectedId: snap.selectedId, aspect: snap.aspect, time: snap.time, playing: false, loop: snap.loop !== false
  });
  STUDIO.bg = { ...snap.bg };
  STUDIO.lighting = snap.lighting ? JSON.parse(JSON.stringify(snap.lighting)) : cloneLightingPreset("chrome-red");
  STUDIO.selectedLightId = snap.selectedLightId || STUDIO.lighting.lights?.[0]?.id || null;
  STUDIO.lightEditPart = snap.lightEditPart || "position"; STUDIO.soloLightId = null;
  if (STUDIO.bg.mode === "image" && STUDIO.bg.imageUrl) await loadBgImage(STUDIO.bg.imageUrl);
  else studio.bgImage = null;
  for (const saved of snap.objects) {
    const entry = {
      id: saved.id, type: saved.type, name: saved.name, svgText: saved.svgText, source: { ...saved.source },
      params: { ...saved.params }, materialId: saved.materialId, overrides: { ...saved.overrides },
      position: [...saved.position], rotation: [...saved.rotation], scale: [...saved.scale], visible: saved.visible,
      animation: { ...saved.animation }, customName: saved.customName, node: new THREE.Group(), mesh: null
    };
    const num = Number(String(saved.id).replace("obj-", ""));
    if (Number.isFinite(num)) studio.nextId = Math.max(studio.nextId, num + 1);
    studio.objects.push(entry);
    try { attachObject(entry); } catch (error) { console.warn("恢复对象失败", error); }
  }
  applyLighting();
  updateLightEditor();
  applyAllAnimations(STUDIO.time);
  syncAspectFrame();
  const sel = selectedEntry();
  if (sel && sel.visible && STUDIO.activePanel !== "lighting") { if (studio.selectionBox) { studio.selectionBox.setFromObject(sel.node); studio.selectionBox.visible = true; } }
  else if (studio.selectionBox) studio.selectionBox.visible = false;
  studio.dirty = true;
  renderAll();
  updatePlayButton();
}
async function undo() {
  if (!studio.undoStack.length || STUDIO.exporting) return;
  const current = takeSnapshot();
  const snap = studio.undoStack.pop();
  studio.redoStack.push(current);
  await restoreSnapshot(snap);
  updateHistoryButtons();
  showToast("已撤销");
}
async function redo() {
  if (!studio.redoStack.length || STUDIO.exporting) return;
  const current = takeSnapshot();
  const snap = studio.redoStack.pop();
  studio.undoStack.push(current);
  await restoreSnapshot(snap);
  updateHistoryButtons();
  showToast("已重做");
}

/* ------------------------------------------------------------------ 背景图片 */

async function loadBgImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { studio.bgImage = img; resolve(img); };
    img.onerror = () => reject(new Error("背景图片无法解码"));
    img.src = url;
  });
}

async function uploadBgFile(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { showToast("背景仅支持 PNG / JPEG / WebP。", { error: true }); return; }
  if (file.size > 10 * 1024 * 1024) { showToast("背景图片超过 10 MiB 上限。", { error: true }); return; }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadBgImage(url);
    if (img.naturalWidth > 4096 || img.naturalHeight > 4096) throw new Error("单边超过 4096px");
    pushHistory();
    // 旧 objectURL 保留给撤销栈引用；会话结束随页面回收。
    STUDIO.bg = { ...STUDIO.bg, mode: "image", imageName: file.name, imageUrl: url, zoom: 1, panX: 0, panY: 0 };
    studio.bgImage = img;
    drawBackgroundPreview(); renderContextBar(); renderInspector();
  } catch (error) {
    URL.revokeObjectURL(url); studio.bgImage = null;
    showToast(`背景图片不可用：${error && error.message ? error.message : error}`, { error: true });
  }
}

/* ------------------------------------------------------------------ UI 渲染 */

function renderEmptyHint() {
  els.emptyHint.hidden = studio.objects.length > 0;
}

function renderObjectList() {
  els.objectRows.innerHTML = studio.objects.map((entry) => {
    const selected = entry.id === STUDIO.selectedId;
    const letter = entry.type === "text" ? "T" : entry.type === "svg" ? "◇" : "□";
    const typeLabel = entry.type === "text" ? "文字" : entry.type === "svg" ? "SVG" : "立方体";
    return `<div class="object-row" role="option" tabindex="0" data-id="${entry.id}" aria-selected="${selected}" aria-label="${esc(typeLabel + " " + entry.name)}">
      <span class="obj-type" aria-hidden="true">${letter}</span>
      <span class="obj-name">${esc(entry.name)}</span>
      <button class="row-eye" type="button" data-eye="${entry.id}" aria-label="${entry.visible ? "隐藏" : "显示"} ${esc(entry.name)}" title="${entry.visible ? "隐藏" : "显示"}">${entry.visible ? "●" : "○"}</button>
    </div>`;
  }).join("");
  els.objectCount.textContent = String(studio.objects.length);
  els.duplicate.disabled = els.rename.disabled = els.hideObject.disabled = els.deleteObject.disabled = !selectedEntry();
  els.hideObject.textContent = selectedEntry() && !selectedEntry().visible ? "显示" : "隐藏";
  renderEmptyHint();
}

function syncMaterialGrid() {
  const entry = selectedEntry();
  for (const card of uiAll("#material-grid .mat-card")) {
    card.setAttribute("aria-selected", String(!!entry && card.dataset.material === entry.materialId));
    card.disabled = !entry;
  }
}

function renderMaterialGridIfNeeded() {
  if (!els.materialGrid.children.length) buildMaterialThumbPlaceholders();
  syncMaterialGrid();
}

function renderPill() {
  const entry = selectedEntry();
  if (!entry) { els.pill.hidden = true; return; }
  els.pill.hidden = false;
  els.pill.textContent = `已选：${entry.name} · ${entry.type === "text" ? "文字" : entry.type === "svg" ? "SVG" : "立方体"}`;
}

function fieldRange({ id, label, min, max, step, value, format = (v) => v, attrs = "" }) {
  return `<label class="field" for="${id}"><span class="field-head">${label}<output data-out="${id}">${format(value)}</output></span>
    <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attrs}></label>`;
}

function renderContextBar() {
  const entry = selectedEntry();
  if (!entry) {
    const bgLabel = STUDIO.bg.mode === "studio" ? "舞台" : STUDIO.bg.mode === "pure" ? "纯色" : "图片";
    els.contextBar.innerHTML = `<button type="button" id="ctx-bg-open" title="打开背景设置">◐ 背景 · ${bgLabel}</button><button type="button" id="fit-view" title="只适配查看倍率，不改构图与作品角度">适配</button>`;
    ui("#ctx-bg-open")?.addEventListener("click", () => openPanel("background"));
    ui("#fit-view")?.addEventListener("click", fitView);
    return;
  }
  const p = entry.params;
  let fields = "";
  if (entry.type === "text") {
    const fontOptions = [...studio.fonts.entries()].map(([key, item]) => `<option value="${esc(key)}" ${entry.source.fontKey === key ? "selected" : ""}>${esc(item.label)}</option>`).join("");
    fields = `<input id="ctx-text" type="text" maxlength="${TEXT_LIMITS.maxChars}" value="${esc(entry.source.text || "")}" aria-label="文字内容" title="直接编辑文字，回车确认">
      <select id="ctx-font" aria-label="文字字体" title="${esc(studio.fonts.get(entry.source.fontKey)?.label || "字体")}">${fontOptions}</select>
      <label class="ctx-field" title="厚度百分比">厚 <input id="ctx-depth" type="range" min="2" max="40" step="1" value="${p.depthPercent}"><input id="ctx-depth-num" class="num" type="number" min="2" max="40" step="1" value="${p.depthPercent}">%</label>
      <details class="ctx-more"><summary>更多</summary><div class="ctx-more-body">
        <label class="ctx-field">圆角 <input id="ctx-bevel" type="range" min="0" max="2" step="0.05" value="${p.bevel}"><output id="ctx-bevel-out">${Number(p.bevel).toFixed(2)}</output></label>
        <label class="ctx-field">平滑 <input id="ctx-smooth" type="range" min="0" max="1" step="0.02" value="${p.smoothness}"><output id="ctx-smooth-out">${Number(p.smoothness).toFixed(2)}</output></label>
        <label class="ctx-field">字体<input id="ctx-font-file" type="file" accept=".ttf,.otf,font/ttf,font/otf" hidden><button type="button" id="ctx-font-btn">上传字体…</button></label>
      </div></details>`;
  } else if (entry.type === "svg") {
    fields = `<span class="ctx-name" title="${esc(entry.name)}">${esc(entry.name)}</span>
      <input id="ctx-replace-svg" type="file" accept=".svg,image/svg+xml" hidden><button type="button" id="ctx-replace-btn">替换源图</button>
      <label class="ctx-field">厚 <input id="ctx-depth" type="range" min="2" max="80" step="1" value="${p.depthPercent}"><input id="ctx-depth-num" class="num" type="number" min="2" max="80" step="1" value="${p.depthPercent}">%</label>
      <details class="ctx-more"><summary>更多</summary><div class="ctx-more-body">
        <label class="ctx-field">圆角 <input id="ctx-bevel" type="range" min="0" max="2" step="0.05" value="${p.bevel}"><output id="ctx-bevel-out">${Number(p.bevel).toFixed(2)}</output></label>
        <label class="ctx-field">平滑 <input id="ctx-smooth" type="range" min="0" max="1" step="0.02" value="${p.smoothness}"><output id="ctx-smooth-out">${Number(p.smoothness).toFixed(2)}</output></label>
      </div></details>`;
  } else {
    fields = `<span class="ctx-name">${esc(entry.name)}</span>
      <label class="ctx-field">圆角 <input id="ctx-bevel" type="range" min="0.02" max="1" step="0.02" value="${p.bevel}"><output id="ctx-bevel-out">${Number(p.bevel).toFixed(2)}</output></label>`;
  }
  els.contextBar.innerHTML = `<span class="ctx-title">${entry.type === "text" ? "T" : entry.type === "svg" ? "◇" : "□"}</span>${fields}`;
  bindContextEvents();
}

function bindContextEvents() {
  for (const btn of uiAll("#context-bar [data-bg-mode]")) btn.addEventListener("click", () => { pushHistory(); STUDIO.bg.mode = btn.dataset.bgMode; drawBackgroundPreview(); renderContextBar(); renderInspector(); });
  for (const btn of uiAll("#context-bar [data-aspect]")) btn.addEventListener("click", () => { setAspect(btn.dataset.aspect); });
  const entry = selectedEntry();
  if (!entry) return;
  const depth = ui("#ctx-depth"), depthNum = ui("#ctx-depth-num"), bevel = ui("#ctx-bevel"), smooth = ui("#ctx-smooth");
  let geomActive = false;
  const onGeometryInput = (key, value, out) => {
    const val = Number(value);
    if (!Number.isFinite(val)) return;
    const ok = rebuildGeometry(entry, { [key]: val }, { push: !geomActive });
    if (ok) geomActive = true;
    if (out) out.textContent = key === "depthPercent" ? `${Math.round(val)}%` : key === "smoothness" ? val.toFixed(2) : val.toFixed(2);
    if (key === "depthPercent" && depthNum) depthNum.value = String(Math.round(val));
    if (out) { /* keep node */ }
  };
  const resetGeomDrag = () => { geomActive = false; };
  if (depth) depth.addEventListener("input", () => { if (depthNum) depthNum.value = depth.value; onGeometryInput("depthPercent", depth.value, ui("#ctx-depth-out")); if (!ui("#ctx-depth-out")) showGeometryLabel(depth, `${depth.value}%`); });
  if (depthNum) depthNum.addEventListener("change", () => { const v = clampNumber(depthNum.value, Number(depthNum.min), Number(depthNum.max), Number(depth.min)); depthNum.value = String(v); depth.value = String(v); geomActive = false; onGeometryInput("depthPercent", v, null); });
  if (bevel) bevel.addEventListener("input", () => { if (ui("#ctx-bevel-out")) ui("#ctx-bevel-out").textContent = Number(bevel.value).toFixed(2); onGeometryInput("bevel", bevel.value, null); });
  if (smooth) smooth.addEventListener("input", () => { if (ui("#ctx-smooth-out")) ui("#ctx-smooth-out").textContent = Number(smooth.value).toFixed(2); onGeometryInput("smoothness", smooth.value, null); });
  for (const el of [depth, depthNum, bevel, smooth]) el?.addEventListener("change", resetGeomDrag);

  const textInput = ui("#ctx-text");
  if (textInput) {
    textInput.addEventListener("focus", () => { if (studio._tcContext === "object") { studio.transformControls?.detach(); studio._transformArmed = false; updateTransformBar(); } });
    let composing = false; let textTimer = 0; let textSnapshot = null;
    textInput.addEventListener("compositionstart", () => { composing = true; });
    textInput.addEventListener("compositionend", () => { composing = false; scheduleText(); });
    const scheduleText = () => {
      clearTimeout(textTimer);
      textTimer = setTimeout(() => {
        if (composing) return;
        const value = textInput.value;
        if (!textSnapshot) textSnapshot = takeSnapshot();
        const saved = entry.svgText, savedSource = { ...entry.source }, savedName = entry.name;
        const ok = rebuildText(entry, value, entry.source.fontKey, { push: false });
        if (ok) {
          if (textSnapshot) { pushHistorySnapshot(textSnapshot); textSnapshot = null; }
          renderObjectList();
        } else { entry.svgText = saved; entry.source = savedSource; entry.name = savedName; }
      }, 360);
    };
    textInput.addEventListener("input", () => { if (!composing) scheduleText(); });
    textInput.addEventListener("blur", () => { if (textSnapshot) { textSnapshot = null; } });
  }
  const fontSelect = ui("#ctx-font");
  if (fontSelect) fontSelect.addEventListener("change", () => {
    const key = fontSelect.value;
    const saved = { svg: entry.svgText, source: { ...entry.source }, name: entry.name };
    if (rebuildText(entry, entry.source.text || textInput?.value || entry.name, key, { push: true })) { renderContextBar(); }
    else { entry.svgText = saved.svg; entry.source = saved.source; entry.name = saved.name; }
  });
  const fontBtn = ui("#ctx-font-btn"), fontFile = ui("#ctx-font-file");
  if (fontBtn && fontFile) {
    fontBtn.addEventListener("click", () => fontFile.click());
    fontFile.addEventListener("change", async () => {
      const file = fontFile.files?.[0]; fontFile.value = "";
      if (!file) return;
      if (!/\.(ttf|otf)$/i.test(file.name)) { showToast("字体仅支持 .ttf / .otf 文件。", { error: true }); return; }
      if (file.size > TEXT_LIMITS.maxFontBytes) { showToast(`字体文件过大（上限 ${TEXT_LIMITS.maxFontBytes / 1024 / 1024} MiB）。`, { error: true }); return; }
      try {
        const buf = await file.arrayBuffer();
        const font = parseFont(buf);
        const key = `local-${Date.now().toString(36)}`;
        studio.fonts.set(key, { font, label: fontLabel(font, file.name) });
        const saved = { svg: entry.svgText, source: { ...entry.source }, name: entry.name };
        if (rebuildText(entry, textInput?.value || entry.source.text || entry.name, key, { push: true })) renderContextBar();
        else { entry.svgText = saved.svg; entry.source = saved.source; entry.name = saved.name; }
      } catch (error) {
        const msg = error && error.message ? error.message : String(error);
        showToast(/^字体解析失败/.test(msg) ? msg : `字体解析失败：${msg}`, { error: true });
      }
    });
  }
  const replaceBtn = ui("#ctx-replace-btn"), replaceInput = ui("#ctx-replace-svg");
  if (replaceBtn && replaceInput) {
    replaceBtn.addEventListener("click", () => replaceInput.click());
    replaceInput.addEventListener("change", async () => {
      const file = replaceInput.files?.[0]; replaceInput.value = ""; if (!file) return;
      if (file.size > LIMITS.maxBytes) { showToast("SVG 超过 1 MiB 上限。", { error: true }); return; }
      const text = await file.text(); const guard = inspectSvg(text);
      if (!guard.ok) { showToast(guard.reason || "SVG 未通过安全校验。", { error: true }); return; }
      try { const g = buildSvgGeometry(text, entry.params); pushHistory(); entry.mesh.geometry.dispose(); entry.mesh.geometry = g; entry.svgText = text; entry.source = { kind: "svg", fileName: file.name }; if (!entry.customName) entry.name = file.name.replace(/\.svg$/i, ""); studio.dirty = true; renderAll(); }
      catch (error) { showToast(`SVG 替换失败：${error.message || error}`, { error: true }); }
    });
  }
}
function showGeometryLabel(input, text) {
  // 部分滑块没有独立 output；把当前值放进 title，避免打断输入。
  input.title = text;
}

function renderInspector() {
  const panel = STUDIO.activePanel;
  els.inspector.hidden = !panel;
  if (!panel) return;
  if (panel === "materials") { els.inspectorTitle.textContent = "材质细调"; els.inspectorBody.innerHTML = materialInspectorHtml(); bindMaterialInspector(); return; }
  if (panel === "lighting") { els.inspectorTitle.textContent = "灯光"; els.inspectorBody.innerHTML = lightingHtml(); bindLightingInspector(); return; }
  if (panel === "animation") { els.inspectorTitle.textContent = "动效"; els.inspectorBody.innerHTML = animationHtml(); bindAnimationInspector(); return; }
  if (panel === "background") { els.inspectorTitle.textContent = "背景"; els.inspectorBody.innerHTML = backgroundHtml(); bindBackgroundInspector(); return; }
  if (panel === "export") { els.inspectorTitle.textContent = "导出中心"; els.inspectorBody.innerHTML = exportHtml(); bindExportInspector(); updateExportInfo(); return; }
}

function materialInspectorHtml() {
  const entry = selectedEntry();
  if (!entry) return `<p class="subtle">先在画面或对象列表选择一个对象，再从左侧材质库挑一个材质。</p>`;
  const preset = MATERIAL_BY_ID.get(entry.materialId) || MATERIAL_PRESETS[0];
  const m = { ...preset.params, ...entry.overrides };
  const isGlass = preset.kind === "glass";
  return `<p class="subtle"><b>${esc(preset.label)}</b><br>${esc(preset.hint || "")}</p>
    <label class="field" for="mat-rough"><span class="field-head">粗糙度<output>${Number(m.roughness).toFixed(2)}</output></span><input id="mat-rough" type="range" min="0" max="1" step="0.01" value="${m.roughness}"></label>
    <label class="field" for="mat-metal"><span class="field-head">金属度<output>${Number(m.metalness ?? 0).toFixed(2)}</output></span><input id="mat-metal" type="range" min="0" max="1" step="0.01" value="${m.metalness ?? 0}"></label>
    <label class="field" for="mat-color"><span class="field-head">基色</span><input id="mat-color" type="color" value="${m.color}"></label>
    ${isGlass ? `<label class="field" for="mat-ior"><span class="field-head">折射率 IOR<output>${Number(m.ior).toFixed(2)}</output></span><input id="mat-ior" type="range" min="1" max="2.2" step="0.01" value="${m.ior}"></label>
      <label class="field" for="mat-disp"><span class="field-head">色散<output>${Number(m.dispersion ?? 0).toFixed(2)}</output></span><input id="mat-disp" type="range" min="0" max="0.5" step="0.01" value="${m.dispersion ?? 0}"></label>
      <p class="subtle">玻璃使用 MeshPhysicalMaterial 透射 / 折射 / 色散；透明导出时环境会被烘焙进模型，贴到新背景不会重新折射。需要旧版精细棱镜光束，请用左侧材质库底部链接。</p>` : `<p class="subtle">当前为非透射材质，不显示玻璃折射参数。</p>`}
    <p class="subtle">修改只作用于当前对象；复制对象后材质参数独立。</p>`;
}

function bindRangedOverride(id, key, format = (v) => Number(v).toFixed(2)) {
  const el = ui(id); if (!el) return;
  let snap = null; let active = false;
  el.addEventListener("input", () => {
    const entry = selectedEntry(); if (!entry) return;
    if (!active) { snap = takeSnapshot(); active = true; }
    const value = key === "color" ? el.value : Number(el.value);
    entry.overrides = { ...entry.overrides, [key]: value };
    const old = entry.mesh.material;
    entry.mesh.material = makeMaterial(entry.materialId, entry.overrides);
    disposeMaterial(old);
    studio.dirty = true;
    const out = el.closest(".field")?.querySelector("output"); if (out) out.textContent = format(value);
  });
  el.addEventListener("change", () => {
    if (active && snap) { pushHistorySnapshot(snap); snap = null; active = false; }
    if (key === "color") { const entry = selectedEntry(); if (entry) { entry.overrides = { ...entry.overrides, color: el.value }; const old = entry.mesh.material; entry.mesh.material = makeMaterial(entry.materialId, entry.overrides); disposeMaterial(old); studio.dirty = true; } }
  });
}

function bindMaterialInspector() {
  if (!selectedEntry()) return;
  bindRangedOverride("#mat-rough", "roughness");
  bindRangedOverride("#mat-metal", "metalness");
  bindRangedOverride("#mat-color", "color", (v) => v);
  bindRangedOverride("#mat-ior", "ior");
  bindRangedOverride("#mat-disp", "dispersion");
}

function describeLight(def) {
  return def.type === "rect" ? `面光 · ${(+def.width || 0).toFixed(1)}×${(+def.height || 0).toFixed(1)}` : "平行光";
}
function lightingHtml() {
  const l = STUDIO.lighting, defs = lightDefs(), def = activeLightDef();
  const selectedObj = selectedEntry();
  const list = defs.map((d) => `<div class="light-row" data-light-row="${d.id}" aria-selected="${d.id === STUDIO.selectedLightId}" role="option" tabindex="0">
      <span class="light-dot" style="background:${esc(d.color || "#ffffff")}"></span>
      <span class="light-name">${esc(d.name || d.id)}</span><span class="light-kind">${d.type === "rect" ? "面" : "平行"}</span>
      <button type="button" class="light-eye" data-light-eye="${d.id}" aria-label="${d.enabled === false ? "打开" : "关闭"} ${esc(d.name || d.id)}">${d.enabled === false ? "○" : "●"}</button>
    </div>`).join("");
  const rect = def && def.type === "rect";
  const distance = def ? Math.hypot(...(def.position || [0,2,3.5]).map((v, i) => v - ((def.target || [0,0,0])[i] || 0))).toFixed(2) : "0";
  return `<div class="light-preset-grid" role="group" aria-label="灯光预设">${LIGHTING_PRESETS.map((p) => `<button type="button" class="light-preset-card" data-light-preset="${p.id}" aria-pressed="${l.preset === p.id}">${studio.lightingThumbs.has(p.id) ? `<img src="${studio.lightingThumbs.get(p.id)}" alt="" draggable="false">` : `<span class="light-preset-placeholder"></span>`}<span>${p.label}</span></button>`).join("")}</div>
    <div class="light-list" role="listbox" aria-label="直接光灯列表">${list || `<p class="subtle">还没有直接光。加一盏面光或平行光开始布光。</p>`}</div>
    <div class="light-add"><button type="button" id="light-add-rect" ${defs.length >= 6 ? "disabled" : ""}>＋ 面光</button><button type="button" id="light-add-dir" ${defs.length >= 6 ? "disabled" : ""}>＋ 平行光</button><span class="light-count">${defs.length}/6</span></div>
    ${def ? `<div class="light-editor">
      <div class="row"><input id="light-name" class="light-name-input" type="text" maxlength="20" value="${esc(def.name || def.id)}" aria-label="灯名称"><span class="light-kind">${rect ? "面光" : "平行光"}</span></div>
      <div class="seg" role="group" aria-label="灯光编辑部位"><button type="button" data-light-part="position" aria-pressed="${STUDIO.lightEditPart === "position"}">摆灯</button><button type="button" data-light-part="target" aria-pressed="${STUDIO.lightEditPart === "target"}">移动目标</button><button type="button" id="light-solo" aria-pressed="${!!STUDIO.soloLightId}">按住单看</button></div>
      <label class="field" for="light-intensity"><span class="field-head">亮度<output>${Number(def.intensity || 0).toFixed(1)}</output></span><input id="light-intensity" type="range" min="0" max="30" step="0.1" value="${def.intensity || 0}"></label>
      <label class="field" for="light-color"><span class="field-head">颜色</span><input id="light-color" type="color" value="${def.color || "#ffffff"}"></label>
      <details class="advanced" ${rect ? "open" : ""}><summary>尺寸与距离</summary>
        ${rect ? `<label class="field" for="light-width"><span class="field-head">宽<output>${Number(def.width || 0).toFixed(2)}</output></span><input id="light-width" type="range" min="0.1" max="8" step="0.05" value="${def.width || 1}"></label>
          <label class="field" for="light-height"><span class="field-head">高<output>${Number(def.height || 0).toFixed(2)}</output></span><input id="light-height" type="range" min="0.1" max="6" step="0.05" value="${def.height || 1}"></label>
          <label class="field" for="light-roll"><span class="field-head">绕光轴旋转<output>${(Number(def.roll) || 0).toFixed(2)} rad</output></span><input id="light-roll" type="range" min="-3.14" max="3.14" step="0.01" value="${Number(def.roll) || 0}"></label>
          <label class="field" for="light-distance"><span class="field-head">距离（灯到目标）<output>${distance}</output></span><input id="light-distance" type="number" min="0.3" max="20" step="0.1" value="${distance}"></label>` : `<p class="subtle">平行光只受方向影响，没有距离衰减，因此不显示距离。</p>`}
        <button type="button" id="light-target-selected" ${selectedObj ? "" : "disabled"}>对准选中对象</button>
      </details>
      <div class="action-row light-actions"><button type="button" id="light-duplicate">复制灯</button><button type="button" id="light-reset">复位灯</button><button type="button" id="light-delete">删除灯</button></div>
      <p class="subtle">拖动画面的手柄移动灯或目标；拖动结束只写一次历史。目标固定在场景坐标，不随对象移动。</p>
    </div>` : ""}
    <details class="advanced"><summary>环境与曝光</summary>
      <label class="field" for="light-env"><span class="field-head">环境反射<output>${Number(l.envIntensity || 0).toFixed(2)}</output></span><input id="light-env" type="range" min="0" max="1.5" step="0.01" value="${Number(l.envIntensity) || 0}"></label>
      <label class="field" for="light-exposure"><span class="field-head">全局曝光<output>${Number(l.exposure || 1).toFixed(2)}</output></span><input id="light-exposure" type="range" min="0.4" max="2.4" step="0.01" value="${Number(l.exposure) || 1}"></label>
      <label class="field" for="light-hemi"><span class="field-head">半球补光<output>${Number(l.hemiIntensity || 0).toFixed(2)}</output></span><input id="light-hemi" type="range" min="0" max="1.5" step="0.01" value="${Number(l.hemiIntensity) || 0}"></label>
      <label class="field" for="light-ambient"><span class="field-head">环境光开关</span><input id="light-ambient" type="checkbox" ${l.ambientEnabled !== false ? "checked" : ""}></label>
    </details>
    <p class="subtle">四套预设只替换灯组；环境反射与曝光独立，不改灯。${l.preset === "chrome-red" ? "" : "当前为手调灯组，预设可一键替换并撤销。"}面光是直接光，不承诺柔和阴影或体积光；GLB 不保证跨软件保留灯光。</p>`;
}
function bindLightingInspector() {
  const l = STUDIO.lighting;
  for (const btn of uiAll("#inspector [data-light-preset]")) btn.addEventListener("click", () => {
    pushHistory(); STUDIO.lighting = cloneLightingPreset(btn.dataset.lightPreset); STUDIO.selectedLightId = STUDIO.lighting.lights[0]?.id || null; STUDIO.lightEditPart = "position"; STUDIO.soloLightId = null; applyLighting(); updateLightEditor(); renderInspector();
  });
  for (const row of uiAll("#inspector [data-light-row]")) {
    row.addEventListener("click", (e) => { if (e.target.closest("[data-light-eye]")) return; selectLight(row.dataset.lightRow); });
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectLight(row.dataset.lightRow); } });
  }
  for (const b of uiAll("#inspector [data-light-eye]")) b.addEventListener("click", (e) => { e.stopPropagation(); const d = lightDefs().find((x) => x.id === b.dataset.lightEye); if (!d) return; pushHistory(); d.enabled = d.enabled === false; applyLighting(); renderInspector(); });
  ui("#light-add-rect")?.addEventListener("click", () => addLight("rect"));
  ui("#light-add-dir")?.addEventListener("click", () => addLight("directional"));
  for (const b of uiAll("#inspector [data-light-part]")) b.addEventListener("click", () => { STUDIO.lightEditPart = b.dataset.lightPart; for (const x of uiAll("#inspector [data-light-part]")) x.setAttribute("aria-pressed", String(x.dataset.lightPart === STUDIO.lightEditPart)); attachLightGizmo(); });
  ui("#light-name")?.addEventListener("change", (e) => { const d = activeLightDef(); if (!d) return; pushHistory(); d.name = (e.target.value || "灯").trim().slice(0, 20) || "灯"; renderInspector(); });
  ui("#light-color")?.addEventListener("input", (e) => { const d = activeLightDef(); if (!d) return; if (!e.target._hist) { pushHistory(); e.target._hist = true; } d.color = e.target.value; syncThreeLights(); updateLightEditor(); });
  ui("#light-color")?.addEventListener("change", (e) => { e.target._hist = false; renderInspector(); });
  const bindNum = (sel, key, fn, { rebuild = false } = {}) => { const el = ui(sel); if (!el) return; let active = false; let snap = null;
    el.addEventListener("input", () => { const d = activeLightDef(); if (!d) return; const v = Number(el.value); if (!Number.isFinite(v)) return; if (!active) { snap = takeSnapshot(); active = true; } fn(d, v); syncThreeLights(); updateLightEditor(); const out = el.closest(".field")?.querySelector("output"); if (out) out.textContent = key === "width" || key === "height" ? v.toFixed(2) : key === "roll" ? `${v.toFixed(2)} rad` : key === "exposure" || key === "env" || key === "hemi" ? v.toFixed(2) : v.toFixed(1); });
    el.addEventListener("change", () => { if (active && snap) { pushHistorySnapshot(snap); snap = null; active = false; } if (rebuild) renderInspector(); }); };
  bindNum("#light-intensity", "intensity", (d, v) => { d.intensity = Math.max(0, v); });
  bindNum("#light-width", "width", (d, v) => { d.width = Math.max(0.02, v); });
  bindNum("#light-height", "height", (d, v) => { d.height = Math.max(0.02, v); });
  bindNum("#light-roll", "roll", (d, v) => { d.roll = v; });
  bindNum("#light-env", "env", (d, v) => { l.envIntensity = v; });
  bindNum("#light-exposure", "exposure", (d, v) => { l.exposure = v; });
  bindNum("#light-hemi", "hemi", (d, v) => { l.hemiIntensity = v; });
  ui("#light-distance")?.addEventListener("change", (e) => {
    const d = activeLightDef(); if (!d) return; const dist = clampNumber(e.target.value, 0.3, 20, 3); const t = d.target || [0, 0, 0]; let dx = (d.position[0] - t[0]), dy = (d.position[1] - t[1]), dz = (d.position[2] - t[2]); let len = Math.hypot(dx, dy, dz) || 1; pushHistory(); d.position = [t[0] + dx / len * dist, t[1] + dy / len * dist, t[2] + dz / len * dist]; syncThreeLights(); updateLightEditor(); renderInspector();
  });
  ui("#light-ambient")?.addEventListener("change", (e) => { pushHistory(); l.ambientEnabled = e.target.checked; applyLighting(); updateLightEditor(); renderInspector(); });
  ui("#light-target-selected")?.addEventListener("click", () => { const obj = selectedEntry(); const d = activeLightDef(); if (!obj || !d) return; pushHistory(); d.target = [...obj.position]; syncThreeLights(); updateLightEditor(); renderInspector(); });
  ui("#light-duplicate")?.addEventListener("click", duplicateActiveLight);
  ui("#light-delete")?.addEventListener("click", deleteActiveLight);
  ui("#light-reset")?.addEventListener("click", resetActiveLight);
  const solo = ui("#light-solo"), d = activeLightDef();
  if (solo && d) {
    const on = () => { STUDIO.soloLightId = d.id; solo.setAttribute("aria-pressed", "true"); syncThreeLights(); studio.dirty = true; };
    const off = () => { if (STUDIO.soloLightId === null) return; STUDIO.soloLightId = null; solo.setAttribute("aria-pressed", "false"); syncThreeLights(); studio.dirty = true; };
    solo._soloOff = off;
    solo.addEventListener("pointerdown", on); solo.addEventListener("pointerup", off); solo.addEventListener("pointerleave", off); solo.addEventListener("pointercancel", off); solo.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") on(); }); solo.addEventListener("keyup", off);
  }
}
function addLight(type) {
  const defs = lightDefs(); if (defs.length >= 6) { showToast("直接光上限 6 盏；先关闭或删除一盏再加。", { error: true }); return; }
  pushHistory(); const id = `light-${Date.now().toString(36)}${Math.floor(Math.random() * 100)}`; const n = defs.filter((x) => x.type === type).length + 1;
  const def = type === "rect" ? { id, name: `面光 ${n}`, type: "rect", color: "#ffffff", intensity: 9, position: [0.5, 2.2, 3.6], target: [0, 0, 0], width: 2.4, height: 1.2, roll: 0, enabled: true } : { id, name: `平行光 ${n}`, type: "directional", color: "#ffffff", intensity: 2.8, position: [-2.5, 3.5, 4.2], target: [0, 0, 0], enabled: true };
  defs.push(def); STUDIO.selectedLightId = id; STUDIO.lightEditPart = "position"; applyLighting(); updateLightEditor(); renderInspector();
}
function duplicateActiveLight() {
  const d = activeLightDef(); if (!d) return; const defs = lightDefs(); if (defs.length >= 6) { showToast("直接光上限 6 盏；先关闭或删除一盏再加。", { error: true }); return; }
  pushHistory(); const copy = JSON.parse(JSON.stringify(d)); copy.id = `light-${Date.now().toString(36)}${Math.floor(Math.random() * 100)}`; copy.name = `${(d.name || "灯").slice(0, 16)} 副本`; copy.position = [copy.position[0] + 0.4, copy.position[1], copy.position[2]];
  defs.push(copy); STUDIO.selectedLightId = copy.id; applyLighting(); updateLightEditor(); renderInspector();
}
function deleteActiveLight() {
  const d = activeLightDef(); if (!d) return; pushHistory(); const defs = lightDefs(); const i = defs.findIndex((x) => x.id === d.id); if (i >= 0) defs.splice(i, 1); STUDIO.selectedLightId = defs[Math.min(i, defs.length - 1)]?.id || null; if (STUDIO.soloLightId === d.id) STUDIO.soloLightId = null; applyLighting(); updateLightEditor(); renderInspector();
}
function resetActiveLight() {
  const d = activeLightDef(); if (!d) return; pushHistory(); const preset = cloneLightingPreset(STUDIO.lighting.preset).lights.find((x) => x.type === d.type && x.name === d.name) || cloneLightingPreset(STUDIO.lighting.preset).lights.find((x) => x.type === d.type);
  const fresh = preset || (d.type === "rect" ? { color: "#ffffff", intensity: 9, position: [0.5, 2.2, 3.6], target: [0, 0, 0], width: 2.4, height: 1.2, roll: 0 } : { color: "#ffffff", intensity: 2.8, position: [-2.5, 3.5, 4.2], target: [0, 0, 0] });
  Object.assign(d, JSON.parse(JSON.stringify(fresh)), { id: d.id, name: d.name, enabled: true }); applyLighting(); updateLightEditor(); renderInspector();
}

function animationHtml() {
  const entry = selectedEntry();
  if (!entry) return `<p class="subtle">先选择一个对象，再为它添加旋转、轻摆或呼吸动作。</p>`;
  const anim = entry.animation;
  const duration = timelineDuration();
  const hasAnim = hasAnyAnimation();
  return `<p class="subtle"><b>${esc(entry.name)}</b> · 每个对象可单独设置动作；预览与导出共用同一时间计算，播放不改原始姿态。</p>
    <div class="seg" role="group" aria-label="动作预设">${ANIMATION_TYPES.map((a) => `<button type="button" data-anim="${a.id}" aria-pressed="${anim.type === a.id}">${a.label}</button>`).join("")}</div>
    ${fieldRange({ id: "anim-duration", label: "时长", min: 1, max: 8, step: 0.5, value: anim.duration ?? 3, format: (v) => `${Number(v).toFixed(1)} s` })}
    <div class="chips"><button type="button" id="anim-reverse" aria-pressed="${!!anim.reverse}">反向播放</button><button type="button" id="anim-loop" aria-pressed="${STUDIO.loop}">循环预览</button></div>
    <label class="field" for="anim-progress"><span class="field-head">进度<output id="anim-time">${STUDIO.time.toFixed(1)} / ${duration.toFixed(1)} s</output></span><input id="anim-progress" type="range" min="0" max="${duration}" step="0.02" value="${Math.min(STUDIO.time, duration)}"></label>
    <div class="action-row"><button type="button" id="anim-play" aria-pressed="${STUDIO.playing}">${STUDIO.playing ? "暂停" : "播放"}</button><button type="button" id="anim-clear">清除动作</button></div>
    <p class="subtle">默认 3 秒一圈；静态时视口不连续重绘。GLB 会包含可兼容的变换动画；MP4 / WebM 按时间逐帧输出（${videoFrameCount(duration, 30)} 帧 / 30fps）。</p>`;
}
function bindAnimationInspector() {
  const entry = selectedEntry(); if (!entry) return;
  for (const btn of uiAll("#inspector [data-anim]")) btn.addEventListener("click", () => {
    pushHistory();
    entry.animation.type = btn.dataset.anim;
    STUDIO.time = 0; pausePlayback(); applyAllAnimations(0);
    renderAll();
  });
  const duration = ui("#anim-duration");
  if (duration) {
    let snap = null, active = false;
    duration.addEventListener("input", () => {
      if (!active) { snap = takeSnapshot(); active = true; }
      entry.animation.duration = Number(duration.value);
      const out = duration.closest(".field")?.querySelector("output"); if (out) out.textContent = `${Number(duration.value).toFixed(1)} s`;
      applyAllAnimations(STUDIO.time);
      studio.dirty = true;
    });
    duration.addEventListener("change", () => { if (active && snap) { pushHistorySnapshot(snap); snap = null; active = false; } renderInspector(); });
  }
  const reverse = ui("#anim-reverse");
  reverse?.addEventListener("click", () => { pushHistory(); entry.animation.reverse = !entry.animation.reverse; applyAllAnimations(STUDIO.time); studio.dirty = true; renderInspector(); });
  const play = ui("#anim-play");
  play?.addEventListener("click", () => { togglePlayback(); renderInspector(); });
  const clear = ui("#anim-clear");
  clear?.addEventListener("click", () => { pushHistory(); entry.animation.type = "none"; STUDIO.time = 0; pausePlayback(); applyAllAnimations(0); renderAll(); });
  const progress = ui("#anim-progress");
  progress?.addEventListener("input", () => { pausePlayback(); STUDIO.time = Number(progress.value); applyAllAnimations(STUDIO.time); studio.dirty = true; const out = ui("#anim-time"); if (out) out.textContent = `${STUDIO.time.toFixed(1)} / ${timelineDuration().toFixed(1)} s`; updatePlayButton(); });
}

function backgroundHtml() {
  const bg = STUDIO.bg;
  return `<div class="seg" role="group" aria-label="背景模式">
      <button type="button" data-bg="studio" aria-pressed="${bg.mode === "studio"}">棚拍渐变</button>
      <button type="button" data-bg="pure" aria-pressed="${bg.mode === "pure"}">纯色</button>
      <button type="button" data-bg="image" aria-pressed="${bg.mode === "image"}">图片</button>
    </div>
    ${bg.mode === "pure" ? `<label class="field" for="bg-color"><span class="field-head">背景色</span><input id="bg-color" type="color" value="${bg.color}"></label>` : ""}
    ${bg.mode === "image" ? `<label class="field" for="bg-file"><span class="field-head">本地图片（PNG / JPEG / WebP，≤10 MiB）</span><input id="bg-file" type="file" accept="image/png,image/jpeg,image/webp"></label>
      <p class="subtle">当前：${esc(bg.imageName || "未使用图片")}</p>
      ${fieldRange({ id: "bg-zoom", label: "缩放", min: 1, max: 3, step: 0.05, value: bg.zoom, format: (v) => `${Number(v).toFixed(2)}×` })}
      ${fieldRange({ id: "bg-pan-x", label: "横向位置", min: -100, max: 100, step: 1, value: bg.panX, format: (v) => `${Math.round(v)}%` })}
      ${fieldRange({ id: "bg-pan-y", label: "纵向位置", min: -100, max: 100, step: 1, value: bg.panY, format: (v) => `${Math.round(v)}%` })}
      <button type="button" id="bg-reset-pan">重置图片位置</button>` : ""}
    <p class="subtle">${bg.mode === "studio" ? "棚拍渐变随曝光变化；纯色与图片保持原色。" : bg.mode === "pure" ? "纯色以精确 sRGB 输出（纯白导出为 #ffffff）。" : "图片按 cover 铺满，缩放 / 平移只改变裁切，不拉伸。"} 透明导出只移除背景；玻璃折射会把当前环境烘焙进模型。</p>`;
}
function bindBackgroundInspector() {
  for (const btn of uiAll("#inspector [data-bg]")) btn.addEventListener("click", async () => {
    pushHistory(); STUDIO.bg.mode = btn.dataset.bg;
    if (STUDIO.bg.mode === "image" && STUDIO.bg.imageUrl && !studio.bgImage) {
      try { await loadBgImage(STUDIO.bg.imageUrl); } catch { showToast("背景图片载入失败，请重新上传。", { error: true }); }
    }
    drawBackgroundPreview(); renderInspector(); renderContextBar();
  });
  const color = ui("#bg-color"); let colorSnap = null;
  color?.addEventListener("input", () => { if (!colorSnap) colorSnap = takeSnapshot(); STUDIO.bg.color = color.value; drawBackgroundPreview(); studio.dirty = true; });
  color?.addEventListener("change", () => { if (colorSnap) { pushHistorySnapshot(colorSnap); colorSnap = null; } });
  ui("#bg-file")?.addEventListener("change", (event) => { const f = event.target.files?.[0]; event.target.value = ""; if (f) uploadBgFile(f); });
  const bind = (id, key, apply) => { const el = ui(id); if (!el) return; let snap = null, active = false; el.addEventListener("input", () => { if (!active) { snap = takeSnapshot(); active = true; } STUDIO.bg[key] = Number(el.value); const out = el.closest(".field")?.querySelector("output"); if (out) out.textContent = key === "zoom" ? `${Number(el.value).toFixed(2)}×` : `${Math.round(Number(el.value))}%`; apply(); }); el.addEventListener("change", () => { if (active && snap) { pushHistorySnapshot(snap); snap = null; active = false; } }); };
  bind("#bg-zoom", "zoom", () => { drawBackgroundPreview(); studio.dirty = true; });
  bind("#bg-pan-x", "panX", () => { drawBackgroundPreview(); studio.dirty = true; });
  bind("#bg-pan-y", "panY", () => { drawBackgroundPreview(); studio.dirty = true; });
  ui("#bg-reset-pan")?.addEventListener("click", () => { pushHistory(); STUDIO.bg.zoom = 1; STUDIO.bg.panX = 0; STUDIO.bg.panY = 0; drawBackgroundPreview(); renderInspector(); });
}

function formatLabel(format) { return format === "png" ? "PNG" : format === "glb" ? "GLB" : format === "mp4" ? "MP4" : "WebM"; }
function exportHtml() {
  const f = STUDIO.format, aspect = STUDIO.aspect;
  return `<div class="seg" role="group" aria-label="导出格式">${[["png", "PNG"], ["glb", "GLB"], ["mp4", "MP4 视频"], ["webm", "WebM 视频"]].map(([id, label]) => `<button type="button" data-format="${id}" aria-pressed="${f === id}">${label}</button>`).join("")}</div>
    <div class="field"><span class="field-head">画幅</span><div class="seg" role="group" aria-label="导出画幅">${ASPECTS.map((a) => `<button type="button" data-export-aspect="${a.id}" aria-pressed="${aspect === a.id}">${a.label}</button>`).join("")}</div></div>
    ${aspect === "view" ? `<label class="field" for="export-scale"><span class="field-head">倍率</span><select id="export-scale"><option value="1" ${STUDIO.exportScale === 1 ? "selected" : ""}>1× · 视图尺寸</option><option value="2" ${STUDIO.exportScale === 2 ? "selected" : ""}>2× · 高清</option></select></label>` : ""}
    ${aspect !== "view" || f !== "png" ? `<label class="field" for="export-quality"><span class="field-head">目标分辨率</span><select id="export-quality"><option value="hd" ${STUDIO.quality === "hd" ? "selected" : ""}>高清（建议尺寸）</option><option value="sd" ${STUDIO.quality === "sd" ? "selected" : ""}>标准（720p 级）</option></select></label>` : ""}
    ${f === "png" ? `<label class="field" for="export-transparent"><span class="field-head">透明背景</span><input id="export-transparent" type="checkbox" ${STUDIO.transparent ? "checked" : ""}></label>
      <p class="subtle">PNG 当前帧按目标像素重新渲染；透明背景不要放到网页上再期待折射重算。纯色 / 图片背景保持原色，棚拍随曝光变化。</p>` : ""}
    ${f === "glb" ? `<p class="subtle note-warn">GLB 包含可见对象、名称、几何、变换、基础 PBR 贴图与可兼容的变换动画；<b>玻璃折射、色散与编辑辅助物不包含在 GLB 内</b>。导出后用 GLTFLoader 回读校验。</p>` : ""}
    ${(f === "mp4" || f === "webm") ? `<p class="subtle">逐帧离屏渲染 + 浏览器 WebCodecs 编码（Mediabunny）。<b>只导出带背景视频</b>，默认 30 fps，帧数为时间线时长 × 30；取消会放弃未完成的封装。</p>
      <p class="subtle" id="video-support">正在探测编码能力…</p>` : ""}
    <div class="export-info" id="export-info">${exportInfoText()}</div>
    <div class="progress" aria-hidden="true"><i id="export-progress-bar"></i></div>
    <div class="row" style="justify-content:space-between;margin-top:4px"><span class="subtle" id="export-progress-label">0%</span><span class="subtle" id="export-status">${esc(STUDIO.exportStatus || "准备就绪")}</span></div>
    <div class="action-row"><button type="button" id="run-export" class="primary" ${STUDIO.exporting ? "disabled" : ""}>导出 ${formatLabel(f)}</button><button type="button" id="cancel-export" ${STUDIO.exporting ? "" : "hidden"}>取消</button></div>
    <p class="subtle">${f === "png" ? "文件名带时间与序号，连续导出不覆盖。" : f === "glb" ? "回读校验通过后才提示成功。" : "若当前浏览器不支持所选编码，会明确提示并给出可用格式，绝不以改后缀充数。"} 所有输出均排除 TransformControls、选框与坐标轴。</p>`;
}
function exportInfoText() {
  const dims = exportDims(STUDIO.format === "mp4" || STUDIO.format === "webm" ? "video" : STUDIO.format);
  const dur = timelineDuration();
  if (STUDIO.format === "mp4" || STUDIO.format === "webm") return `${dims.width}×${dims.height} · 30 fps · ${dur.toFixed(1)} s · 共 ${videoFrameCount(dur, 30)} 帧（0 至 ${videoFrameCount(dur, 30) - 1}）· 仅带背景`;
  if (STUDIO.format === "glb") return `可见对象 ${studio.objects.filter((o) => o.visible).length} 个 · 变换动画 ${studio.objects.filter((o) => o.visible && o.animation.type !== "none").length} 段 · 二进制 GLB`;
  return `${dims.width}×${dims.height} · ${STUDIO.transparent ? "透明背景" : "带背景"} · ${STUDIO.aspect === "view" ? `${STUDIO.exportScale}× 视图` : "固定输出画幅"}`;
}
function updateExportInfo() {
  const info = ui("#export-info"); if (info) info.textContent = exportInfoText();
  const bar = ui("#export-progress-bar"); if (bar) bar.style.width = `${Math.round(STUDIO.exportProgress * 100)}%`;
  const label = ui("#export-progress-label"); if (label) label.textContent = `${Math.round(STUDIO.exportProgress * 100)}%`;
  const st = ui("#export-status"); if (st) { st.textContent = STUDIO.exportStatus || "准备就绪"; st.classList.remove("note-warn"); }
  if (STUDIO.format === "mp4" || STUDIO.format === "webm") {
    const el = ui("#video-support"); if (!el) return;
    const dims = exportDims("video");
    detectVideoSupport(dims).then((s) => {
      if (!s) return;
      const parts = [];
      parts.push(s.avc ? "MP4 · H.264 可用" : "MP4 · H.264 不可用");
      parts.push(s.vp ? `WebM · ${s.vp.toUpperCase()} 可用` : "WebM · VP9/VP8 不可用");
      if (s.error) parts.push(`探测失败：${s.error}`);
      el.textContent = parts.join("；");
    });
  }
}
function bindExportInspector() {
  ui("#cancel-export")?.addEventListener("click", () => { STUDIO.cancelExport = true; setExportStatus("正在取消…"); });
  if (STUDIO.exporting) return;
  for (const btn of uiAll("#inspector [data-format]")) btn.addEventListener("click", () => { if (STUDIO.exporting) return; STUDIO.format = btn.dataset.format; STUDIO.exportStatus = ""; renderInspector(); });
  for (const btn of uiAll("#inspector [data-export-aspect]")) btn.addEventListener("click", () => { if (STUDIO.exporting) return; setAspect(btn.dataset.exportAspect); renderInspector(); });
  ui("#export-scale")?.addEventListener("change", (e) => { STUDIO.exportScale = clampNumber(e.target.value, 1, 2, 1); updateExportInfo(); });
  ui("#export-quality")?.addEventListener("change", (e) => { STUDIO.quality = e.target.value; updateExportInfo(); });
  ui("#export-transparent")?.addEventListener("change", (e) => { STUDIO.transparent = e.target.checked; updateExportInfo(); });
  ui("#run-export")?.addEventListener("click", () => { runExport().catch((e) => setExportStatus(String(e.message || e), { error: true })); });
}

function setAspect(aspect) {
  if (!ASPECTS.some((a) => a.id === aspect)) return;
  pushHistory();
  STUDIO.aspect = aspect;
  syncAspectFrame();
  renderContextBar();
  if (STUDIO.activePanel === "export") { renderInspector(); }
}

function openPanel(name) {
  if (STUDIO.exporting) { showToast("导出进行中，请等待完成或取消。", { error: true }); return; }
  STUDIO.activePanel = STUDIO.activePanel === name ? null : name;
  updatePanelVisibility();
  renderObjectList(); renderContextBar(); renderInspector(); renderMaterialGridIfNeeded();
}
function closePanel() {
  if (STUDIO.exporting) return;
  STUDIO.activePanel = null; updatePanelVisibility(); renderInspector();
}
function updatePanelVisibility() {
  const p = STUDIO.activePanel;
  els.app.classList.toggle("has-panel", !!p);
  els.materialBrowser.hidden = p !== "materials";
  els.inspector.hidden = !p;
  els.objectList.hidden = p === "materials";
  if (p === "materials") {
    renderMaterialGridIfNeeded();
    if (!studio.thumbsPromise) studio.thumbsPromise = buildMaterialThumbs().catch((e) => console.warn("材质预览生成失败", e));
  }
  if (p === "lighting" && !activeLightDef()) STUDIO.selectedLightId = lightDefs()[0]?.id || null;
  updateLightEditor();
  updateTransformBar();
  els.openMaterials.setAttribute("aria-pressed", String(p === "materials"));
  els.openLighting.setAttribute("aria-pressed", String(p === "lighting"));
  els.openAnimation.setAttribute("aria-pressed", String(p === "animation"));
  els.openBackground.setAttribute("aria-pressed", String(p === "background"));
  els.openExport.setAttribute("aria-pressed", String(p === "export"));
}

function renderAll() {
  updatePanelVisibility();
  renderObjectList(); renderContextBar(); renderInspector(); renderPill(); updateTransformBar(); updateHistoryButtons(); updatePlayButton(); syncMaterialGrid();
}

function bindGlobalUi() {
  els.addText.addEventListener("click", addTextObject);
  els.addRing.addEventListener("click", addRingObject);
  els.addSvg.addEventListener("click", () => els.svgFile.click());
  els.svgFile.addEventListener("change", async () => { const f = els.svgFile.files?.[0]; els.svgFile.value = ""; if (f) await addSvgFromFile(f); });
  els.addCube.addEventListener("click", addCubeObject);
  els.duplicate.addEventListener("click", duplicateSelected);
  els.rename.addEventListener("click", renameSelected);
  els.hideObject.addEventListener("click", toggleSelectedVisibility);
  els.deleteObject.addEventListener("click", deleteSelected);
  ui("#clear-objects")?.addEventListener("click", clearScene);
  els.undo.addEventListener("click", undo);
  els.redo.addEventListener("click", redo);
  els.play.addEventListener("click", togglePlayback);
  els.openMaterials.addEventListener("click", () => openPanel("materials"));
  els.openLighting.addEventListener("click", () => openPanel("lighting"));
  els.openAnimation.addEventListener("click", () => openPanel("animation"));
  els.openBackground.addEventListener("click", () => openPanel("background"));
  els.openExport.addEventListener("click", () => openPanel("export"));
  ui("#close-inspector").addEventListener("click", closePanel);
  ui("#close-materials").addEventListener("click", closePanel);
  els.toggleObjects.addEventListener("click", () => {
    STUDIO.objectListCollapsed = !STUDIO.objectListCollapsed;
    els.objectList.classList.toggle("is-collapsed", STUDIO.objectListCollapsed);
    els.toggleObjects.setAttribute("aria-expanded", String(!STUDIO.objectListCollapsed));
    els.toggleObjects.textContent = STUDIO.objectListCollapsed ? "+" : "–";
  });
  els.objectRows.addEventListener("click", (event) => {
    const eye = event.target.closest("[data-eye]");
    if (eye) { event.stopPropagation(); const entry = byId(eye.dataset.eye); if (entry) { setSelected(entry.id); toggleSelectedVisibility(); } return; }
    const row = event.target.closest(".object-row");
    if (row) {
      if (STUDIO.activePanel === "lighting") { STUDIO.activePanel = null; updatePanelVisibility(); renderInspector(); }
      setSelected(row.dataset.id);
    }
  });
  els.objectRows.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const row = event.target.closest(".object-row"); if (!row) return;
    event.preventDefault(); setSelected(row.dataset.id);
  });
  els.objectRows.addEventListener("dblclick", (event) => { if (event.target.closest(".object-row")) renameSelected(); });
  for (const btn of uiAll("#transform-bar [data-transform]")) btn.addEventListener("click", () => setTransformMode(btn.dataset.transform));
  ui("#reset-transform").addEventListener("click", resetSelectedTransform);
  window.addEventListener("blur", () => { if (STUDIO.soloLightId) { STUDIO.soloLightId = null; syncThreeLights(); ui("#light-solo")?.setAttribute("aria-pressed", "false"); } });
  window.addEventListener("keydown", (event) => {
    const seg = event.target.closest && event.target.closest(".seg, .light-preset-grid");
    if (seg && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      const items = [...seg.querySelectorAll("button:not(:disabled)")];
      const idx = items.indexOf(event.target);
      if (idx >= 0) {
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (idx + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
      return;
    }
    const tag = (event.target.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select" || event.target.isContentEditable;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); return; }
    if (event.key === "Escape") { if (STUDIO.soloLightId) { STUDIO.soloLightId = null; syncThreeLights(); ui("#light-solo")?.setAttribute("aria-pressed", "false"); renderInspector(); return; } if (STUDIO.activePanel && !STUDIO.exporting) closePanel(); return; }
    if (typing) return;
    if (event.key.toLowerCase() === "h" && !event.metaKey && !event.ctrlKey) { els.app.classList.toggle("previews-hidden"); return; }
    if (event.key === "Delete" || event.key === "Backspace") { if (selectedEntry() && !STUDIO.exporting) { event.preventDefault(); deleteSelected(); } }
    if (!event.metaKey && !event.ctrlKey) {
      if (event.key === "w" || event.key === "W") setTransformMode("translate");
      if (event.key === "e" || event.key === "E") setTransformMode("rotate");
      if (event.key === "r" || event.key === "R") setTransformMode("scale");
    }
  });
  els.canvas.addEventListener("dblclick", (event) => {
    if (STUDIO.activePanel === "lighting") return;
    const rect = els.canvas.getBoundingClientRect();
    studio.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1; studio.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    studio.raycaster.setFromCamera(studio.pointer, studio.camera);
    const hits = studio.raycaster.intersectObjects(studio.objects.filter((o) => o.visible && o.mesh).map((o) => o.mesh), false);
    if (hits.length) {
      const id = hits[0].object.userData.entryId; setSelected(id); const e = byId(id);
      if (e && e.type === "text") requestAnimationFrame(() => { const inp = ui("#ctx-text"); if (inp) { inp.focus(); inp.select(); } });
    } else setSelected(null);
  });
  // 指针点击选择：与 OrbitControls 的拖拽区分，移动超过 4px 视为旋转操作。
  els.canvas.addEventListener("pointerdown", (event) => { studio.pointerDown = { x: event.clientX, y: event.clientY, button: event.button }; });
  els.canvas.addEventListener("pointerup", (event) => {
    const pd = studio.pointerDown; studio.pointerDown = null;
    if (!pd || pd.button !== 0) return;
    if (Math.hypot(event.clientX - pd.x, event.clientY - pd.y) > 4) return;
    if (studio.transformControls && studio.transformControls.dragging) return;
    const rect = els.canvas.getBoundingClientRect();
    studio.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    studio.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    studio.raycaster.setFromCamera(studio.pointer, studio.camera);
    if (STUDIO.activePanel === "lighting") {
      const hits = studio.raycaster.intersectObjects(studio.lightPickMeshes.filter((m) => m.visible), false);
      if (hits.length) { const id = hits[0].object.userData.lightId; if (id) selectLight(id); }
      return;
    }
    const meshes = studio.objects.filter((o) => o.visible).map((o) => o.mesh);
    const hits = studio.raycaster.intersectObjects(meshes, false);
    if (hits.length) setSelected(hits[0].object.userData.entryId);
    else setSelected(null);
  });
  els.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
}

/* ------------------------------------------------------------------ 启动 */

function setupCanvasPointerEvents() { /* 事件在 bindGlobalUi 中绑定，保留占位以便阅读顺序。 */ }

boot().catch((error) => {
  console.error(error);
  if (els.loading) { els.loading.hidden = false; els.loading.textContent = `3D 工作台启动失败：${error && error.message ? error.message : error}`; }
  showToast(`3D 工作台启动失败：${error && error.message ? error.message : error}`, { error: true, ms: 10000 });
});

// 供浏览器自动化 / 回归脚本读取的只读调试入口（不提供假状态）。
window.__studio3d = {
  get state() { return { objects: studio.objects.map((o) => ({ id: o.id, name: o.name, type: o.type, materialId: o.materialId, visible: o.visible, position: [...o.position], rotation: [...o.rotation], scale: [...o.scale], animation: { ...o.animation }, params: { ...o.params }, source: { ...o.source } })), selectedId: STUDIO.selectedId, activePanel: STUDIO.activePanel, aspect: STUDIO.aspect, format: STUDIO.format, transparent: STUDIO.transparent, exporting: STUDIO.exporting, playing: STUDIO.playing, time: STUDIO.time, bg: { ...STUDIO.bg }, lighting: JSON.parse(JSON.stringify(STUDIO.lighting)), selectedLightId: STUDIO.selectedLightId, soloLightId: STUDIO.soloLightId }; },
  get info() { return { ready: !!studio.renderer, backend: studio.renderer?.backend?.constructor?.name || null, canvas: getCanvasSize(), camera: studio.camera ? studio.camera.position.toArray() : null, viewport: viewSizeCss(), objectCount: studio.objects.length, thumbnails: studio.materialThumbs.size, lastExport: STUDIO.exportStatus, transformMode: studio._transformMode || "translate", transformAttached: !!studio.transformControls?.object, memory: studio.renderer?.info?.memory || null, loop: STUDIO.loop, renderCount: studio.renderCount || 0, sizePending: !!studio.sizePending, gpuQueue: !!studio.renderer?.backend?.device?.queue?.onSubmittedWorkDone }; },
  select: (id) => setSelected(id), addRing: addRingObject, addCube: addCubeObject, addText: addTextObject,
  screenPosition: (id) => { const e = byId(id); if (!e) return null; const v = new THREE.Vector3().setFromMatrixPosition(e.node.matrixWorld); e.node.updateWorldMatrix(true, false); v.setFromMatrixPosition(e.node.matrixWorld); v.project(studio.camera); const r = els.canvas.getBoundingClientRect(); return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height, visible: r.width > 0 }; },
  openPanel: (name) => { STUDIO.activePanel = name; updatePanelVisibility(); renderInspector(); renderObjectList(); renderContextBar(); },
  setMaterial: (id) => applyMaterialToSelection(id),
  setMaterialColorForTest: (id, color) => { const e = byId(id); if (!e) return false; e.overrides = { ...(e.overrides || {}), color }; replaceObjectMaterial(e, e.materialId, e.overrides); studio.dirty = true; return true; },
  setBackgroundForTest: (patch) => { Object.assign(STUDIO.bg, patch); drawBackgroundPreview(); renderContextBar(); studio.dirty = true; return true; },
  setAnimation: (type, duration = 3, reverse = false) => { const e = selectedEntry(); if (!e) return false; e.animation = { type, duration, reverse }; STUDIO.time = 0; applyAllAnimations(0); renderAll(); return true; },
  exportCurrent: () => runExport(),
  getFrameCanvas: async () => { if (studio.thumbsPromise) { try { await studio.thumbsPromise; } catch { /* ignore preview failure */ } } const dims = exportDims(STUDIO.format === "mp4" || STUDIO.format === "webm" ? "video" : STUDIO.format); return captureFrameCanvas(dims.width, dims.height, STUDIO.time, { transparent: STUDIO.transparent && STUDIO.format === "png" }); },
  // 验收用：对当前对象做正交正面透明遮罩（固定测试方法，不改变产品相机/场景数据）。
  async g1Capture(id, { width = 768, height = 768 } = {}) {
    const entry = byId(id); if (!entry) return { error: "object not found" };
    const oldTime = STUDIO.time, wasPlaying = STUDIO.playing; STUDIO.playing = false;
    const vis = studio.objects.map((o) => ({ o, v: o.node.visible }));
    for (const o of studio.objects) o.node.visible = o.id === id && o.visible;
    try {
      applyAllAnimations(0);
      const box = new THREE.Box3().setFromObject(entry.node);
      const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const half = maxDim * 0.58; const halfH = half, halfW = half * (width / height);
      const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.01, 100);
      cam.position.set(center.x, center.y, center.z + 10); cam.up.set(0, 1, 0); cam.lookAt(center); cam.updateProjectionMatrix();
      const prev = studio.camera; studio.camera = cam;
      try {
        const data = await renderFramePixels(width, height, 0, { unpremultiply: false });
        const tmp = document.createElement("canvas"); tmp.width = width; tmp.height = height;
        tmp.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
        return { url: tmp.toDataURL("image/png"), width, height, box: box.getSize(new THREE.Vector3()).toArray() };
      } finally { studio.camera = prev; studio.dirty = true; renderScreen(); }
    } finally { for (const x of vis) x.o.node.visible = x.v; STUDIO.time = oldTime; applyAllAnimations(oldTime); studio.dirty = true; renderScreen(); }
  },
  svgFor: (id) => byId(id)?.svgText || null,
  setVisible: (id, visible) => { const e = byId(id); if (!e) return false; e.visible = !!visible; e.node.visible = !!visible; studio.dirty = true; return true; },
  lightScreenPosition: (id) => {
    const def = lightDefs().find((x) => x.id === id); if (!def) return null; const r = els.canvas.getBoundingClientRect();
    const v = new THREE.Vector3(...def.position).project(studio.camera); const p = new THREE.Vector3(...(def.target || [0, 0, 0])).project(studio.camera);
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height, tx: r.left + (p.x * 0.5 + 0.5) * r.width, ty: r.top + (-p.y * 0.5 + 0.5) * r.height };
  },
  projectBox: (id) => {
    const e = byId(id); if (!e) return null; e.node.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(e.node); const r = els.canvas.getBoundingClientRect(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) { const v = new THREE.Vector3(x, y, z).project(studio.camera); const px = r.left + (v.x * 0.5 + 0.5) * r.width, py = r.top + (-v.y * 0.5 + 0.5) * r.height; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, widthRatio: (x1 - x0) / r.width, heightRatio: (y1 - y0) / r.height, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  },
  g1SetFrontCamera: (id) => {
    const e = byId(id); if (!e) return false; pausePlayback(); studio.transformControls?.detach(); STUDIO.soloLightId = null;
    for (const o of studio.objects) o.node.visible = o.id === id;
    applyAllAnimations(0); e.node.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(e.node); const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3()); const maxDim = Math.max(size.x, size.y, size.z) || 1; const half = maxDim * 0.58;
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.01, 100); cam.position.set(center.x, center.y, center.z + 10); cam.up.set(0, 1, 0); cam.lookAt(center); cam.updateProjectionMatrix();
    studio.camera = cam; STUDIO.aspect = "1:1"; syncAspectFrame(); studio.controls.enabled = false; studio.selectionBox.visible = false; studio.transformHelper.visible = false; studio._g1Front = true; studio.dirty = true; return true;
  },
  restoreObjectsVisibility: () => { for (const o of studio.objects) o.node.visible = o.visible; studio.dirty = true; return true; },
  g4Scene: () => {
    if (STUDIO.exporting) return null;
    for (const e of [...studio.objects]) disposeEntryObject(e); studio.objects = []; setSelected(null, { silent: true });
    const sphere = makeEntry({ type: "sphere", name: "金属球", source: { kind: "sphere" }, svgText: null, params: { depthPercent: 100, bevel: 0.2, smoothness: 0.5 }, materialId: "chrome", position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
    attachObject(sphere); studio._g4 = sphere.id; STUDIO.bg.mode = "pure"; STUDIO.bg.color = "#0b0c0e"; STUDIO.aspect = "view"; STUDIO.format = "png"; STUDIO.transparent = false;
    STUDIO.lighting = { preset: "custom", envIntensity: 0, exposure: 1, hemiIntensity: 0, ambientEnabled: false, lights: [{ id: "key", name: "测试面光", type: "rect", color: "#ffffff", intensity: 4.4, position: [0, 0, 4.2], target: [0, 0, 0], width: 0.45, height: 2.6, roll: 0, enabled: true }] };
    STUDIO.selectedLightId = "key"; STUDIO.selectedId = null;
    const cam = new THREE.OrthographicCamera(-2.2, 2.2, 2.2, -2.2, 0.01, 50); cam.position.set(0, 0, 9); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix(); studio.camera = cam; studio.controls.target.set(0, 0, 0); studio.controls.enabled = true;
    syncAspectFrame(); applyLighting(); updateLightEditor(); renderAll();
    return { sphereId: sphere.id, camera: "ortho-4.4" };
  },
  setLightDef: (id, patch) => { const d = lightDefs().find((x) => x.id === id); if (!d) return false; Object.assign(d, patch); if (patch.target) d.target = [...patch.target]; if (patch.position) d.position = [...patch.position]; applyLighting(); updateLightEditor(); return true; },
  setLightingSettings: (patch) => { Object.assign(STUDIO.lighting, patch); applyLighting(); updateLightEditor(); return true; },
  setGeometryParams: (id, patch) => { const e = byId(id); if (!e) return false; return rebuildGeometry(e, patch, { push: false }); },
  setObjectTransform: (id, patch) => { const e = byId(id); if (!e) return false; if (patch.position) { e.position = [...patch.position]; e.node.position.set(...e.position); } if (patch.rotation) { e.rotation = [...patch.rotation]; e.node.rotation.set(...e.rotation); } if (patch.scale) { e.scale = [...patch.scale]; e.node.scale.set(...e.scale); } studio.dirty = true; return true; },
  textSvg: (text) => makeTextSvg(text, studio.defaultFontKey).svg,
  addSvgText: (svgText, name = "fixture.svg") => {
    const guard = inspectSvg(svgText); if (!guard.ok) return { error: guard.reason || "invalid svg" };
    try { const e = makeEntry({ type: "svg", name: name.replace(/\.svg$/i, ""), source: { kind: "svg", fileName: name }, svgText, params: { depthPercent: 16, bevel: 0.5, smoothness: 0.4 }, materialId: "plastic", position: [0, 0, 0], scale: [1, 1, 1] }); attachObject(e); setSelected(e.id); renderAll(); return { id: e.id }; } catch (e) { return { error: String(e.message || e) }; }
  }
};
