/**
 * 本地文字 → SVG 轮廓路径（供现有 SVG 挤出 / 安全校验链复用）。
 *
 * 使用本地 vendored opentype.js 1.3.4（MIT）读取 TTF / OTF；字体只在当前浏览器内存中解析，
 * 不联网、不上传、不把字体文件写入导出物。生成结果只包含数值路径与固定 viewBox。
 */

import opentype from "./vendor/opentype.module.min.js";

export const TEXT_LIMITS = {
  maxChars: 32,
  maxFontBytes: 16 * 1024 * 1024,
  minSize: 48,
  maxSize: 512
};

export function normalizeText(text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function parseFont(arrayBuffer) {
  try {
    const font = opentype.parse(arrayBuffer);
    if (!font || !font.glyphs || !font.names) throw new Error("缺少字体表");
    return font;
  } catch (error) {
    throw new Error(`字体解析失败：${error && error.message ? error.message : String(error)}`);
  }
}

export function fontLabel(font, fallback = "本地字体") {
  const names = font && font.names && font.names.fullName;
  if (names && typeof names === "object") {
    return names.zh || names.en || Object.values(names).find((v) => typeof v === "string") || fallback;
  }
  return typeof names === "string" ? names : fallback;
}

/**
 * @param {string} text 用户输入（空白折叠、单行显示）
 * @param {object} font opentype.parse 返回对象
 * @param {{size?: number}} [options]
 * @returns {{svg: string, text: string, glyphCount: number, missing: string[]}}
 */
export function textToSvg(text, font, options = {}) {
  const normalized = normalizeText(text);
  if (!normalized) {
    const error = new Error("请输入文字后再生成模型。");
    error.code = "empty-text";
    throw error;
  }
  if (!font || typeof font.charToGlyph !== "function" || typeof font.getPath !== "function") {
    throw new Error("字体尚未就绪，请先选择本地字体文件。");
  }
  const chars = [...normalized];
  if (chars.length > TEXT_LIMITS.maxChars) {
    const error = new Error(`文字过长：当前 ${chars.length} 个字符，上限 ${TEXT_LIMITS.maxChars} 个。`);
    error.code = "too-long";
    throw error;
  }
  const missing = [];
  for (const ch of chars) {
    if (/\s/.test(ch)) continue;
    if (font.charToGlyph(ch).index === 0) missing.push(ch);
  }
  const uniqueMissing = [...new Set(missing)];
  if (uniqueMissing.length) {
    const error = new Error(
      `字体缺字：${uniqueMissing.join(" ")}。请换一款包含这些字形的字体，或删去缺字后再生成。`
    );
    error.code = "missing-glyph";
    error.missing = uniqueMissing;
    throw error;
  }
  const size = Math.min(TEXT_LIMITS.maxSize, Math.max(TEXT_LIMITS.minSize, Number(options.size) || 240));
  let path;
  try {
    path = font.getPath(normalized, 0, 0, size);
  } catch (error) {
    throw new Error(`文字轮廓生成失败：${error && error.message ? error.message : String(error)}`);
  }
  const box = path.getBoundingBox();
  const width = box.x2 - box.x1;
  const height = box.y2 - box.y1;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("这段文字未生成可见轮廓，请检查输入内容。");
  }
  const pad = Math.max(8, size * 0.05);
  const round = (n) => +n.toFixed(3);
  const vb = [round(box.x1 - pad), round(box.y1 - pad), round(width + pad * 2), round(height + pad * 2)];
  const d = path.toPathData(2);
  if (!d || /[<>"&]/.test(d)) {
    throw new Error("文字轮廓数据异常，未生成模型。");
  }
  // fill-rule=nonzero 保留字体轮廓的原始绕向；viewBox 与路径坐标同号，Y 轴与 SVG 一致。
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(" ")}" width="${vb[2]}" height="${vb[3]}">` +
    `<path d="${d}" fill="#111111" fill-rule="nonzero"/></svg>`;
  return { svg, text: normalized, glyphCount: chars.length, missing: [] };
}
