import { mountCategoryTabs } from "../../assets/workspace.js";
import { WIDTH, HEIGHT, PALETTES, cellNoise, layoutText, textureShading } from "./engine.mjs";
import normalUrl from "./textures/Knitwear_Normal.png";
import aoUrl from "./textures/Knitwear_Occulsion.png";
import diffuseUrl from "./textures/Knitwear_Diffuse.png";

mountCategoryTabs();
const $ = (id) => document.getElementById(id);
const canvas = $("knit-canvas"), ctx = canvas.getContext("2d", { alpha: false });
const status = $("render-status"), exportButton = $("export");
const mask = document.createElement("canvas"); mask.width = WIDTH; mask.height = HEIGHT;
const maskCtx = mask.getContext("2d", { willReadFrequently: true });
const state = { seed: 16, ready: false, renders: 0, duration: 0, coloredCells: 0 };
let maps, pending = false, current;
const makeCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function settings() {
  return { text: $("text").value, size: +$("font-size").value, stitch: +$("stitch").value,
    align: $("align").value, family: $("font").value === "serif" ? 'Georgia, "Songti SC", serif' : '"Arial Black", "PingFang SC", "Microsoft YaHei", sans-serif',
    palette: $("palette").value, yarn: $("yarn-color").value, fabric: $("fabric").value,
    relief: +$("relief").value / 100, strands: +$("strands").value, seed: state.seed };
}
function render(target, p, scale = 1) {
  target.save(); target.scale(scale, scale);
  maskCtx.clearRect(0, 0, WIDTH, HEIGHT);
  const layout = layoutText(maskCtx, p.text, p.size, p.family, p.align);
  maskCtx.textAlign = p.align; maskCtx.textBaseline = "top"; maskCtx.fillStyle = "white";
  layout.lines.forEach((line, i) => maskCtx.fillText(line, layout.x, layout.top + i * layout.lineHeight));
  const pixels = maskCtx.getImageData(0, 0, WIDTH, HEIGHT).data;
  const sw = p.stitch, sh = Math.round(sw * 1.3), cols = Math.ceil(WIDTH / sw), rows = Math.ceil(HEIGHT / sh);
  const colors = p.palette === "mono" ? [p.yarn] : PALETTES[p.palette];
  const shade = textureShading(maps[0], maps[1], maps[2], p.relief);
  const tiles = [p.fabric, ...colors].map((color) => {
    const tile = makeCanvas(96, 128), tileCtx = tile.getContext("2d"), data = tileCtx.createImageData(96, 128), channels = rgb(color);
    for (let i = 0; i < shade.length; i++) {
      for (let ch = 0; ch < 3; ch++) data.data[i * 4 + ch] = Math.min(255, channels[ch] * shade[i]);
      data.data[i * 4 + 3] = 255;
    }
    const surface = makeCanvas(96, 128), sx = surface.getContext("2d"); sx.putImageData(data, 0, 0);
    // The upstream maps supply fiber detail; these two curves supply the flat MVP's V-shaped loop.
    const loop = new Path2D("M6 -12 C2 28 24 85 48 115 M90 -12 C94 28 72 85 48 115");
    const loopMask = makeCanvas(96, 128), mx = loopMask.getContext("2d");
    mx.lineCap = "round"; mx.lineWidth = 32; mx.strokeStyle = "white"; mx.stroke(loop);
    sx.globalCompositeOperation = "destination-in"; sx.drawImage(loopMask, 0, 0);
    tileCtx.fillStyle = `rgb(${channels.map((v) => Math.round(v * (1 - 0.32 * p.relief))).join(",")})`; tileCtx.fillRect(0, 0, 96, 128);
    tileCtx.drawImage(surface, 0, 0);
    tileCtx.lineCap = "round"; tileCtx.lineWidth = 3; tileCtx.strokeStyle = `rgba(255,255,255,${0.2 * p.relief})`;
    tileCtx.stroke(new Path2D("M10 -8 C6 28 28 82 46 108 M83 -8 C87 28 68 82 50 108"));
    return tile;
  });
  const cloth = makeCanvas(sw * 4, Math.round(sh * 4));
  cloth.getContext("2d").drawImage(tiles[0], 0, 0, cloth.width, cloth.height);
  const pattern = target.createPattern(cloth, "repeat");
  pattern.setTransform(new DOMMatrix().scale(0.25));
  target.fillStyle = pattern; target.fillRect(0, 0, WIDTH, HEIGHT);
  const colored = [];
  // shortcut: a single mask sample colors a whole stitch; use coverage sampling if fine lettering is required.
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const px = Math.min(WIDTH - 1, Math.floor((x + 0.5) * sw));
    const py = Math.min(HEIGHT - 1, Math.floor((y + 0.5) * sh));
    if (pixels[(py * WIDTH + px) * 4 + 3] < 96) continue;
    const colorIndex = Math.floor(cellNoise(Math.floor(x / 5), Math.floor(y / 4), p.seed) * colors.length);
    target.drawImage(tiles[colorIndex + 1], x * sw, y * sh, sw + 0.3, sh + 0.3);
    colored.push({ x: (x + 0.5) * sw, y: (y + 0.8) * sh, color: colors[colorIndex] });
  }
  // shortcut: decorative Bézier strands, not a yarn-physics or unraveling simulation.
  for (let i = 0; i < p.strands && colored.length; i++) {
    const start = colored[Math.floor(cellNoise(i, 7, p.seed) * colored.length)];
    const dx = (cellNoise(i, 8, p.seed) - 0.5) * 340;
    const end = { x: Math.max(25, Math.min(WIDTH - 25, start.x + dx)), y: Math.min(HEIGHT - 40, start.y + 90 + cellNoise(i, 9, p.seed) * 180) };
    const curve = () => { target.beginPath(); target.moveTo(start.x, start.y); target.bezierCurveTo(start.x + dx * 0.15, end.y + 80, end.x - dx * 0.1, end.y + 60, end.x, end.y); };
    target.save(); target.lineCap = "round"; target.shadowColor = "#0006"; target.shadowBlur = 3; target.shadowOffsetY = 3;
    curve(); target.lineWidth = sw * 0.24; target.strokeStyle = start.color; target.stroke();
    target.shadowColor = "transparent"; curve(); target.lineWidth = sw * 0.065; target.strokeStyle = "#ffffff50"; target.stroke(); target.restore();
  }
  target.restore();
  return { coloredCells: colored.length, lines: layout.lines.length, fontSize: layout.size };
}
function draw() {
  if (!state.ready) return;
  const started = performance.now(); current = settings(); const info = render(ctx, current);
  Object.assign(state, info, { duration: performance.now() - started, renders: state.renders + 1 });
  status.textContent = `${info.coloredCells.toLocaleString()} 针 · ${state.duration.toFixed(0)} ms`;
  if (info.fontSize < current.size) status.textContent += ` · 字号适配至 ${info.fontSize}`;
  if (!current.text.trim()) status.textContent = "输入文字开始编织";
}
function schedule() {
  if (pending) return;
  pending = true; requestAnimationFrame(() => { pending = false; draw(); });
}
for (const id of ["text", "font", "font-size", "align", "stitch", "palette", "yarn-color", "fabric", "relief", "strands"]) {
  $(id).addEventListener("input", () => {
    const out = $(`${id}-out`); if (out) out.textContent = $(id).value + (id === "relief" ? "%" : "");
    schedule();
  });
}
$("sample-en").onclick = () => { $("text").value = "Words\nshould be\nmade of\nsomething"; schedule(); };
$("sample-zh").onclick = () => { $("text").value = "把文字\n织成\n一件小事"; schedule(); };
$("randomize").onclick = () => { state.seed++; schedule(); };
exportButton.onclick = async () => {
  if (!state.ready) return;
  exportButton.disabled = true;
  try {
    draw(); const scale = +$("export-scale").value, output = makeCanvas(WIDTH * scale, HEIGHT * scale);
    render(output.getContext("2d", { alpha: false }), current, scale);
    const blob = await new Promise((resolve) => output.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("图片生成失败，请重试。");
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `针织文字-${output.width}x${output.height}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status.textContent = `已导出 ${output.width} × ${output.height}`;
  } catch (error) { status.textContent = `导出失败：${error.message}`; }
  finally { exportButton.disabled = false; }
};
window.imagelab = { get ready() { return state.ready; }, getInfo: () => ({ ...state }), render: draw };
try {
  maps = await Promise.all([normalUrl, aoUrl, diffuseUrl].map(async (url) => {
    const image = new Image(); image.src = url; await image.decode();
    const c = makeCanvas(96, 128), x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(image, 0, 0, 96, 128); return x.getImageData(0, 0, 96, 128).data;
  }));
  await document.fonts.ready; state.ready = true; draw(); exportButton.disabled = false;
} catch { status.textContent = "针脚素材加载失败，请刷新页面重试。"; }
