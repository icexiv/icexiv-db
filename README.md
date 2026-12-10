# IceXIV DB

最终幻想 XIV 国服物品与任务图鉴。Astro SSR（`@astrojs/node` standalone，由 Bun 运行）从本地只读 SQLite (`icexiv.sqlite`) 实时渲染物品、配方、关联装备与任务详情，文档与更新日志在构建期预渲染；目录搜索、筛选和 3D 模型预览在浏览器按需加载。

## 本地开发

```sh
nix develop
bun install --frozen-lockfile
bun run site:prepare
bun run dev
```

`bun run site:prepare` 会先确保本地 `cdn/data/` 完整（缺失时从 `https://cdn.icexiv.top/data/` 拉取并校验 SHA-256），再生成视图投影；想强制拉取线上最新数据时运行 `just fetch-data`。`bun run dev` 复用已有生成产物，开发服务器运行时会监听 `cdn/data/` 和手写文档的变动并刷新产物。首次启动、清理产物后，或服务器停止期间更新了快照或文档时，先运行 `bun run site:prepare`（也可用 `just prepare`）。

3D 预览依赖锁定在 `bun.lock` 的 [`@icexiv/renderer v0.2.2` Release 包](https://github.com/icexiv/icexiv-renderer/releases/tag/v0.2.2)，本地与 CI 都通过 `bun run renderer:sync` 将已安装包的 `pkg/` 同步到同源 `static/model-sdk/`；`site:prepare` 已包含这一步。渲染设置面板直接读取 SDK 的 `getRenderCapabilities()` schema，并通过 `setRenderSetting()` 应用，不在 DB 中重复维护选项或默认值。

也可以直接使用 `package.json` 中固定的 Bun 版本、Python 3 和锁定的 Notist CLI。`nix build .#notist --out-link result-notist` 可单独安装文档编译器，也可以用 `NOTIST=/path/to/notist` 指定可执行文件。使用本地客户端资源时，另开 `just serve-cdn`，以 `GAME_ASSETS_SOURCE=local bun run dev` 启动站点。

### 本地实验：任务星图

`bun run dev` 后访问 `/labs/quest-atlas.html`，或从本地任务目录底部进入。实验页以二维矩阵组织全部任务：纵向按资料片版本自上而下分区，横向按系列任务类型分列（主线剧情、编年史、职业与职能、支线故事、友好部族、活动与其他），并基于真实前置关系将主线与多任务剧情家族排布为分叉—平行轨道—汇合图，保留 AND / OR 汇合与互斥语义。图形数据由 `scripts/quest_data.py` 从权威 SQLite 快照派生到 `static/generated/quests-*/graph.json`；国内构建不在任务目录展示该入口。

## 构建和部署

| 目标 | 入口 | 输出 |
| --- | --- | --- |
| 本地 SSR 构建 | `bun run build` | `dist/local/{server,client,data}` |
| 国内主站（生产） | `bun run build:domestic` | `dist/domestic/{server,client,data}`，含备案与统计 |

`GAME_ASSETS_SOURCE=prod bun run build:domestic` 产出完整的自包含发布包（`server/entry.mjs`、`client/` 静态与预渲染产物、`data/icexiv.sqlite` 与 `data/documents.json`）；未指定媒体来源时默认使用占位图。站内路由统一使用 [`src/lib/urls.ts`](src/lib/urls.ts)，保留 `items/708.html`、`quests/index.html` 和任务系列锚点，并由 [`src/middleware.ts`](src/middleware.ts) 兼容无 `.html` 后缀访问（301 跳转至规范路径）。

[发布工作流](.github/workflows/documentation.yml)在 CI 从 CDN 拉取最新 `/data/*`，构建并校验 SSR 产物，打包上传至 TOS 中转；国内节点通过 [`ops/deploy-db-site.sh`](ops/deploy-db-site.sh) 取包、校验摘要、解压并原子切换 `/srv/db.icexiv.top/current`，重启 [`ops/icexiv-db.service`](ops/icexiv-db.service) 后探测 `/healthz`（失败自动回滚），静态资源由 [`ops/db.caddy`](ops/db.caddy) 直接托管。建站不访问客户端 SqPack 或媒体 CDN。

## 内容分工

- `cdn/` 是线上 `https://cdn.icexiv.top/` 的 1:1 本地镜像（整体 gitignore）：`cdn/data/` 对应 `/data/*`，`cdn/assets/` 对应 `/assets/*`。
- [`scripts/db_data/`](scripts/db_data/) 与 [`scripts/audit_item_routes.py`](scripts/audit_item_routes.py) 由[数据更新 CI](.github/workflows/update-data.yml) 运行，从 `datamining-cn` 与 `sources/reference.json` 直接构建**单一权威数据库 `cdn/data/icexiv.sqlite`**、供 `market.icexiv.top` 直连的 `cdn/data/profiles/market.json` 以及 `manifest.json`，再由 [`scripts/publish_data.py`](scripts/publish_data.py) 发布至 TOS `/data/*` 并触发构站；不向 Git 提交数据文件。完整表结构设计见 [`content/docs/database.md`](content/docs/database.md)。
- [`scripts/fetch_data.py`](scripts/fetch_data.py) 按 `/data/manifest.json` 校验并按需同步 `cdn/data/icexiv.sqlite`；[`scripts/prepare.py`](scripts/prepare.py) 与 [`scripts/quest_data.py`](scripts/quest_data.py) 从 `cdn/data/icexiv.sqlite` 仅派生前端目录搜索索引 `static/generated/`（不重复建库）。
- 情感动作资产由 [`scripts/export_action_assets.py`](scripts/export_action_assets.py) 调用 Renderer 的 `icexiv-action` 从 SQLite 配方导出到 `sources/actions/`，再由 `db-assets import-actions` 将 `_actions/*.json` 和所需 PAP、骨架、道具及特效并入 VFS。可用 `just export-actions /path/to/ffxiv` 与 `just import-actions /path/to/ffxiv` 复跑；不再依赖已下线的 `ItemAction.Data[2]` 旧导出器。
- [`src/pages/`](src/pages/) 定义路由。[`src/lib/data.ts`](src/lib/data.ts) 通过 [`src/lib/sqlite.ts`](src/lib/sqlite.ts)（同时兼容 `bun:sqlite` 与 Node 24 `node:sqlite`）直接查询 `icexiv.sqlite` 渲染列表、物品、配方、关联装备与任务详情；长配方用途列表由 `/api/items/[id]/recipes.json` 服务端分页；手写文档与更新日志通过 `prerender = true` 在构建期预渲染。
- [`content/docs/`](content/docs/) 是手写 Notist 文档，包含《从物品到渲染资源》与《数据库表设计》两大章节，章节顺序、侧栏和前后章链接由 [SUMMARY.md](content/docs/SUMMARY.md) 生成。[文档适配器](scripts/prepare_documents.py)从 `cdn/data/icexiv.sqlite` 导出分流核验表并把书页、普通文章片段和相对资源交给 [Astro 文档路由](src/pages/docs/[...slug].astro)。

### 更新日志

在 [`content/docs/changelog/`](content/docs/changelog/) 按日期维护 `YYYY-MM-DD.md`，同一天的变化都写进对应文件。文件使用普通 Notist 文章模板，不加入书籍的 `SUMMARY.md`；Astro 会为每天生成 `/updates/YYYY-MM-DD.html` 详情页，并从最新文件计算顶栏的更新日期。顶栏「更新」按钮打开多篇日志的可滚动列表，每篇直接展示内容预览，超出高度时截断并提供「阅读全文」；详情页左侧用日期侧边栏切换各天日志。无 JavaScript 时，顶栏按钮直接进入最新详情页。

内容只写用户能感知的变化，按 `新增`、`改进`、`修复` 等分节，不展开内部实现细节。修复条目必须写清具体对象和症状；有物品名就写物品名，不要只写「部分物品」或「部分资源」。涉及 GitHub Issue 时使用完整链接；只修了一部分时，要明确写出已修复内容和仍在处理的问题。正文不需要一级标题，页面标题由日期生成。

```notist
@!(title: "2026-12-05 更新", description: "修复多玛金鱼儿动作缺失，并部分修复雷克兰德御敌兜帽试穿。")
## 修复

- 修复「多玛金鱼儿」动作缺失的问题（[#2](https://github.com/icexiv/icexiv-db/issues/2)）。
- 部分修复「雷克兰德御敌兜帽」无法试穿的问题；试穿时与头部模型重叠的问题仍在处理（[#5](https://github.com/icexiv/icexiv-db/issues/5)、[#7](https://github.com/icexiv/icexiv-db/issues/7)）。
```

涉及 GitHub Issue 时使用完整链接，例如 `[#123](https://github.com/icexiv/icexiv-db/issues/123)`，不要只写 Issue 编号。

### Notist 的 Vite 接入点

当前无需 Notist Vite 插件。将来可以让显式的 `.md?notist` 导入返回同一份构建侧片段；对 `.not` 库则明确导出的函数、props 和 slots。插件应把 `.not` 导入、`read_json`、组件 JS/CSS 和图片登记为传递依赖，由 Vite 处理监听、重编译和资源 URL。组件注册只在浏览器运行，无交互内容直接输出 HTML。这样可以替换文档适配器，同时保留游戏数据的 loader、公开 URL 和无 JS 正文。

## 验证与发布前测试规范

完整发布与渲染器升级检查清单见 [`docs/release-checklist.md`](docs/release-checklist.md)。每次升级渲染器或推送部署前必须按顺序通过以下门禁：

1. **Python 与 Bun 单测**
   ```sh
   python3 -m unittest discover -s tests -p "test_*.py"
   bun run test:unit
   ```
2. **类型检查、生产构建与产物校验**
   ```sh
   bun run check
   GAME_ASSETS_SOURCE=prod bun run build:domestic
   python3 scripts/check_site.py dist/domestic --domestic
   ```
3. **Playwright 浏览器测试（含桌面与移动端零溢出 / 任务星图手势 `site.spec.mjs`）**
   ```sh
   bun --bun playwright install chromium
   bun run test:browser
   ```
4. **真实 WebGPU 浏览器测试（强制门禁，`renderer-webgpu.spec.mjs`）**
   ```sh
   PLAYWRIGHT_CHROMIUM_EXECUTABLE=$(which chromium) bun run test:webgpu
   ```
   使用真实 GPU / Vulkan Chromium 加载 `#30690`、`#47470`、`#708`、`#6003` 等代表性物品页，强制校验 `gpu.uncapturedErrors.length === 0`、0 条控制台/页面报错、无错误横幅且 3D canvas 核心区域渲染出真实非背景像素（**无头浏览器 mock `navigator.gpu` 无法替代本项检查**）。
5. **部署后线上抽检（`https://db.icexiv.top`）**
   确认 GitHub Actions 部署工作流绿灯后，核对线上 `/model-sdk/*` 文件 SHA-256 与本次 Release 逐字节一致，并用真实 WebGPU Chromium 抽检代表性物品的真实渲染像素与 0 报错，同时抽检移动端视口零横向溢出。

已有 Chromium 的环境可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`。`check_site.py` 与 Playwright 浏览器测试都会实际拉起独立的 Bun SSR 服务进行端到端校验。`GAME_ASSETS_DIR` 可把 VFS 集成测试指向本地真实资产库。
