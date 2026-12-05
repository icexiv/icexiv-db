@!(title: "lookups 表", template: "book", description: "icexiv.sqlite 的 lookups 游戏参考字典表结构与分类清单。")

# `lookups`

统一存放所有小体量游戏枚举与名称字典表，避免为大量只有 `id -> name` 的辅助表维护零散 DDL。

## 表结构

```sql
CREATE TABLE lookups (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `kind` | `TEXT` | 联合主键 | 字典类别名 |
| `id` | `TEXT` | 联合主键 | 原表键值（通常为十进制整数的字符串形式） |
| `value_json` | `TEXT` | `NOT NULL` | 紧凑 JSON 载荷 |

## 字典类别（`kind`）

| `kind` | 来源 CSV | `value_json` 结构 | 说明 |
| --- | --- | --- | --- |
| `categories` | `ItemUICategory.csv` + `scripts/categories.json` | `[name, iconId]` | 物品 UI 分类名称与图标 |
| `equip_slots` | `EquipSlotCategory.csv` | `["头部", "身体", ...]` | 装备部位组合名称列表 |
| `job_categories` | `ClassJobCategory.csv` + `ClassJob.csv` | `{"label": "所有职业", "members": ["骑士", ...]}` | 职业组显示标签与成员职业列表 |
| `stains` | `Stain.csv` | `{"name": "素雪白", "color": "#...", "shade": 1}` | 染料名称、十六进制色值与色系分组 |
| `quest_genres` | `JournalGenre.csv` | `{"name": "...", "category": 1, "icon": 61412}` | 任务细分类型、所属章节与图标 ID |
| `quest_categories` | `JournalCategory.csv` | `{"name": "...", "section": "0"}` | 任务大类与板块编号 |
| `places` | `PlaceName.csv` | `"格里达尼亚新街"` | 地名字符串 |
| `npcs` | `ENpcResident.csv` | `"缪恩"` | NPC 名称字符串 |
| `expansions` | `ExVersion.csv` | `"重生之境"` | 资料片名称字符串 |
| `beast_tribes` | `BeastTribe.csv` | `"地灵族"` | 友好部族名称字符串 |
| `festivals` | `Festival.csv` | `"红莲节"` | 季节活动名称字符串 |

## 常见查询

```sql
-- 读取全部染料表
SELECT id, value_json FROM lookups WHERE kind = 'stains';

-- 提取任务细分类型的图标 ID（供 db-assets 批量导出图标）
SELECT id, json_extract(value_json, '$.icon') AS icon_id
FROM lookups
WHERE kind = 'quest_genres';
```
