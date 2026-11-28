import test from "node:test";
import assert from "node:assert/strict";
import { wrapText, layoutText, cellNoise, textureShading, WIDTH, HEIGHT } from "../tools/knit-text/engine.mjs";

test("针织排版保留中英文、显式空行和完整表情字符", () => {
  const lines = wrapText("你好世界\n\nA👩‍💻B", 2, (s) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length);
  assert.deepEqual(lines, ["你好", "世界", "", "A👩‍💻", "B"]);
});
test("240字的窄行文本自适应到画布内，不裁掉行", () => {
  const ctx = { font: "", measureText(text) { return { width: [...text].length * parseFloat(this.font.split(" ")[1]) }; } };
  const layout = layoutText(ctx, "针".repeat(240), 260, "sans-serif", "right");
  assert.ok(layout.size < 260);
  assert.equal(layout.lines.join(""), "针".repeat(240));
  assert.ok(layout.top >= 0 && layout.lines.length * layout.lineHeight <= HEIGHT - 240);
  assert.equal(layout.x, WIDTH - 80);
});
test("同一色块和种子可复现，换种子能改变分布", () => {
  const old = Array.from({ length: 100 }, (_, i) => cellNoise(i, i % 13, 16));
  assert.deepEqual(old, Array.from({ length: 100 }, (_, i) => cellNoise(i, i % 13, 16)));
  assert.ok(old.every((v) => v >= 0 && v < 1));
  assert.notDeepEqual(old, Array.from({ length: 100 }, (_, i) => cellNoise(i, i % 13, 17)));
});
test("大量显式换行也保持在画布范围，不静默丢行", () => {
  const ctx = { font: "", measureText: (text) => ({ width: text.length * 10 }) };
  const text = "字\n".repeat(120);
  const layout = layoutText(ctx, text, 164, "sans-serif", "center");
  assert.equal(layout.lines.join("\n"), text);
  assert.ok(layout.top >= 0);
});
test("关闭立体感时保持底色，法线与遮蔽实际改变着色", () => {
  const normal = Uint8ClampedArray.from([128, 128, 255, 255, 10, 200, 150, 255]);
  const ao = Uint8ClampedArray.from([255, 255, 255, 255, 20, 20, 20, 255]);
  const diffuse = new Uint8ClampedArray(8).fill(220);
  assert.deepEqual([...textureShading(normal, ao, diffuse, 0)], [1, 1]);
  const shaded = textureShading(normal, ao, diffuse, 1);
  assert.ok(shaded.every(Number.isFinite)); assert.ok(shaded[0] > shaded[1]);
});
