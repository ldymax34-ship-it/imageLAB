// 渲染页签的最终合成：把模型（color_tex / sceneTarget）合成到背景（bg_tex / backgroundTarget）之上，
// 再做线性 HDR → 曝光 → ACES → sRGB，并保留 alpha。
//
// 为什么在这里合成而不是把背景画进带深度的 sceneTarget：背景是 fragment-only 的 effect()，
// vgpu 官方内置全屏顶点输出 z=0；若写进 sceneTarget 的深度，会把之后绘制的模型挡在深度测试外。
// 因此背景单独渲染到不带深度的 backgroundTarget（同时作为玻璃折射环境），present 再按
// 「模型 over 背景」合成。sceneTarget 中模型片元是直通线性色、alpha=1；清屏处 alpha=0。
//
// 输出预乘 alpha（与 WebGPU canvas 的 premultiplied 约定一致）；
// 导出 PNG 时在 JS 侧反预乘回直通 alpha。
//
// 色散光束（可选）：`beam_tex` 是 prism 光束通道的 HDR 结果，`bloom_tex` 是它的上游 bloom。
// 光束只在模型轮廓之外直接叠加——轮廓之内由正面玻璃的透射项按原始屏幕位置采样同一张
// `beam_tex`（见 glass.wgsl），避免把光路"贴"在前表面上。`scene_alpha` 是模型覆盖度。
// 光束关闭时绑定黑色 1×1 贴图与 0 强度，合成结果与未接入光束时逐像素一致。

import { tonemap_aces, linear_to_srgb } from "./common.wgsl";

struct Present {
  exposure: f32,
  bloom_strength: f32,
  transparent: f32,
  exact_bg: f32,
};

@group(0) @binding(0) var<uniform> present: Present;
@group(0) @binding(1) var color_tex: texture_2d<f32>;
@group(0) @binding(2) var color_samp: sampler;
@group(0) @binding(3) var bg_tex: texture_2d<f32>;
@group(0) @binding(4) var bg_samp: sampler;
@group(0) @binding(5) var beam_tex: texture_2d<f32>;
@group(0) @binding(6) var bloom_tex: texture_2d<f32>;

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let scene = textureSampleLevel(color_tex, color_samp, uv, 0.0);
  let bg = textureSampleLevel(bg_tex, bg_samp, uv, 0.0);
  // sceneTarget 开启 4× MSAA：解析后的 RGB 已乘覆盖率，alpha 即边缘覆盖率。
  let scene_alpha = clamp(scene.a, 0.0, 1.0);
  let scene_straight = scene.rgb / max(scene_alpha, 0.0001);
  // 光束只在模型轮廓之外直接叠加；轮廓内由正面玻璃的透射项负责（避免盖在正面片元上）。
  let beam = max(
    (textureSampleLevel(beam_tex, bg_samp, uv, 0.0).rgb
      + textureSampleLevel(bloom_tex, bg_samp, uv, 0.0).rgb * max(present.bloom_strength, 0.0))
      * (1.0 - scene_alpha),
    vec3f(0.0),
  );

  let beam_alpha = clamp(max(max(beam.r, beam.g), beam.b), 0.0, 1.0);
  if (beam_alpha <= 0.0001) {
    // 无光束时背景与模型分开色调映射再在显示空间合成：纯色 / 图片背景保持原色（纯白导出即 #ffffff），
    // 模型边缘按 MSAA 覆盖率合成，不会因「整帧 ACES」把背景压灰或出现灰边。
    let bg_linear = clamp(bg.rgb, vec3f(0.0), vec3f(1.0));
    let bg_mapped = linear_to_srgb(
      select(tonemap_aces(bg_linear * present.exposure), bg_linear, present.exact_bg > 0.5)
    );
    let bg_alpha = select(clamp(bg.a, 0.0, 1.0), 0.0, present.transparent > 0.5);
    let model_mapped = linear_to_srgb(tonemap_aces(scene_straight * present.exposure));
    let out_alpha = clamp(scene_alpha + bg_alpha * (1.0 - scene_alpha), 0.0, 1.0);
    let out_rgb = model_mapped * scene_alpha + bg_mapped * bg_alpha * (1.0 - scene_alpha);
    return vec4f(out_rgb, out_alpha);
  }

  // 有光束时按整帧 HDR 合成再统一曝光 / 色调映射。
  let bg_alpha = select(clamp(bg.a, 0.0, 1.0), 0.0, present.transparent > 0.5);
  let lit_alpha = clamp(max(scene_alpha, beam_alpha), 0.0, 1.0);
  let premultiplied = scene.rgb + beam + bg.rgb * bg_alpha * (1.0 - lit_alpha);
  let alpha = clamp(lit_alpha + bg_alpha * (1.0 - lit_alpha), 0.0, 1.0);
  let straight = premultiplied / max(alpha, 0.0001);
  let mapped = linear_to_srgb(tonemap_aces(straight * present.exposure));
  if (present.exact_bg > 0.5 && present.transparent < 0.5) {
    // 纯色 / 图片不透明背景 + 光束：背景保持原色，模型与光束各自映射后叠加；
    // 避免给光束尾部做整帧 ACES 时把纯白背景压成约 232 灰。亮背景上的加法光按显示空间自然饱和。
    let bg_linear = clamp(bg.rgb, vec3f(0.0), vec3f(1.0));
    let bg_mapped = linear_to_srgb(bg_linear);
    let model_mapped = linear_to_srgb(tonemap_aces(scene_straight * present.exposure));
    let beam_mapped = linear_to_srgb(tonemap_aces(beam * present.exposure));
    let bg_alpha_exact = clamp(bg.a, 0.0, 1.0);
    let out_alpha = clamp(scene_alpha + bg_alpha_exact * (1.0 - scene_alpha), 0.0, 1.0);
    let out_rgb = model_mapped * scene_alpha
      + (bg_mapped + beam_mapped) * bg_alpha_exact * (1.0 - scene_alpha);
    return vec4f(out_rgb, out_alpha);
  }
  return vec4f(mapped * alpha, alpha);
}
