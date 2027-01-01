import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  MATERIAL_PRESETS, MATERIAL_BY_ID, LIGHTING_PRESETS, ANIMATION_TYPES, ASPECTS,
  animationPose, exportDimensions, videoFrameCount, formatBytes, cloneLightingPreset
} from "../tools/studio3d/core.js";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const pkg = JSON.parse(read("package.json"));

test("3D 工作台材质：7 原材质 + 拉丝 / 磨损金属 / 织物，id 唯一", () => {
  assert.equal(MATERIAL_PRESETS.length, 10);
  assert.equal(MATERIAL_BY_ID.size, 10);
  for (const id of ["glass", "frosted-glass", "color-glass", "plastic", "ceramic", "metal", "chrome", "brushed", "worn-metal", "fabric"]) {
    assert.ok(MATERIAL_BY_ID.has(id), `缺少材质 ${id}`);
  }
  assert.ok(MATERIAL_BY_ID.get("brushed").params.anisotropy > 0);
  assert.equal(MATERIAL_BY_ID.get("worn-metal").params.textures, "worn");
  assert.equal(MATERIAL_BY_ID.get("fabric").params.textures, "fabric");
  assert.equal(LIGHTING_PRESETS.length, 4);
  const preset = cloneLightingPreset("chrome-red");
  assert.equal(preset.lights.length, 3); assert.ok(preset.lights.every((x) => x.type === "rect" && x.width > 0 && x.height > 0));
  const copy = cloneLightingPreset("chrome-red"); copy.lights[0].intensity = 999;
  assert.notEqual(cloneLightingPreset("chrome-red").lights[0].intensity, 999);
  assert.equal(ANIMATION_TYPES.length, 4);
  assert.equal(ASPECTS.length, 4);
});

test("3D 工作台动画姿态：旋转 3 秒一圈，轻摆/呼吸正弦，反向取负", () => {
  const quarter = animationPose("rotate", 0.75, 3, false);
  assert.ok(Math.abs(quarter.rotation[1] - Math.PI / 2) < 1e-9);
  assert.deepEqual(quarter.scale, [1, 1, 1]);
  const reverse = animationPose("rotate", 0.75, 3, true);
  assert.ok(Math.abs(reverse.rotation[1] + Math.PI / 2) < 1e-9);
  assert.deepEqual(animationPose("none", 2, 3).rotation, [0, 0, 0]);
  assert.ok(Math.abs(animationPose("sway", 0.75, 3).rotation[2] - 0.18) < 1e-9);
  assert.ok(Math.abs(animationPose("breathe", 0.75, 3).scale[0] - 1.06) < 1e-9);
  assert.ok(Math.abs(animationPose("breathe", 2.25, 3).scale[0] - 0.94) < 1e-9);
  // 旋转 2π 后回到起点四元数等价姿态（回环无跳变）
  const loopEnd = animationPose("rotate", 3, 3);
  assert.ok(Math.abs(loopEnd.rotation[1] - Math.PI * 2) < 1e-9);
});

test("3D 工作台导出尺寸：固定画幅 1080/720 级，视图 1×/2× 且取偶数", () => {
  assert.deepEqual(exportDimensions({ aspect: "1:1", quality: "hd" }), { width: 1080, height: 1080 });
  assert.deepEqual(exportDimensions({ aspect: "1:1", quality: "sd" }), { width: 720, height: 720 });
  assert.deepEqual(exportDimensions({ aspect: "16:9", quality: "hd" }), { width: 1920, height: 1080 });
  assert.deepEqual(exportDimensions({ aspect: "16:9", quality: "sd" }), { width: 1280, height: 720 });
  assert.deepEqual(exportDimensions({ aspect: "9:16", quality: "hd" }), { width: 1080, height: 1920 });
  assert.deepEqual(exportDimensions({ aspect: "9:16", quality: "sd" }), { width: 720, height: 1280 });
  assert.deepEqual(exportDimensions({ aspect: "view", scale: 2, viewWidth: 1001, viewHeight: 701 }), { width: 2002, height: 1402 });
  assert.deepEqual(exportDimensions({ aspect: "view", scale: 3, viewWidth: 10, viewHeight: 10 }), { width: 20, height: 20 }, "倍率夹到 2×");
});

