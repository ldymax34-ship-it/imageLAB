/**
 * 浏览器验收策略开关。
 *
 * 仅在用户授权测试时显式开启，默认关闭。
 *   IMAGELAB_BROWSER_TESTS=on npm run smoke
 *   IMAGELAB_BROWSER_TESTS=on node scripts/capture-covers.mjs
 *
 * Node 单测与构建不受影响（npm run build / npm run test 照常）。
 */

export const OPT_IN_ENV = "IMAGELAB_BROWSER_TESTS";

export function browserTestsEnabled() {
  return process.env[OPT_IN_ENV] === "on";
}

export const DISABLED_MESSAGE = `
[浏览器测试未开启]
如本轮已获授权，请显式开启浏览器测试：
  ${OPT_IN_ENV}=on <命令>
`;

/** 未显式开启时直接退出（退出码 2，避免被误判为「测试通过」）。 */
export function requireBrowserOptIn(what) {
  if (browserTestsEnabled()) return true;
  console.error(DISABLED_MESSAGE);
  console.error(`（被拦截的入口：${what}）`);
  process.exit(2);
}
