/**
 * SVG 转 3D · 单工作区编排
 *
 * 左侧导入 / 几何，中央成品视口（vgpu / WebGPU），右侧材质 / 灯光 / 背景 / 输出。
 * 参数分类只切换检查器面板，不启动或停用渲染器；几何每次变更仍通过 onMesh 交给同一份网格。
 * 灰模诊断仅作兼容 / 排查视图：隐藏时停止绘制，WebGPU 不可用时自动回退并禁用成品输出。
 */

import { createModelingTab } from "./modeling.js";
import { createRenderTab } from "./render-vgpu.js";
import { mountCategoryTabs } from "../../assets/workspace.js";

const $ = (id) => document.getElementById(id);

const els = {
  panelModel: $("panel-model"),
  panelRender: $("panel-render"),
  stageModel: $("stage-model"),
  stageRender: $("stage-render"),
  diagnostic: $("render-diagnostic-view"),
  returnRender: $("model-return-render"),
  workspaceMain: $("workspace-main"),
  togglePanels: $("toggle-panels")
};

const modelingEls = {
  sample: $("sample"),
  file: $("svg-file"),
  name: $("svg-name"),
  depth: $("depth"),
  depthOut: $("depth-out"),
  bevelEnabled: $("bevel-enabled"),
  bevelThickness: $("bevel-thickness"),
  bevelThicknessOut: $("bevel-thickness-out"),
  bevelSize: $("bevel-size"),
  bevelSizeOut: $("bevel-size-out"),
  smoothness: $("smoothness"),
  smoothnessOut: $("smoothness-out"),
  textContent: $("text-content"),
  textFont: $("text-font"),
  textFontFile: $("text-font-file"),
  textFontName: $("text-font-name"),
  textApply: $("text-apply"),
  resetView: $("model-reset-view"),
  returnRender: $("model-return-render"),
  view: $("model-view"),
  canvas: $("model-canvas"),
  error: $("model-error"),
  status: $("model-status"),
  stats: $("model-stats")
};

const renderEls = {
  material: $("render-material"),
  materialSwatches: $("render-material-swatches"),
  color: $("render-color"),
  roughness: $("render-roughness"),
  roughnessOut: $("render-roughness-out"),
  metallic: $("render-metallic"),
  metallicOut: $("render-metallic-out"),
  ior: $("render-ior"),
  iorOut: $("render-ior-out"),
  optical: $("render-optical"),
  opticalOut: $("render-optical-out"),
  dispersion: $("render-dispersion"),
  dispersionOut: $("render-dispersion-out"),
  chroma: $("render-chroma"),
  chromaOut: $("render-chroma-out"),
  refraction: $("render-refraction"),
  refractionOut: $("render-refraction-out"),
  glassNote: $("render-glass-note"),
  beam: $("render-beam"),
  beamAngle: $("render-beam-angle"),
  beamAngleOut: $("render-beam-angle-out"),
  beamPosition: $("render-beam-position"),
  beamPositionOut: $("render-beam-position-out"),
  beamIntensity: $("render-beam-intensity"),
  beamIntensityOut: $("render-beam-intensity-out"),
  beamNote: $("render-beam-note"),
  lightIntensity: $("render-light-intensity"),
  lightIntensityOut: $("render-light-intensity-out"),
  lightAngle: $("render-light-angle"),
  lightAngleOut: $("render-light-angle-out"),
  envIntensity: $("render-env-intensity"),
  envIntensityOut: $("render-env-intensity-out"),
  exposure: $("render-exposure"),
  exposureOut: $("render-exposure-out"),
  bg: $("render-bg"),
  bgBlack: $("render-bg-black"),
  bgWhite: $("render-bg-white"),
  bgMode: $("render-bg-mode"),
  bgFile: $("render-bg-file"),
  bgName: $("render-bg-name"),
  bgRemove: $("render-bg-remove"),
  bgZoom: $("render-bg-zoom"),
  bgZoomOut: $("render-bg-zoom-out"),
  bgPanX: $("render-bg-pan-x"),
  bgPanXOut: $("render-bg-pan-x-out"),
  bgPanY: $("render-bg-pan-y"),
  bgPanYOut: $("render-bg-pan-y-out"),
  bgPanReset: $("render-bg-pan-reset"),
  bgPanNote: $("render-bg-pan-note"),
  transparent: $("render-transparent"),
  resetView: $("render-reset-view"),
  exportScale: $("render-export-scale"),
  exportPng: $("render-export-png"),
  hint: $("render-hint"),
  canvas: $("render-canvas"),
  status: $("render-status"),
  stats: $("render-stats")
};

