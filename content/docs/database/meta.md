#import "notist/ssg": Page;
@!Page { title: "meta 表", template: "book", description: "icexiv.sqlite 的 meta 元数据键值表结构与键定义。" }

# `meta`

保存当前 `icexiv.sqlite` 快照的 Schema 版本、上游数据源溯源信息与子领域统计摘要。

## 表结构

```sql
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `key` | `TEXT` | `PRIMARY KEY` | 元数据键名 |
| `value` | `TEXT` | `NOT NULL` | 字符串或紧凑 JSON 值 |

## 已知键清单

| `key` | 写入阶段 | 格式 / 示例 | 说明 |
| --- | --- | --- | --- |
| `schema_version` | `db_data` | `"8"` | 数据库表结构版本号 |
| `source_kind` | `db_data` | `"datamining-cn"` | 上游数据源类型 |
| `source_commit` | `db_data` | 40 位 Git SHA | `ffxiv-datamining-cn` 提交哈希 |
| `game_version` | `db_data` | `"datamining-cn@ae29be8"` | 展示用客户端 / 数据版本号 |
| `language` | `db_data` | `"chs"` | 语言标识 |
| `source_files_json` | `db_data` | `{"Item.csv":"<sha256>",...}` | 本次构建读取的所有 CSV 文件及其 SHA-256 |
| `quest_source_json` | `db_data` | `{"count":5378,"textCount":...}` | 任务导出统计（任务总数、含流程文本数、偏移量） |
| `item_routes_source_json` | `audit_item_routes` | `{"gameVersion":...,"csvSha256":...}` | 物品分流核验输入与覆盖率摘要 |

## 主要消费者

- **Astro SSR**（`src/lib/data.ts`）：启动时一次性加载，用于页脚版本号展示、`/healthz` 返回与任务页统计。
- **文档构建**（`scripts/prepare_documents.py`）：读取 `item_routes_source_json` 生成分流核验表头部信息。