test("3D 工作台视频帧数：默认 3s×30fps=90，取 0..89 帧", () => {
  assert.equal(videoFrameCount(3, 30), 90);
  assert.equal(videoFrameCount(1, 30), 30);
  assert.equal(videoFrameCount(0, 30), 15, "最小时长 0.5s");
  assert.equal(videoFrameCount(99, 30), 360, "最长时间 12s");
  assert.equal(formatBytes(1024), "1.0 KiB");
});

test("3D 工作台使用官方组件与锁定依赖，入口与许可齐备", () => {
  const main = read("tools/studio3d/main.js");
  const html = read("tools/studio3d/index.html");
  const tools = read("assets/tools.js");
  assert.ok(main.includes('from "three/webgpu"'));
  assert.ok(main.includes("MeshPhysicalMaterial"));
  assert.ok(main.includes("TransformControls"));
  assert.ok(main.includes("OrbitControls"));
  assert.ok(main.includes("GLTFExporter"));
  assert.ok(main.includes("GLTFLoader"));
  assert.ok(main.includes("AnimationClip"));
  assert.ok(main.includes('import("mediabunny")'));
  assert.ok(main.includes("CanvasSource"));
  assert.ok(main.includes("compileAsync"));
  assert.ok(main.includes("RectAreaLight")); assert.ok(main.includes("RectAreaLightTexturesLib")); assert.ok(main.includes("drag"));
  assert.ok(!/https?:\/\/(?!polyhaven)/.test(main), "主程序不应运行时请求远端");
  assert.ok(html.includes("<!-- imagelab:entry -->"));
  assert.ok(html.includes("tools/studio3d") === false, "页面自身不写死首页地址");
  assert.ok(tools.includes('href: "tools/studio3d/index.html"'), "首页已有入口指向 3D 工作台");
  assert.ok(!/cdn\.|unpkg|jsdelivr/i.test(html + main), "不引入 CDN");
  assert.equal(pkg.dependencies.mediabunny, "1.66.7");
  assert.equal(pkg.dependencies.three, "0.186.1");
  assert.ok(existsSync(resolve(ROOT, "third-party-licenses/mediabunny-LICENSE.txt")));
  assert.ok(read("third-party-licenses/mediabunny-LICENSE.txt").includes("Mozilla Public License"));
  for (const f of [
    "tools/studio3d/assets/textures/fabric_pattern_05_col_01_1k.jpg",
    "tools/studio3d/assets/textures/fabric_pattern_05_rough_1k.jpg",
    "tools/studio3d/assets/textures/fabric_pattern_05_nor_gl_1k.jpg",
    "tools/studio3d/assets/textures/fabric_pattern_05_ao_1k.jpg",
    "tools/studio3d/assets/textures/rusty_metal_02_diff_1k.jpg",
    "tools/studio3d/assets/textures/rusty_metal_02_rough_1k.jpg",
    "tools/studio3d/assets/textures/rusty_metal_02_nor_gl_1k.jpg",
    "tools/studio3d/assets/textures/rusty_metal_02_ao_1k.jpg"
  ]) {
    assert.ok(existsSync(resolve(ROOT, f)) && statSync(resolve(ROOT, f)).size > 50000, `缺少贴图 ${f}`);
  }
  assert.ok(read("tools/studio3d/assets/textures/SOURCES.md").includes("CC0"));
});

test("3D 工作台导出与保存边界：PNG/GLB/MP4/WebM、透明与编辑辅助物排除", () => {
  const main = read("tools/studio3d/main.js");
  assert.ok(main.includes('"image/png"'));
  assert.ok(main.includes('"model/gltf-binary"'));
  assert.ok(main.includes("new mb.Mp4OutputFormat()"));
  assert.ok(main.includes("new mb.WebMOutputFormat()"));
  assert.ok(main.includes('getFirstEncodableVideoCodec(["avc"]'));
  assert.ok(main.includes('getFirstEncodableVideoCodec(["vp9", "vp8"]'));
  assert.ok(main.includes("transformHelper.visible = false; studio.selectionBox.visible = false;"));
  assert.ok(main.includes("onlyVisible: true"));
  assert.ok(main.includes('if (!codec)'), "不支持编码时明确报错");
  assert.ok(main.includes("GLTFLoader"));
  assert.ok(main.includes("videoFrameCount"));
});
