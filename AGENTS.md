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
  - 表总览与数据流：[`content/docs/database.md`](content/docs/database.md)
  - 对应单表文档：[`content/docs/database/`](content/docs/database/) 下的 `meta.md`、`lookups.md`、`items.md`、`recipes.md`、`item_relations.md`、`gear_groups.md`、`quests.md`、`quest_links.md`、`quest_series.md`、`item_routes.md`
  - 若增删表文档，同步更新 [`content/docs/SUMMARY.md`](content/docs/SUMMARY.md)
- 改动后必须验证文档可编译并同步生成片段：
  - 运行 `python3 scripts/prepare_documents.py`（或 `bun run site:prepare`）以及 `python3 -m unittest tests/test_document_assets.py`

## 2. 事实与视图分离

- `icexiv.sqlite`（阶段 1，`scripts/db_data/`）只保存规范化的游戏领域事实与稳定索引，不混入前端 HTML、SVG/Canvas 布局坐标或 UI 展示文案。
- 搜索索引、筛选面板、任务星图布局坐标等视图投影由阶段 2（`scripts/prepare.py`、`scripts/quest_data.py`）从 `icexiv.sqlite` 派生到 `static/generated/`。
- `cdn/` 为线上 `https://cdn.icexiv.top/` 的 1:1 本地镜像（已 gitignore），不向 Git 提交数据库或媒体资产文件。

## 3. 更新日志规范

- 用户可感知的改动按日期记录在 `content/docs/changelog/YYYY-MM-DD.md`（不加入 `SUMMARY.md`），只写用户可见的 `新增` / `改进` / `修复`，不写内部实现细节；涉及 Issue 使用完整 GitHub 链接。

## 4. 常用开发与验证命令

本仓库使用 Nix flake / `direnv` 提供 Bun、Python 3 与 Notist 工具链（无交互 shell 下可用 `direnv exec . <cmd>`）：

```sh
python3 -m unittest discover -s tests -p "test_*.py"
bun run test:unit
bun run check
bun run site:prepare
bun run build:domestic
python3 scripts/check_site.py dist/domestic --domestic
PLAYWRIGHT_CHROMIUM_EXECUTABLE=$(which chromium) bun run test:browser
```
