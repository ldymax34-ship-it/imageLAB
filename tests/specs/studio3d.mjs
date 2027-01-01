/**
 * tools/studio3d · 3D 工作台 V2 smoke
 * 真实浏览器 + 官方 Three WebGPURenderer；检查首屏、对象、材质库真实预览、文本/撤销、动效、PNG 导出。
 */
import { pngInfo } from "../harness.mjs";

export const id = "studio3d";
export const title = "3D 工作台 V2";
export const gpu = "webgpu";

export async function run({ page, base, check, downloads, sleep }) {
  await page.goto(`${base}/tools/studio3d/index.html`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => window.__studio3d?.info?.ready === true && window.__studio3d?.info?.objectCount >= 1, { timeout: 45000 });
  await sleep(1200);
  const state = () => page.evaluate(() => window.__studio3d.state);
  const info = () => page.evaluate(() => window.__studio3d.info);

  const i0 = await info(); let s = await state();
  check.ok("真实 WebGPU 后端启动并载入默认 FORM 银铬作品", i0.ready && i0.backend === "WebGPUBackend" && s.objects.length === 1 && s.objects[0].name === "FORM", JSON.stringify({ backend: i0.backend, name: s.objects[0]?.name }));
  check.ok("首屏不选中、不显示三轴，对象列表默认折叠", s.selectedId === null && !i0.transformAttached && s.objects[0].materialId === "chrome" && (await page.$eval("#object-list", (n) => n.classList.contains("is-collapsed"))), s.objects[0].materialId);

  await page.click("#add-ring"); await sleep(500); s = await state();
  check.ok("添加带孔 SVG 环：独立对象、彩色玻璃与旋转动作", s.objects.length === 2 && s.objects[1].name === "环形" && s.objects[1].materialId === "color-glass" && s.objects[1].animation.type === "rotate", s.objects.map((o) => o.name).join(","));

  await page.click("#open-materials");
  await page.waitForFunction(() => document.querySelectorAll("#material-grid .mat-card canvas").length === 10, { timeout: 15000 });
  await page.waitForFunction(() => window.__studio3d.info.thumbnails === 10, { timeout: 30000 });
  const thumbs = await page.evaluate(() => [...document.querySelectorAll("#material-grid .mat-card canvas")].map((c) => { const d = c.getContext("2d").getImageData(0, 0, 144, 144).data; let sum = 0, min = 255, max = 0; for (let i = 0; i < d.length; i += 16) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += l; min = Math.min(min, l); max = Math.max(max, l); } return { mean: sum / (d.length / 16), spread: max - min }; }));
  check.ok("材质库 10 个球由真实渲染生成（非纯色/渐变占位）", thumbs.length === 10 && thumbs.every((t) => t.spread > 30) && new Set(thumbs.map((t) => Math.round(t.mean))).size >= 5, thumbs.map((t) => Math.round(t.mean)).join(","));
  await page.evaluate(() => document.querySelector('#material-grid [data-material="worn-metal"]').click()); await sleep(350); s = await state();
  check.ok("选中穿磨损金属后只更新当前对象材质", s.objects[1].materialId === "worn-metal" && s.objects[0].materialId === "chrome", s.objects.map((o) => o.materialId).join(","));

  // 文本编辑 → 撤销（只存一份正文/轮廓；不改其它对象）
  const textId = s.objects[0].id;
  await page.evaluate((id) => window.__studio3d.select(id), textId); await sleep(200);
  await page.evaluate(() => { const el = document.querySelector("#ctx-text"); el.value = "O0 B8"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(1200); s = await state();
  check.ok("文字内容重建为 O0 B8 且环形保持", s.objects.find((o) => o.id === textId)?.name === "O0 B8" && s.objects[1].name === "环形", s.objects.map((o) => o.name).join(","));
  await page.click("#undo"); await sleep(700); s = await state();
  check.ok("撤销恢复文字与几何", s.objects.find((o) => o.id === textId)?.name === "FORM", s.objects.find((o) => o.id === textId)?.name);

  await page.evaluate(() => window.__studio3d.select(window.__studio3d.state.objects.find((o) => o.type === "svg")?.id));
  await page.evaluate(() => window.__studio3d.setAnimation("sway", 3)); await sleep(200);
  await page.click("#play-toggle"); await sleep(800); s = await state();
  check.ok("动效播放推进共享时间并暂停", s.playing === true && s.time > 0.05 && s.objects[1].animation.type === "sway", JSON.stringify({ playing: s.playing, time: +s.time.toFixed(2) }));
  await page.click("#play-toggle"); await sleep(200); s = await state();
  check.ok("暂停后停止播放", s.playing === false, String(s.time));

  await page.click("#open-export"); await sleep(250);
  await page.evaluate(() => document.querySelector('#inspector [data-export-aspect="1:1"]').click()); await sleep(700);
  await page.evaluate(() => document.querySelector('#inspector [data-format="png"]').click()); await sleep(250);
  await page.evaluate(() => { const t = document.querySelector("#export-transparent"); if (t && t.checked) t.click(); });
  await sleep(150);
  await page.evaluate(() => document.querySelector("#run-export").click());
  const file = await downloads.waitForFile({ timeoutMs: 60000, ext: ".png" });
  const pi = pngInfo(file.bytes);
  const en = await page.evaluate(() => window.__studio3d.info.lastExport);
  check.ok("PNG 导出真实 1080×1080 文件且带背景", pi.width === 1080 && pi.height === 1080 && file.size > 100000 && /PNG 已导出/.test(en), `${pi.width}×${pi.height} ${file.size} B ${en}`);
  await sleep(700);
  check.ok("全程无控制台 / 页面错误", page.errors.length === 0, page.errors.slice(0, 3).join(" | "));
}
