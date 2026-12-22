#import "notist/ssg": Page;
@!Page { title: "company_crafts 表", template: "book", description: "icexiv.sqlite 的 company_crafts 部队合建工坊制作表结构、多阶段材料清单与设计图解锁信息。" }

# `company_crafts`

存放 `CompanyCraftSequence.csv` 中全部部队合建工坊制作项目（飞空艇部件、潜水艇部件、转轮台、以太转轮与部队房屋外观等），完整展开 `CompanyCraftPart` → `CompanyCraftProcess` → `CompanyCraftSupplyItem` 的多部件多阶段材料需求及 `CompanyCraftDraft` 解锁设计图。成品侧向 [`item_relations`](item_relations.md) 写入 `source:company_craft:product` 边，材料侧写入 `use:company_craft:material`（按成品汇总总需数量）与 `use:company_craft:draft`（设计图解锁素材）边。

## 表结构

```sql
CREATE TABLE company_crafts (
  id INTEGER PRIMARY KEY,
  result_item_id INTEGER NOT NULL,
  craft_type TEXT NOT NULL DEFAULT '',
  draft_category TEXT NOT NULL DEFAULT '',
  draft_id INTEGER NOT NULL DEFAULT -1,
  draft_name TEXT NOT NULL DEFAULT '',
  draft_items_json TEXT,
  parts_json TEXT NOT NULL
);

CREATE INDEX idx_company_crafts_result ON company_crafts(result_item_id, id);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `CompanyCraftSequence.#` | 部队合建序列主键 |
| `result_item_id` | `INTEGER` | `CompanyCraftSequence.ResultItem` | 成品 [`items.id`](items.md) |
| `craft_type` | `TEXT` | `CompanyCraftType.Name` | 合建部件/类型名（如 `外墙（一体型）`、`转轮台`） |
| `draft_category` | `TEXT` | `CompanyCraftDraftCategory.Name` | 制图板大类（如 `以太转轮`、`飞空艇`、`潜水艇`） |
| `draft_id` | `INTEGER` | `CompanyCraftSequence.CompanyCraftDraft` | 解锁设计图 ID（`-1` 表示无需设计图；`0` 为有效行，如 `飞空艇设计图2`） |
| `draft_name` | `TEXT` | `CompanyCraftDraft.Name` | 解锁设计图名称 |
| `draft_items_json` | `TEXT` | `CompanyCraftDraft.RequiredItem0..2` | 解锁设计图所需素材数组 `[[itemId, qty], ...]`（无需设计图时为 `NULL`） |
| `parts_json` | `TEXT` | `CompanyCraftPart` → `Process` → `SupplyItem` | 部件与阶段嵌套材料清单 `[{"type":"...","processes":[[{"item":5066,"setQty":3,"sets":3,"total":9},...],...]}]` |

## 常见查询

```sql
-- 查询某件部队合建成品的完整制作阶段与设计图
SELECT id, craft_type, draft_name, draft_items_json, parts_json
FROM company_crafts
WHERE result_item_id = 10372;

-- 查询某材料在部队合建中可制作的所有成品与总用量
SELECT ir.group_id AS product_id, ir.role, ir.qty, cc.craft_type
FROM item_relations ir
JOIN company_crafts cc ON cc.id = ir.target_id
WHERE ir.item_id = 5066 AND ir.direction = 'use' AND ir.kind = 'company_craft'
ORDER BY ir.qty DESC;
```
