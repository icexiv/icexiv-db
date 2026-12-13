# AGENTS.md

本文件面向在 `icexiv-db` 仓库中工作的编码 Agent，约定必须遵守的工程纪律与核验流程。

## 1. 数据库改动必须同步更新文档（硬性要求）

`icexiv.sqlite` 是 IceXIV 生态的单一权威事实源，其文档位于 [`content/docs/database.md`](content/docs/database.md) 与 [`content/docs/database/`](content/docs/database/)。

**任何时候改动数据库相关代码，都必须同步更新对应文档，不得遗漏：**

- 触发范围：改动 `scripts/db_data/`（`schema.py`、`builder.py`、`quests.py`、`tables.py`、`routes.py` 等）或 `scripts/audit_item_routes.py` 中涉及以下任一变更：
  - 新增、删除或修改数据表、列、主键、索引或 `SCHEMA_VERSION`
  - 新增或变更 `meta` 键、`lookups.kind` 类别或其 `value_json` 结构
  - 新增或变更 `quest_links.kind`、`item_relations` 的 `direction` / `kind` / `role` / `meta_json` 结构
  - 新增、替换或修正上游 `ffxiv-datamining-cn` CSV 来源与字段映射规则（例如字段偏移、过滤条件、多态奖励分派等）
- 必须同步更新的文件：
  - 表总览与上游实体关系：[`content/docs/database.md`](content/docs/database.md)、[`content/docs/database/relationship.md`](content/docs/database/relationship.md)
  - 对应单表文档：[`content/docs/database/`](content/docs/database/) 下对应表文件
  - 若增删表文档，同步更新 [`content/docs/SUMMARY.md`](content/docs/SUMMARY.md)
- 改动后必须验证文档可编译并同步生成片段：
  - 运行 `python3 scripts/prepare_documents.py`（或 `bun run site:prepare`）以及 `python3 -m unittest tests/test_document_assets.py`

## 2. 事实与视图分离

- `icexiv.sqlite`（阶段 1，`scripts/db_data/`）只保存规范化的游戏领域事实与稳定索引，不混入前端 HTML、SVG/Canvas 布局坐标或 UI 展示文案。
- 搜索索引、筛选面板、任务星图布局坐标等视图投影由阶段 2（`scripts/prepare.py`、`scripts/quest_data.py`）从 `icexiv.sqlite` 派生到 `static/generated/`。
- `cdn/` 为线上 `https://cdn.icexiv.top/` 的 1:1 本地镜像（已 gitignore），不向 Git 提交数据库或媒体资产文件。

## 3. 更新日志规范

- **文件位置与命名**：用户可感知的改动按日期记录在 `content/docs/changelog/YYYY-MM-DD.md`（不加入 `SUMMARY.md`），同一天的多次改动合并写入同一文件并同步更新摘要。注意 `content/docs/changelog/` 由 Notist 自动编译且 [`src/lib/changelog.ts`](src/lib/changelog.ts) 强制校验文件名匹配 `YYYY-MM-DD.md`，**禁止在该目录下放置 `AGENTS.md`、`README.md` 等非日期 Markdown 文件**。
- **文件头与标题**：
  - 首行必须使用 Notist 头部 `@!(title: "YYYY-MM-DD 更新", description: "一句话概括当天核心变化。")`（`description` 用于页面 meta 与侧边栏悬浮提示）。
  - 正文从 `##` 开始，**不要写 `#` 一级标题**（[`src/pages/updates/[slug].astro`](src/pages/updates/[slug].astro) 会自动渲染日期标题）。
- **分组与子节结构**：
  - **少量或单一主题改动**（如 1–5 条）：直接按 `## 新增` / `## 改进` / `## 修复` 列出（只保留有内容的节）。
  - **多模块较大更新，或包含 `@icexiv/renderer` 渲染器版本升级**：按功能领域分 `##` 大节，避免不同模块的改动混在同一列表中。优先使用以下统一领域名称（按需选用）：
    - `## 物品图鉴`（物品详情、配方、商店、关联装备、筛选分类等）
    - `## 任务图鉴`（任务星图、副本节点、剧情剧本、前置条件等）
    - `## 3D 预览` 或 `## 3D 预览（渲染器 vX.Y.Z）`（升级渲染器时注明版本号）
    - `## 界面与体验`（全站导航、快捷搜索、地图交互、移动端适配、加载体验等）
    - `## 数据更新`（国服版本数据同步等）
  - **领域节内组织**：节内条目较少（约 1–4 条）时直接列条目，按「新增 → 改进 → 修复」排序；同一领域同时包含多类改动且条数较多时，再细分 `### 新增` / `### 改进` / `### 修复` 子节。避免为了套结构拆出只有 1 条的孤立子节，也尽量避免文章开头连续出现多层空标题（顶栏弹窗预览区限高 `9rem`）。
