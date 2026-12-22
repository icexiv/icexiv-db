# IceXIV DB

最终幻想 XIV 国服资料库（[db.icexiv.top](https://db.icexiv.top)），提供物品图鉴、制作配方、NPC 商店与地图点位、任务星图与剧情剧本，以及基于 [`@icexiv/renderer` v0.4.2](https://github.com/icexiv/icexiv-renderer/releases/tag/v0.4.2) 的浏览器端 WebGPU 3D 模型预览。

## 架构概览

- **单一权威事实源**：`scripts/db_data/` 从国服解包表 [`ffxiv-datamining-cn`](https://github.com/thewakingsands/ffxiv-datamining-cn)（`exd-schema` 分支）构建只读 SQLite 数据库 `icexiv.sqlite`，并同步导出 `profiles/market.json` 供 [IceXIV Market](https://market.icexiv.top) 使用。
- **Astro SSR + 按需前端视图**：服务端通过 `src/lib/data.ts` 直读只读 `icexiv.sqlite` 渲染详情页与分页 API；目录搜索索引与任务星图坐标由 `scripts/prepare.py` 派生到 `static/generated/` 供浏览器按需加载。
- **公开技术文档**：[`content/docs/`](content/docs/) 使用 Notist 编写并随站发布于 `/docs/*`，包含：
  - [从物品到渲染资源](content/docs/renderer.md)（物品分流核验、人物外观与资源依赖）
  - [数据库表设计](content/docs/database.md)（`icexiv.sqlite` 表结构与 [上游 CSV 实体关系](content/docs/database/relationship.md)）
  - [更新日志](content/docs/changelog/)（随站发布于 `/updates/*`）

## 本地开发

需要 Nix flake（或对应版本的 Bun、Python 3 与 Notist）：

```sh
nix develop
bun install --frozen-lockfile
bun run site:prepare   # 拉取最新数据快照、同步渲染器 SDK、生成搜索索引并编译文档
bun run dev
```

使用本地游戏资产 CDN 时，另开 `just serve-cdn` 并以 `GAME_ASSETS_SOURCE=local bun run dev` 启动。

`bun run dev` 内置仅在开发服务器生效的 `/_report/renderer` 中间件（不会打包进生产构建）：若本机已启动 `just issue-reporter --dry-run`（或配置 `DEV_REPORT_UPSTREAM`）会自动转发；否则默认将上报诊断 JSON、Markdown 与附图保存到 `.reports/<id>/`（已 gitignore），并在弹窗提供一键复制 Markdown 与预填 GitHub Issue 链接。需要直连 GitHub 创建 Issue 时可显式设置 `DEV_REPORT_MODE=github`（自动读取 `GITHUB_TOKEN` 或 `gh auth token`）。

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `scripts/db_data/` | 阶段 1 数据管道：上游 CSV 解析、SQLite 建库与市场表导出 |
| `scripts/` | 阶段 2 视图投影、文档编译与数据拉取脚本 |
| `src/` | Astro SSR 页面、组件、API 路由与客户端交互脚本 |
| `content/docs/` | 站点公开文档与每日更新日志（Notist 源码） |
| `ops/` | 线上服务端部署脚本、Caddy 与 systemd 配置 |
| `tests/` | Python 数据单测、Bun 单测与 Playwright / WebGPU 浏览器测试 |
| `cdn/` | 线上 `cdn.icexiv.top` 的本地镜像（已 gitignore） |

开发纪律、文档同步要求与发布前验证门禁见 [`AGENTS.md`](AGENTS.md)。

## 国内站访问统计与发布

`bun run build:domestic` 构建的 SSR 页面和预渲染页面共用 [publication.ts](src/lib/publication.ts)，每页只加载一次同源脚本 `/_analytics/tracker.js`。脚本由独立 Analytics 服务按 Host 提供，不固定内容哈希，也不随站点发布。默认本地构建和开发模式不插入脚本。本站只有 `local` 和 `domestic` 两个构建目标，仅在 `db.icexiv.top` 的源站配置采集反代。

源站维护 Caddy、访问日志和服务配置。[反代示例](ops/db.caddy) 假设 Caddy 直接接收客户端连接，将 `GET /_analytics/tracker.js` 和 `POST /_analytics/events` 原路径转发到本机 Analytics，保留 Host 和 Origin，覆盖 X-Real-IP。其他采集路径返回 404。上线前先切换源站反代，避免移除静态脚本后采集中断。

[发布工作流](.github/workflows/documentation.yml) 运行 `python3 scripts/check_site.py dist/domestic --domestic` 后仅打包 `dist/domestic/`。检查覆盖脚本属性、数量和静态目录。源站单独安装的 [部署脚本](ops/deploy-db-site.sh) 在切换前也会拒绝含 `client/_analytics` 的包。站点发布不会安装该脚本或改写 Caddy。

部署成功后，源站还在 `/srv/db.icexiv.top/data/<schema_version>/icexiv.sqlite` 为本机服务保留每个兼容版本的最新只读快照。初始化、核验和退役步骤见[快照运维说明](ops/snapshots.md)。
