# IceXIV DB

最终幻想 XIV 国服资料库（[db.icexiv.top](https://db.icexiv.top)），提供物品图鉴、制作配方、NPC 商店与地图点位、任务星图与剧情剧本，以及基于 [`@icexiv/renderer` v0.3.0](https://github.com/icexiv/icexiv-renderer/releases/tag/v0.3.0) 的浏览器端 WebGPU 3D 模型预览。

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