- **写作口径**：
  - 只写用户可感知的变化，不写内部实现细节（数据库表结构、重构、CI、底层 shader / WebGPU 管线 / buffer 术语等）。
  - 3D 预览与渲染器改动用玩家直观可见的表现描述（材质、光影、试穿、动作、加载体验及具体修复的装备/宠物/角色名）。
  - 涉及 Issue 时使用完整 GitHub 链接，例如 `（[#2](https://github.com/icexiv/icexiv-db/issues/2)）`。
- **结构示例（多模块 + 渲染器升级）**：

```markdown
@!(title: "YYYY-MM-DD 更新", description: "物品详情新增地图与商店获取途径，升级 3D 预览渲染器至 v0.2.3。")
## 物品图鉴

- 新增物品商店与地图位置展示，支持直接查看 NPC 坐标。
- 优化装备关联列表的筛选与展示。

## 3D 预览（渲染器 v0.2.3）

### 改进

- 优化模型资源加载提示与首帧显示速度。

### 修复

- 修复部分装备跨种族试穿时的显示异常（[#12](https://github.com/icexiv/icexiv-db/issues/12)）。
```

- **改动后核验**：修改或新增日志后运行 `python3 scripts/prepare_documents.py`（或 `bun run site:prepare`）刷新编译产物；若新增了最新日期日志，同步留意 [`tests/browser/site.spec.mjs`](tests/browser/site.spec.mjs) 中针对最新日志日期与预览内容的断言。

## 4. 验证与发布前门禁

本仓库使用 Nix flake / `direnv` 提供 Bun、Python 3 与 Notist 工具链（无交互 shell 下可用 `direnv exec . <cmd>`）。升级 `@icexiv/renderer`、改动前端布局/交互或向 `main` 推送部署前，按顺序通过以下门禁：

1. **单测与文档核验**
   ```sh
   python3 -m unittest discover -s tests -p "test_*.py"
   bun run test:unit
   python3 scripts/prepare_documents.py            # 改动数据库/文档/日志时必跑
   python3 -m unittest tests/test_document_assets.py
   ```
2. **类型检查与生产构建**
   ```sh
   bun run check
   GAME_ASSETS_SOURCE=prod bun run build:domestic
   python3 scripts/check_site.py dist/domestic --domestic
   ```
   升级 `@icexiv/renderer` 时确认 `package.json`、`bun.lock`、`static/model-sdk/`（`bun run renderer:sync`）与 `src/client/preview-viewer.js` 的 `RENDERER_RELEASE` 版本和 SHA-256 一致。
3. **浏览器回归测试（桌面 + 移动端）**
   ```sh
   PLAYWRIGHT_CHROMIUM_EXECUTABLE=$(which chromium) bun run test:browser
   ```
4. **真实 WebGPU 测试（渲染器或 3D 预览改动必跑）**
   无头 mock `navigator.gpu` 无法覆盖 WGSL 编译与真实帧输出；需在具备 Vulkan/GPU 的环境执行：
   ```sh
   PLAYWRIGHT_CHROMIUM_EXECUTABLE=$(which chromium) bun run test:webgpu
   ```
   校验代表性物品（`#30690`、`#47470`、`#708`、`#6003`、`#10074`）零 `pageerror`/`console.error`/`gpu.uncapturedErrors` 且 canvas 渲染出真实非背景像素。
5. **上线后抽检（`https://db.icexiv.top`）**
   确认 GitHub Actions `Database website` 绿灯后，抽检 `/healthz`、当日 `/updates/YYYY-MM-DD.html`、`/model-sdk/*` 摘要一致性、真实 WebGPU 渲染与移动端 `390×844` 零横向溢出。

- **部署与资产说明**：CI 由 [`.github/workflows/update-data.yml`](.github/workflows/update-data.yml) 从 `ffxiv-datamining-cn@exd-schema` 构建并发布 `icexiv.sqlite` 至 TOS `/data/*`；[`.github/workflows/documentation.yml`](.github/workflows/documentation.yml) 构建 SSR 发布包并经 [`ops/`](ops/) 原子切换部署。情感动作资产可用 `just export-actions /path/to/ffxiv` 与 `just import-actions /path/to/ffxiv` 复跑。
