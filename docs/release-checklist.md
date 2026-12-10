# IceXIV DB 发布与渲染器升级前检查清单

每次升级 `@icexiv/renderer`、调整前端布局/交互或向 `main` 推送触发线上部署前，**必须逐项执行以下 5 道验证门禁**，全部绿灯后方可放行部署，杜绝静默发布空白画布或移动端布局回归。

---

## 1. Python 单测与 Bun 单测

确保数据管道、文档适配、物品路由、前端工具模块与渲染器诊断逻辑全部通过：

```sh
python3 -m unittest discover -s tests -p "test_*.py"
bun run test:unit
```

若改动了数据库结构或文档，还必须核验：

```sh
python3 scripts/prepare_documents.py
python3 -m unittest tests/test_document_assets.py
```

## 2. 静态类型检查、生产构建与产物核验

同步锁定的 SDK 资源与数据快照，以生产国内目标构建并校验 SSR 产物与静态资源完整性：

```sh
bun run check
GAME_ASSETS_SOURCE=prod bun run build:domestic
python3 scripts/check_site.py dist/domestic --domestic
```

升级 `@icexiv/renderer` 时，还需确认 `package.json`、`bun.lock` 与 `static/model-sdk/`（通过 `bun run renderer:sync` 同步）对应 Release 包的 SHA-256 严格一致，且 `src/client/preview-viewer.js` 中的 `RENDERER_RELEASE` 与之匹配。

## 3. Playwright 常规浏览器测试（桌面 + 移动端）

校验 SSR 路由、搜索、渲染设置发现、WebGPU 异常横幅交互，以及移动端视口零横向溢出与任务星图触控手势（`tests/browser/site.spec.mjs`）：

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE=$(which chromium) bun run test:browser
```

## 4. 真实 WebGPU 浏览器测试（强制门禁，不可省略）

> **注意**：CI 无头 Chromium 中仅通过 mock `navigator.gpu` 跑通 `site.spec.mjs` **无法验证真实 WGSL 着色器编译、渲染管线创建与 GPU 帧输出**，不能替代本项检查。

在具备真实 GPU / Vulkan 环境的机器上执行 `tests/browser/renderer-webgpu.spec.mjs`：

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE=$(which chromium) bun run test:webgpu
```

本门禁会使用真实 Vulkan Chromium 加载代表性物品页（`#30690` 防具、`#47470` 武器、`#708` 连体防具、`#6003` 与 `#10074` 宠物），并强制断言：

1. **0 条 `pageerror`、0 条 `console.error`**；
2. **渲染器诊断 `gpu.uncapturedErrors.length === 0`** 且无 `panics` / `deviceLoss`；
3. **真实像素验收**：排除底部 HUD 后，3D `<canvas>` 核心区域存在显著比例的非背景有效渲染像素（非 `#252c31` 纯灰空白）与正常明暗对比度；
4. **零前端错误提示**：`.gpu-error-banner` 与 `.notice` 均保持隐藏。

## 5. 部署后线上 `db.icexiv.top` 真机 / 真实 WebGPU 抽检

推送 `main` 并等待 GitHub Actions `Database website` 工作流（含 `server` 部署作业）完全绿灯后，立即对线上 `https://db.icexiv.top` 执行上线抽检：

1. **服务与页面健康**：确认 `/healthz` 与当日更新日志 `/updates/YYYY-MM-DD.html` 返回 HTTP 200；
2. **SDK 产物一致性**：拉取线上 `/model-sdk/icexiv-viewport.js` 与 `/model-sdk/icexiv_renderer_bg.wasm`，核对其 SHA-256 与本地已验证的 `static/model-sdk/` 产物逐字节一致；
3. **真实 WebGPU 渲染抽检**：使用具备真实 GPU/Vulkan 的 Chromium 访问线上 `#30690`、`#47470`、`#708`、`#6003`、`#10074`，确认 0 条 `gpu.uncapturedErrors`、无异常提示横幅，且 3D 画布核心区域存在真实模型像素并留存抽检截图；
4. **移动端真机视口抽检**：在 `390×844` 移动端视口抽检首页与任务星图页，确认 0 横向溢出且顶栏与手势交互正常。
