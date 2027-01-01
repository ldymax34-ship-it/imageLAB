/**
 * Studio 3D V2 的纯计算部分（不依赖 DOM / WebGPU，供主程序和 Node 单测共用）。
 * 材质参数与动画姿态都是 Three.js 官方能力的最小参数映射；不在这里实现渲染算法。
 */

export const ANIMATION_TYPES = [
  { id: "none", label: "无动作" },
  { id: "rotate", label: "旋转" },
  { id: "sway", label: "轻摆" },
  { id: "breathe", label: "呼吸" }
];

export const ASPECTS = [
  { id: "view", label: "视图" },
  { id: "1:1", label: "1:1" },
  { id: "16:9", label: "16:9" },
  { id: "9:16", label: "9:16" }
];

/** 七种原材质 + 真实拉丝金属 / 磨损金属 / 织物（后三者的贴图许可见 assets/textures/SOURCES.md）。 */
export const MATERIAL_PRESETS = [
  {
    id: "glass",
    label: "透明玻璃",
    kind: "glass",
    hint: "透射 · 折射率 1.50 · 色散 0.09",
    params: { color: "#ffffff", roughness: 0.03, metalness: 0, transmission: 1, thickness: 1.2, ior: 1.5, dispersion: 0.09, envMapIntensity: 1 }
  },
  {
    id: "frosted-glass",
    label: "磨砂玻璃",
    kind: "glass",
    hint: "粗糙透射 · 柔化轮廓",
    params: { color: "#eef2f6", roughness: 0.5, metalness: 0, transmission: 1, thickness: 0.9, ior: 1.5, dispersion: 0, envMapIntensity: 1 }
  },
  {
    id: "color-glass",
    label: "彩色玻璃",
    kind: "glass",
    hint: "橙色透射 · 折射率 1.49",
    params: { color: "#ff6a2f", roughness: 0.1, metalness: 0, transmission: 1, thickness: 1.1, ior: 1.49, dispersion: 0.05, attenuationColor: "#ff5a1f", attenuationDistance: 1.2, envMapIntensity: 1 }
  },
  {
    id: "plastic",
    label: "塑料",
    kind: "opaque",
    hint: "半哑光 · 非金属",
    params: { color: "#d8d4cc", roughness: 0.38, metalness: 0, envMapIntensity: 0.78 }
  },
  {
    id: "ceramic",
    label: "陶瓷",
    kind: "opaque",
    hint: "柔和高光 · 非金属",
    params: { color: "#e7e2d9", roughness: 0.18, metalness: 0, envMapIntensity: 0.9, clearcoat: 0.24, clearcoatRoughness: 0.18 }
  },
  {
    id: "metal",
    label: "金属",
    kind: "opaque",
    hint: "金属度 1 · 粗糙 0.30",
    params: { color: "#b7bac0", roughness: 0.3, metalness: 1, envMapIntensity: 1.2 }
  },
  {
    id: "chrome",
    label: "镀铬",
    kind: "opaque",
    hint: "镜面金属 · 粗糙 0.05",
    params: { color: "#f5f7fa", roughness: 0.05, metalness: 1, envMapIntensity: 1.35 }
  },
  {
    id: "brushed",
    label: "拉丝金属",
    kind: "opaque",
    hint: "有方向的各向异性高光",
    params: { color: "#b8bdc5", roughness: 0.26, metalness: 1, anisotropy: 0.9, anisotropyRotation: 0, envMapIntensity: 1.05 }
  },
  {
    id: "worn-metal",
    label: "磨损金属",
    kind: "opaque",
    hint: "CC0 锈蚀金属 · 基色 / 粗糙 / 法线 / AO",
    params: { color: "#aeb4bc", roughness: 0.66, metalness: 0.58, envMapIntensity: 0.7, textures: "worn" }
  },
  {
    id: "fabric",
    label: "织物",
    kind: "opaque",
    hint: "CC0 织物 · 基色 / 粗糙 / 法线 / AO · sheen",
    params: { color: "#ffffff", roughness: 0.86, metalness: 0, envMapIntensity: 0.85, textures: "fabric", sheen: 0.55, sheenRoughness: 0.5, sheenColor: "#d9cfc3" }
  }
];

export const MATERIAL_BY_ID = new Map(MATERIAL_PRESETS.map((m) => [m.id, m]));