function setModelError(reason) {
  if (!modelingEls.error) return;
  if (reason) {
    modelingEls.error.hidden = false;
    modelingEls.error.innerHTML = "";
    const title = document.createElement("b");
    // 只有真正来自文字建模流程的错误才叫「文字未生成」；上传含 <text> 的 SVG 仍属导入拒绝。
    title.textContent = /^(字体|文字|这段文字|请输入文字)/.test(reason) ? "文字未生成" : "导入被拒绝";
    modelingEls.error.appendChild(title);
    modelingEls.error.appendChild(document.createTextNode(reason));
  } else {
    modelingEls.error.hidden = true;
  }
}

function setModelStatus(text) {
  if (modelingEls.status) modelingEls.status.textContent = text;
}

function setRenderStatus(text) {
  if (renderEls.status) renderEls.status.textContent = text;
}

let gpuReady = false;
let viewport = "model";

function setOutputAvailable(available) {
  if (renderEls.exportPng) renderEls.exportPng.disabled = !available;
  if (renderEls.exportScale) renderEls.exportScale.disabled = !available;
  if (els.returnRender) {
    els.returnRender.disabled = !available;
    els.returnRender.title = available ? "返回 WebGPU 成品视口" : "WebGPU 不可用，暂不能返回成品视口";
  }
}

function setViewport(next) {
  const showModel = next === "model";
  viewport = showModel ? "model" : "render";
  if (els.stageModel) els.stageModel.hidden = !showModel;
  if (els.stageRender) els.stageRender.hidden = showModel;
  if (showModel) {
    render.deactivate();
    modeling.notifyVisible();
  } else {
    modeling.deactivate();
    if (gpuReady) render.activate();
  }
}

function handleRenderReady() {
  gpuReady = true;
  if (renderEls.hint) renderEls.hint.hidden = true;
  setOutputAvailable(true);
  if (viewport === "render") render.activate();
}

function handleRenderUnavailable(detail) {
  gpuReady = false;
  setOutputAvailable(false);
  setViewport("model");
  setModelStatus(detail);
}

const render = createRenderTab({
  canvas: renderEls.canvas,
  els: renderEls,
  onStatus: setRenderStatus,
  onReady: handleRenderReady,
  onUnavailable: handleRenderUnavailable
});

const modeling = createModelingTab({
  els: modelingEls,
  onMesh: (snapshot) => render.setMesh(snapshot),
  onStatus: setModelStatus,
  onError: setModelError
});

setOutputAvailable(false);

if (els.diagnostic) {
  els.diagnostic.addEventListener("click", () => setViewport("model"));
}
if (els.returnRender) {
  els.returnRender.addEventListener("click", () => {
    if (!gpuReady) return;
    setViewport("render");
  });
}

function setPanelsCollapsed(collapsed) {
  if (!els.workspaceMain || !els.togglePanels) return;
  els.workspaceMain.classList.toggle("panels-collapsed", collapsed);
  els.togglePanels.setAttribute("aria-expanded", String(!collapsed));
  els.togglePanels.textContent = collapsed ? "展开面板" : "收起面板";
}
if (els.togglePanels) {
  els.togglePanels.addEventListener("click", () => {
    setPanelsCollapsed(!els.workspaceMain.classList.contains("panels-collapsed"));
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (viewport === "model") modeling.notifyVisible();
  else if (gpuReady) render.activate();
});

// 两个检查器各自分类；分类只切换显示，不重置 SVG、几何参数、材质或相机状态。
mountCategoryTabs();

// 先让成品容器取得真实布局尺寸，再启动 WebGPU 初始化。
setViewport("render");
render.activate();

window.__extrude3d = {
  getState: () => ({ ...modeling.getState(), viewport }),
  getInfo: () => ({ viewport, modeling: modeling.getInfo(), render: render.getInfo() }),
  getMesh: () => modeling.getMeshSummary(),
  getMeshSnapshot: () => (modeling.getMeshSnapshot ? modeling.getMeshSnapshot() : null),
  setViewport,
  setPanelsCollapsed,
  modeling,
  render,
  scene: modeling.scene,
  camera: modeling.camera,
  renderer: modeling.renderer,
  mesh: modeling.mesh
};
