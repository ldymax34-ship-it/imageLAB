export const WIDTH = 1200;
export const HEIGHT = 1500;
export const PALETTES = {
  confetti: ["#c6a63d", "#4c89b3", "#303731", "#d17d9c", "#49a382", "#ba7054"],
  ocean: ["#224d6e", "#5388a4", "#83b5bc", "#ddd9c6"],
  warm: ["#ad453e", "#d58b65", "#d9b45d", "#795049"]
};
export function cellNoise(x, y, seed) {
  let n = Math.imul(x + 17, 374761393) ^ Math.imul(y + 31, 668265263) ^ seed;
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
}
export function wrapText(text, maxWidth, measure) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(paragraph)) {
      if (line && measure(line + segment) > maxWidth) { lines.push(line); line = ""; }
      line += segment;
    }
    lines.push(line);
  }
  return lines;
}
export function layoutText(ctx, text, requestedSize, family, align) {
  const safe = text.slice(0, 240);
  let size = requestedSize, lines;
  for (;;) {
    ctx.font = `900 ${size}px ${family}`;
    lines = wrapText(safe, WIDTH - 160, (s) => ctx.measureText(s).width);
    if (lines.length * size * 1.27 <= HEIGHT - 240 || size <= 4) break;
    size -= 2;
  }
  return { size, lines, x: align === "left" ? 80 : align === "right" ? WIDTH - 80 : WIDTH / 2,
    top: (HEIGHT - lines.length * size * 1.27) / 2, lineHeight: size * 1.27 };
}
// Material textures: CJT-Jackton/URP-Knitwear-Shader-Example @ efa6f0d, CC0.
export function textureShading(normal, ao, diffuse, relief) {
  const shade = new Float32Array(normal.length / 4);
  for (let i = 0; i < shade.length; i++) {
    const j = i * 4;
    const nx = normal[j] / 127.5 - 1, ny = normal[j + 1] / 127.5 - 1, nz = normal[j + 2] / 127.5 - 1;
    const light = Math.max(0, (-0.48 * nx + 0.58 * ny + 0.66 * nz) / (Math.hypot(nx, ny, nz) || 1));
    const material = (0.6 + 0.65 * light) * (0.6 + 0.4 * ao[j] / 255) * (0.9 + 0.1 * diffuse[j] / 255);
    shade[i] = 1 + (material - 1) * relief;
  }
  return shade;
}
