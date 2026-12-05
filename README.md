# IceXIV DB

最终幻想 XIV 国服物品与任务图鉴。Astro 将固定的数据快照渲染成静态 HTML；搜索、筛选、配方和模型预览按页加载。生产环境只需托管静态文件。

## 本地开发

```sh
nix develop
bun install --frozen-lockfile
bun run site:prepare
bun run dev
```

`bun run site:prepare` 会先确保本地 `cdn/data/` 完整（缺失时从 `https://cdn.icexiv.top/data/` 拉取并校验 SHA-256），再生成视图投影；想强制拉取线上最新数据时运行 `just fetch-data`。`bun run dev` 复用已有生成产物，开发服务器运行时会监听 `cdn/data/` 和手写文档的变动并刷新产物。首次启动、清理产物后，或服务器停止期间更新了快照或文档时，先运行 `bun run site:prepare`（也可用 `just prepare`）。

也可以直接使用 `package.json` 中固定的 Bun 版本、Python 3 和锁定的 Notist CLI。`nix build .#notist --out-link result-notist` 可单独安装文档编译器，也可以用 `NOTIST=/path/to/notist` 指定可执行文件。使用本地客户端资源时，另开 `just serve-cdn`，以 `GAME_ASSETS_SOURCE=local bun run dev` 启动站点。

## 构建和部署

| 目标 | 入口 | 输出 |
| --- | --- | --- |
| 本地静态站 | `bun run build` | `dist/local/`，挂载于 `/` |
| GitHub Pages 镜像 | `SITE_TARGET=pages bun run build` | `dist/pages/`，挂载于 `/icexiv-db/` |
| 国内主站 | `SITE_TARGET=domestic bun run build` | `dist/domestic/`，挂载于 `/`，含备案与统计 |

`GAME_ASSETS_SOURCE=prod bun run build:sites` 共享一次 prepare，分别生成两个发布包；未指定媒体来源时，这两个目标默认使用占位图。用 `SITE_TARGET=pages bun run preview` 可在真实子路径预览镜像。站内路由统一使用 [`src/lib/urls.ts`](src/lib/urls.ts)，保留 `items/708.html`、`quests/index.html` 和任务系列锚点；主站是两个版本的 canonical。

[发布工作流](.github/workflows/documentation.yml)在 CI 从 CDN 拉取最新 `/data/*`，构站并校验。Pages 接收静态文件，国内节点从 TOS 中转取包、校验摘要、解压并原子切换 Caddy 的站点目录。建站不访问客户端 SqPack 或媒体 CDN。关于可选的 3D SDK，见[预览资源交付](docs/preview-release.md)。

## 内容分工

- `cdn/` 是线上 `https://cdn.icexiv.top/` 的 1:1 本地镜像（整体 gitignore）：`cdn/data/` 对应 `/data/*`，`cdn/assets/` 对应 `/assets/*`。
- [`scripts/db_data/`](scripts/db_data/) 与 [`scripts/audit_item_routes.py`](scripts/audit_item_routes.py) 由[数据更新 CI](.github/workflows/update-data.yml) 运行，从 `datamining-cn` 生成 `cdn/data/`（含 `items.json`、`recipes.json`、`quests.json`、`profiles/market.json`、`db/item-routes.json` 和 `manifest.json`），再由 [`scripts/publish_data.py`](scripts/publish_data.py) 发布至 TOS `/data/*` 并触发构站；不向 Git 提交数据文件。手工维护的 `sources/reference.json` 仍留在 Git。
- [`scripts/fetch_data.py`](scripts/fetch_data.py) 按 `/data/manifest.json` 校验并按需同步 `cdn/data/`；[`scripts/prepare.py`](scripts/prepare.py) 和 [`scripts/quest_data.py`](scripts/quest_data.py) 从 `cdn/data/` 计算关系、目录和视图投影：`content/.data/` 只供构建，`static/generated/` 才发布给浏览器。
- [`src/pages/`](src/pages/) 定义路由。[构建侧 loader](src/lib/data.ts) 只在 `getStaticPaths()` 中保存 ID 与分片位置，分别缓存最近的物品/任务分片。列表、详情和任务关系都有静态 HTML；浏览器组件在 [`src/client/`](src/client/) 按需增强。
- [`content/docs/`](content/docs/) 是手写 Notist 文档。《从物品到渲染资源》使用 `builtins.book`，章节顺序、侧栏和前后章链接由 [SUMMARY.md](content/docs/SUMMARY.md) 生成。[文档适配器](scripts/prepare_documents.py)把书页、普通文章片段和相对资源交给 [Astro 文档路由](src/pages/docs/[...slug].astro)。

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

## 验证

```sh
python3 -m unittest discover -s tests
bun run test:unit
bun run check
bun run build:sites
python3 scripts/check_site.py dist/pages --base /icexiv-db/
python3 scripts/check_site.py dist/domestic --domestic
bun --bun playwright install chromium
bun run test:browser
```

已有 Chromium 的环境可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE`。浏览器测试分别将两个产物挂在对应的根路径；全量校验还会遍历任务图 JSON 中的链接以及配方/关联分片。`GAME_ASSETS_DIR` 可把 VFS 集成测试指向本地真实资产库。
