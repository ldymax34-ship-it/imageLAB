/**
 * SVG 转 3D · 本地文字轮廓自检（纯 Node，不启动浏览器）
 * 使用仓库内 OFL 字体与 vendored opentype.js；验证真实字体解析、路径生成、缺字/空输入/长度上限。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFont, fontLabel, textToSvg, normalizeText, TEXT_LIMITS } from "../tools/extrude3d/text-to-svg.js";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const fontBytes = readFileSync(resolve(ROOT, "tools/extrude3d/fonts/ZCOOLQingKeHuangYou-Regular.ttf"));
const fontBuffer = fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength);
const font = parseFont(fontBuffer);

test("内置中文字体可离线解析并给出名称", () => {
  assert.match(fontLabel(font), /ZCOOL|QingKe|站酷|黄油/i);
  assert.ok(font.glyphs.length > 1000);
  assert.ok(existsSync(resolve(ROOT, "tools/extrude3d/fonts/ZCOOLQingKeHuangYou-OFL.txt")));
  assert.ok(existsSync(resolve(ROOT, "third-party-licenses/opentype.js-LICENSE.txt")));
  assert.ok(fontBytes.length < TEXT_LIMITS.maxFontBytes);
});

test("中英文“设计 A08”生成合规 SVG 路径，含多个轮廓子路径", () => {
  const result = textToSvg(" 设计   A08 ", font);
  assert.equal(result.text, "设计 A08");
  assert.equal(result.glyphCount, 6);
  assert.match(result.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[-\d. ]+" width="[\d.]+" height="[\d.]+">/);
  assert.match(result.svg, /<path d="M[-\d. ]+/);
  assert.match(result.svg, /fill-rule="nonzero"/);
  assert.ok(!/[<>]/.test(result.svg.match(/d="([^"]+)"/)[1]), "路径数据只应包含数值命令");
  assert.ok((result.svg.match(/M/g) || []).length >= 6, "每个字符至少应有一条轮廓子路径");
});

test("含孔洞字形“回口ob”保留多个闭合子路径", () => {
  const result = textToSvg("回口ob", font);
  const subpaths = (result.svg.match(/M/g) || []).length;
  const closepaths = (result.svg.match(/Z/g) || []).length;
  assert.ok(subpaths >= 8, `回口ob 应至少 8 个子路径（含孔洞），实际 ${subpaths}`);
  assert.equal(closepaths, subpaths, "每条文字轮廓子路径都应闭合");
});

test("空输入、超长文本和缺字给出明确错误", () => {
  assert.throws(() => textToSvg("   \n\t", font), (e) => e.code === "empty-text");
  assert.throws(() => textToSvg("A".repeat(TEXT_LIMITS.maxChars + 1), font), (e) => e.code === "too-long");
  assert.throws(
    () => textToSvg("设计😀", font),
    (e) => e.code === "missing-glyph" && e.missing.includes("😀") && /缺字/.test(e.message)
  );
});

test("空白规范化保持单个空格，不改变可显示字符", () => {
  assert.equal(normalizeText("  设计\n\t A08  "), "设计 A08");
  assert.equal(textToSvg("AB", font).glyphCount, 2);
});