/** V3 灯光预设：完整灯组数据，预设只换光；不改变作品、相机或背景。 */
export const LIGHTING_PRESETS = [
  {
    id: "chrome-red", label: "银铬红线", envIntensity: 0.26, exposure: 1.0, hemiIntensity: 0.14, ambientEnabled: true,
    lights: [
      { id: "key", name: "主光", type: "rect", color: "#fff3e6", intensity: 12, position: [-1.05, 1.15, 4.7], target: [0, 0, 0], width: 3.6, height: 0.95, roll: -0.15, enabled: true },
      { id: "edge", name: "右条", type: "rect", color: "#e8f2ff", intensity: 8, position: [1.15, 0.15, 4.5], target: [0, 0, 0], width: 0.45, height: 2.8, roll: 0, enabled: true },
      { id: "red", name: "红线", type: "rect", color: "#e94a2e", intensity: 11, position: [0.05, -1.25, 4.55], target: [0, -0.2, 0], width: 3.8, height: 0.32, roll: 0, enabled: true }
    ]
  },
  {
    id: "soft-white", label: "柔白棚拍", envIntensity: 0.48, exposure: 1.0, hemiIntensity: 0.3, ambientEnabled: true,
    lights: [
      { id: "key", name: "柔光主灯", type: "rect", color: "#fff7ee", intensity: 9, position: [-1.05, 1.2, 4.75], target: [0, 0, 0], width: 3.2, height: 1.4, roll: 0.1, enabled: true },
      { id: "fill", name: "右侧补光", type: "rect", color: "#edf4ff", intensity: 5, position: [1.2, 0.55, 4.6], target: [0, 0, 0], width: 2.0, height: 2.1, roll: 0, enabled: true },
      { id: "top", name: "顶光", type: "rect", color: "#ffffff", intensity: 4, position: [0.2, 1.75, 4.5], target: [0, 0, 0], width: 3.0, height: 0.9, roll: 0, enabled: true }
    ]
  },
  {
    id: "hard-sculpt", label: "硬光雕塑", envIntensity: 0.16, exposure: 1.06, hemiIntensity: 0.07, ambientEnabled: true,
    lights: [
      { id: "key", name: "硬主光", type: "directional", color: "#ffffff", intensity: 3.4, position: [-1.5, 2.0, 4.6], target: [0, 0, 0], enabled: true },
      { id: "edge", name: "冷边条", type: "rect", color: "#cfe4ff", intensity: 6.5, position: [1.2, 0.6, 4.5], target: [0, 0, 0], width: 0.38, height: 2.6, roll: 0.2, enabled: true }
    ]
  },
  {
    id: "duo-rim", label: "双色轮廓", envIntensity: 0.22, exposure: 1.0, hemiIntensity: 0.1, ambientEnabled: true,
    lights: [
      { id: "key", name: "正前柔光", type: "rect", color: "#fff5ea", intensity: 6, position: [0.1, 0.6, 4.9], target: [0, 0, 0], width: 2.6, height: 1.6, roll: 0, enabled: true },
      { id: "rim-a", name: "青色轮廓", type: "rect", color: "#50c8ff", intensity: 10, position: [-1.35, 0.8, 4.2], target: [0, 0, 0], width: 0.55, height: 2.6, roll: 0, enabled: true },
      { id: "rim-b", name: "赤色轮廓", type: "rect", color: "#ff5136", intensity: 10, position: [1.35, 0.8, 4.2], target: [0, 0, 0], width: 0.55, height: 2.6, roll: 0, enabled: true }
    ]
  }
];

export function cloneLightingPreset(id) {
  const preset = LIGHTING_PRESETS.find((p) => p.id === id) || LIGHTING_PRESETS[0];
  return JSON.parse(JSON.stringify({
    preset: preset.id, envIntensity: preset.envIntensity, exposure: preset.exposure,
    hemiIntensity: preset.hemiIntensity, ambientEnabled: preset.ambientEnabled !== false,
    lights: preset.lights
  }));
}

export function clampNumber(value, min, max, fallback = min) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function animationPose(type, time, duration = 3, reverse = false) {
  const d = Math.max(0.1, Number(duration) || 3);
  const phase = (Math.max(0, Number(time) || 0) / d) * Math.PI * 2 * (reverse ? -1 : 1);
  if (type === "rotate") return { rotation: [0, phase, 0], scale: [1, 1, 1] };
  if (type === "sway") return { rotation: [Math.cos(phase) * 0.05, 0, Math.sin(phase) * 0.18], scale: [1, 1, 1] };
  if (type === "breathe") {
    const s = 1 + Math.sin(phase) * 0.06;
    return { rotation: [0, 0, 0], scale: [s, s, s] };
  }
  return { rotation: [0, 0, 0], scale: [1, 1, 1] };
}

export function exportDimensions({ aspect = "view", scale = 1, quality = "hd", viewWidth = 1024, viewHeight = 1024 } = {}) {
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  const hd = quality !== "sd";
  if (aspect === "1:1") return hd ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  if (aspect === "16:9") return hd ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
  if (aspect === "9:16") return hd ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
  const s = clampNumber(scale, 1, 2, 1);
  return { width: even(clampNumber(viewWidth, 1, 8192, 1024) * s), height: even(clampNumber(viewHeight, 1, 8192, 1024) * s) };
}

export function videoFrameCount(duration = 3, fps = 30) {
  const d = clampNumber(duration, 0.5, 12, 3);
  const f = clampNumber(fps, 12, 60, 30);
  return Math.max(1, Math.round(d * f));
}

export function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KiB`;
  return `${(v / 1024 / 1024).toFixed(2)} MiB`;
}

/** 把场景对象整理成可 JSON 序列化的快照（撤销 / 重做用，不复制顶点）。 */
export function snapshotScene(state) {
  return JSON.parse(JSON.stringify(state));
}
