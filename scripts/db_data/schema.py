"""Canonical IceXIV SQLite schema (v9) and atomic database writer."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sqlite3
import tempfile

DB_SCHEMA_VERSION = 9

SCHEMA_SQL = """
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE lookups (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;

CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  icon INTEGER NOT NULL,
  category INTEGER NOT NULL,
  search_category INTEGER NOT NULL,
  equip_level INTEGER NOT NULL,
  rarity INTEGER NOT NULL,
  stack_size INTEGER NOT NULL,
  is_unique INTEGER NOT NULL,
  untradable INTEGER NOT NULL,
  hq INTEGER NOT NULL,
  price_mid INTEGER NOT NULL DEFAULT 0,
  price_low INTEGER NOT NULL DEFAULT 0,
  dye_count INTEGER NOT NULL DEFAULT 0,
  item_level INTEGER,
  equip_slot INTEGER,
  job_category INTEGER,
  patch TEXT NOT NULL DEFAULT '未归档',
  unlock TEXT,
  orchestrion TEXT,
  consumable_json TEXT,
  portrait_json TEXT,
  preview_json TEXT
);

CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,
  result_item_id INTEGER NOT NULL,
  craft TEXT NOT NULL,
  yield_count INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  stars INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_recipes_result ON recipes(result_item_id, id);

CREATE TABLE item_relations (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL,
  direction TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 0,
  hq INTEGER NOT NULL DEFAULT 0,
  group_id INTEGER,
  pos INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT
);
CREATE INDEX idx_item_rel_forward
  ON item_relations(item_id, direction, kind, group_id, pos, target_id);
CREATE INDEX idx_item_rel_reverse
  ON item_relations(kind, target_id, direction, pos);

CREATE TABLE gear_groups (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL
);

CREATE TABLE gear_group_members (
  group_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  is_member INTEGER NOT NULL DEFAULT 1,
  member_pos INTEGER NOT NULL DEFAULT 0,
  item_pos INTEGER,
  PRIMARY KEY (group_id, item_id)
) WITHOUT ROWID;
CREATE INDEX idx_gear_group_members_order
  ON gear_group_members(group_id, is_member, member_pos);
CREATE INDEX idx_gear_group_members_item
  ON gear_group_members(item_id, item_pos, group_id)
  WHERE item_pos IS NOT NULL;

CREATE TABLE quests (
  id INTEGER PRIMARY KEY,
  story_rank INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  level2 INTEGER NOT NULL DEFAULT 0,
  expansion INTEGER NOT NULL DEFAULT 0,
  section TEXT NOT NULL,
  category INTEGER NOT NULL DEFAULT 0,
  genre INTEGER NOT NULL DEFAULT 0,
  place INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  event_icon INTEGER NOT NULL DEFAULT 0,
  icon INTEGER NOT NULL DEFAULT 0,
  repeatable INTEGER NOT NULL DEFAULT 0,
  issuer INTEGER NOT NULL DEFAULT 0,
  target INTEGER NOT NULL DEFAULT 0,
  beast INTEGER NOT NULL DEFAULT 0,
  festival INTEGER NOT NULL DEFAULT 0,
  redo_chapter INTEGER NOT NULL DEFAULT 0,
  prev_join INTEGER NOT NULL DEFAULT 0,
  series_slug TEXT NOT NULL,
  series_index INTEGER NOT NULL DEFAULT 0,
  series_total INTEGER NOT NULL DEFAULT 1,
  rewards_json TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  todos_json TEXT NOT NULL DEFAULT '[]',
  requirements_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_quests_series ON quests(series_slug, series_index);

CREATE TABLE quest_dialogues (
  quest_id INTEGER PRIMARY KEY,
  lines_json TEXT NOT NULL
);

CREATE TABLE quest_links (
  quest_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  pos INTEGER NOT NULL,
  target_quest_id INTEGER NOT NULL,
  PRIMARY KEY (quest_id, kind, pos)
) WITHOUT ROWID;
CREATE INDEX idx_quest_links_target ON quest_links(kind, target_quest_id, quest_id);

CREATE TABLE quest_series (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  section TEXT NOT NULL,
  total INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE duties (
  id INTEGER PRIMARY KEY,
  content_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  content_type INTEGER NOT NULL DEFAULT 0,
  type_name TEXT NOT NULL DEFAULT '',
  expansion INTEGER NOT NULL DEFAULT 0,
  level_req INTEGER NOT NULL DEFAULT 0,
  level_sync INTEGER NOT NULL DEFAULT 0,
  ilvl_req INTEGER NOT NULL DEFAULT 0,
  ilvl_sync INTEGER NOT NULL DEFAULT 0,
  image INTEGER NOT NULL DEFAULT 0,
  req_duty_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE quest_duties (
  quest_id INTEGER NOT NULL,
  duty_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (quest_id, duty_id, role)
) WITHOUT ROWID;
CREATE INDEX idx_quest_duties_duty ON quest_duties(duty_id, role, quest_id);

CREATE TABLE quest_battles (
  quest_id INTEGER NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  battle_id INTEGER NOT NULL,
  content_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  level_req INTEGER NOT NULL DEFAULT 0,
  level_sync INTEGER NOT NULL DEFAULT 0,
  time_limit INTEGER NOT NULL DEFAULT 0,
  scene INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (quest_id, pos)
) WITHOUT ROWID;

CREATE TABLE shops (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  unlock_quest INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT
);

CREATE TABLE shop_npcs (
  shop_id INTEGER NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id INTEGER NOT NULL,
  map_id INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL,
  map_y REAL,
  tab_name TEXT NOT NULL DEFAULT '',
  unlock_quest INTEGER NOT NULL DEFAULT 0,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (shop_id, actor_type, actor_id, map_id, place_id, pos)
) WITHOUT ROWID;
CREATE INDEX idx_shop_npcs_actor ON shop_npcs(actor_type, actor_id, shop_id);

CREATE TABLE shop_trades (
  id INTEGER PRIMARY KEY,
  shop_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  receives_json TEXT NOT NULL,
  costs_json TEXT NOT NULL,
  req_json TEXT
);
CREATE INDEX idx_shop_trades_shop ON shop_trades(shop_id, pos, id);

CREATE TABLE maps (
  id INTEGER PRIMARY KEY,
  tex_id TEXT NOT NULL,
  place_id INTEGER NOT NULL DEFAULT 0,
  sub_place_id INTEGER NOT NULL DEFAULT 0,
  region_id INTEGER NOT NULL DEFAULT 0,
  size_factor INTEGER NOT NULL DEFAULT 100,
  offset_x INTEGER NOT NULL DEFAULT 0,
  offset_y INTEGER NOT NULL DEFAULT 0,
  markers_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE npcs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  map_icon INTEGER NOT NULL DEFAULT 0,
  race INTEGER NOT NULL DEFAULT 0,
  tribe INTEGER NOT NULL DEFAULT 0,
  gender INTEGER NOT NULL DEFAULT 0,
  body_type INTEGER NOT NULL DEFAULT 0,
  scale REAL NOT NULL DEFAULT 1.0,
  model_chara_json TEXT,
  customize_json TEXT,
  equip_json TEXT,
  balloon TEXT NOT NULL DEFAULT '',
  triple_triad_json TEXT,
  satisfaction_json TEXT,
  flags INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_npcs_name ON npcs(name, id);

CREATE TABLE npc_locations (
  npc_id INTEGER NOT NULL,
  map_id INTEGER NOT NULL,
  place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL NOT NULL,
  map_y REAL NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (npc_id, map_id, place_id, pos)
) WITHOUT ROWID;
CREATE INDEX idx_npc_locations_place ON npc_locations(place_id, npc_id);

CREATE TABLE achievements (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  category_id INTEGER NOT NULL DEFAULT 0,
  kind_id INTEGER NOT NULL DEFAULT 0,
  title_id INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE item_routes (
  item_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  input_json TEXT NOT NULL,
  preview_json TEXT,
  check_status TEXT NOT NULL,
  semantic_json TEXT,
  review TEXT,
  issue TEXT,
  expected_json TEXT,
  expected_unlock TEXT
);

CREATE TABLE emotes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  icon INTEGER NOT NULL,
  patch INTEGER NOT NULL DEFAULT 1,
  emote_mode INTEGER NOT NULL DEFAULT 0,
  unlock_link INTEGER NOT NULL DEFAULT 0,
  flags INTEGER NOT NULL DEFAULT 0,
  text_command_id INTEGER NOT NULL DEFAULT 0,
  cmd_zh TEXT NOT NULL DEFAULT '',
  cmd_zh_short TEXT NOT NULL DEFAULT '',
  cmd_en TEXT NOT NULL DEFAULT '',
  cmd_en_short TEXT NOT NULL DEFAULT '',
  cmd_desc TEXT NOT NULL DEFAULT '',
  log_targeted TEXT NOT NULL DEFAULT '',
  log_untargeted TEXT NOT NULL DEFAULT '',
  timelines_json TEXT NOT NULL DEFAULT '[]',
  variants_json TEXT
);
CREATE INDEX idx_emotes_order ON emotes(category, sort_order, id);
CREATE INDEX idx_emotes_unlock ON emotes(unlock_link) WHERE unlock_link > 0;

CREATE TABLE emote_sources (
  emote_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL DEFAULT 0,
  pos INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT,
  PRIMARY KEY (emote_id, kind, target_id)
) WITHOUT ROWID;
CREATE INDEX idx_emote_sources_target ON emote_sources(kind, target_id, emote_id);

CREATE TABLE gathering_points (
  id INTEGER PRIMARY KEY,
  gathering_type INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  map_id INTEGER NOT NULL DEFAULT 0,
  territory_id INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL,
  map_y REAL,
  radius INTEGER NOT NULL DEFAULT 0,
  folklore_item_id INTEGER NOT NULL DEFAULT 0,
  node_type INTEGER NOT NULL DEFAULT 0,
  timed_json TEXT
);
CREATE INDEX idx_gathering_points_map ON gathering_points(map_id, id);

CREATE TABLE fishing_spots (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  category INTEGER NOT NULL DEFAULT 0,
  map_id INTEGER NOT NULL DEFAULT 0,
  territory_id INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL,
  map_y REAL,
  radius INTEGER NOT NULL DEFAULT 0,
  is_shadow INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_fishing_spots_map ON fishing_spots(map_id, id);

CREATE TABLE retainer_tasks (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  job_cat INTEGER NOT NULL DEFAULT 0,
  venture_cost INTEGER NOT NULL DEFAULT 0,
  duration_min INTEGER NOT NULL DEFAULT 0,
  experience INTEGER NOT NULL DEFAULT 0,
  req_ilvl INTEGER NOT NULL DEFAULT 0,
  req_gathering INTEGER NOT NULL DEFAULT 0,
  qtys_json TEXT NOT NULL,
  thresholds_json TEXT
);
CREATE INDEX idx_retainer_tasks_item ON retainer_tasks(item_id, id);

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

CREATE TABLE leves (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  assignment_type INTEGER NOT NULL DEFAULT 0,
  type_name TEXT NOT NULL DEFAULT '',
  job_cat INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  allowance_cost INTEGER NOT NULL DEFAULT 1,
  gil_reward INTEGER NOT NULL DEFAULT 0,
  exp_reward INTEGER NOT NULL DEFAULT 0,
  repeats INTEGER NOT NULL DEFAULT 0,
  sub_kind TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  expansion INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  town_id INTEGER NOT NULL DEFAULT 0,
  issued_place_id INTEGER NOT NULL DEFAULT 0,
  time_limit INTEGER NOT NULL DEFAULT 0,
  max_difficulty INTEGER NOT NULL DEFAULT 0,
  exp_factor REAL NOT NULL DEFAULT 1.0,
  issuer_npc_id INTEGER NOT NULL DEFAULT 0,
  turnin_npc_id INTEGER NOT NULL DEFAULT 0,
  issuer_map_id INTEGER NOT NULL DEFAULT 0,
  issuer_x REAL,
  issuer_y REAL,
  turnin_map_id INTEGER NOT NULL DEFAULT 0,
  turnin_x REAL,
  turnin_y REAL,
  start_map_id INTEGER NOT NULL DEFAULT 0,
  start_x REAL,
  start_y REAL,
  fishing_spot_id INTEGER NOT NULL DEFAULT 0,
  unlock_quest_id INTEGER NOT NULL DEFAULT 0,
  vfx_icon INTEGER NOT NULL DEFAULT 0,
  frame_icon INTEGER NOT NULL DEFAULT 0,
  city_icon INTEGER NOT NULL DEFAULT 0,
  issuer_icon INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT
);
CREATE INDEX idx_leves_issuer_npc ON leves(issuer_npc_id, id);
CREATE INDEX idx_leves_turnin_npc ON leves(turnin_npc_id, id);
CREATE INDEX idx_leves_cat_lvl ON leves(category, level, id);
"""


def compact_json(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class IcexivDbWriter:
    """Build a read-optimized canonical icexiv.sqlite in a temp file and atomically replace target."""

    def __init__(self, target_path: Path):
        self.target_path = Path(target_path)
        self.target_path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            dir=self.target_path.parent, prefix=".icexiv-", suffix=".sqlite.tmp"
        )
        os.close(fd)
        self._tmp_path = Path(tmp_name)
        self._conn = sqlite3.connect(self._tmp_path)
        self._conn.execute("PRAGMA page_size = 4096")
        self._conn.execute("PRAGMA journal_mode = MEMORY")
        self._conn.execute("PRAGMA synchronous = OFF")
        self._conn.executescript(SCHEMA_SQL)
        self.set_meta("schema_version", str(DB_SCHEMA_VERSION))

    def set_meta(self, key: str, value: str) -> None:
        self._conn.execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
            (key, value),
        )

    def write_lookup(self, kind: str, mapping: dict) -> None:
        self._conn.executemany(
            "INSERT OR REPLACE INTO lookups (kind, id, value_json) VALUES (?, ?, ?)",
            ((kind, str(k), compact_json(v)) for k, v in mapping.items()),
        )

    def write_item_relations(
        self,
        rows: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]],
    ) -> None:
        if not rows:
            return
        self._conn.executemany(
            """
            INSERT INTO item_relations (
              item_id, direction, kind, target_id, role, qty, hq, group_id, pos, meta_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )

    def write_items(self, items: list[dict], versions: dict[int, str]) -> None:
        ordered = sorted(items, key=lambda item: int(item["id"]))
        self._conn.executemany(
            """
            INSERT INTO items (
              id, name, description, icon, category, search_category,
              equip_level, rarity, stack_size, is_unique, untradable, hq,
              price_mid, price_low,
              dye_count, item_level, equip_slot, job_category, patch,
              unlock, orchestrion, consumable_json, portrait_json, preview_json
            ) VALUES (
              ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?,
              ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?
            )
            """,
            (
                (
                    int(item["id"]),
                    item["name"],
                    item["description"],
                    int(item["icon"]),
                    int(item["category"]),
                    int(item["searchCategory"]),
                    int(item["equipLevel"]),
                    int(item["rarity"]),
                    int(item["stackSize"]),
                    int(bool(item["unique"])),
                    int(bool(item["untradable"])),
                    int(bool(item["hq"])),
                    int(item.get("priceMid", 0)),
                    int(item.get("priceLow", 0)),
                    int(item.get("dyeCount", 0)),
                    int(item["equip"]["itemLevel"]) if "equip" in item else None,
                    int(item["equip"]["slot"]) if "equip" in item else None,
                    int(item["equip"]["jobCategory"]) if "equip" in item else None,
                    versions.get(item["id"], "未归档"),
                    item.get("unlock"),
                    item.get("orchestrion"),
                    compact_json(item["consumable"]) if "consumable" in item else None,
                    compact_json(item["portrait"]) if "portrait" in item else None,
                    compact_json(item["preview"]) if "preview" in item else None,
                )
                for item in ordered
            ),
        )

    def write_recipes(self, recipes_doc: dict) -> None:
        recipe_rows = []
        relation_rows: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []

        for result_str, formulas in recipes_doc.get("byResult", {}).items():
            result_id = int(result_str)
            for pos, formula in enumerate(formulas):
                recipe_id, craft, yield_count, ingredients = formula[:4]
                level = int(formula[4]) if len(formula) > 4 else 0
                stars = int(formula[5]) if len(formula) > 5 else 0
                rid = int(recipe_id)
                ycnt = int(yield_count)
                recipe_rows.append((rid, result_id, craft, ycnt, level, stars))
                relation_rows.append((result_id, "source", "recipe", rid, "product", ycnt, 0, None, pos, None))
                for ing_pos, (mat_id, qty) in enumerate(ingredients):
                    if mat_id:
                        relation_rows.append(
                            (int(mat_id), "use", "recipe", rid, "material", int(qty), 0, result_id, ing_pos, None)
                        )

        self._conn.executemany(
            "INSERT INTO recipes (id, result_item_id, craft, yield_count, level, stars) VALUES (?, ?, ?, ?, ?, ?)",
            recipe_rows,
        )

        for book_str, entries in recipes_doc.get("books", {}).items():
            book_id = int(book_str)
            for pos, (recipe_id, product_id, yield_count) in enumerate(entries):
                relation_rows.append(
                    (book_id, "use", "recipe_book", int(recipe_id), "unlock", int(yield_count), 0, int(product_id), pos, None)
                )

        self.write_item_relations(relation_rows)

    def write_gear_groups(
        self,
        groups: list[tuple[int, str, str, tuple[int, ...]]],
        by_item: dict[int, list[int]],
    ) -> None:
        self._conn.executemany(
            "INSERT INTO gear_groups (id, kind, title) VALUES (?, ?, ?)",
            ((gid, kind, title) for gid, kind, title, _ in groups),
        )

        item_pos_map: dict[tuple[int, int], int] = {}
        for item_id, gids in by_item.items():
            for pos, gid in enumerate(gids):
                item_pos_map.setdefault((gid, item_id), pos)

        member_rows: list[tuple[int, int, int, int, int | None]] = []
        seen_pairs: set[tuple[int, int]] = set()
        for gid, _, _, members in groups:
            for member_pos, member_id in enumerate(members):
                pair = (gid, member_id)
                if pair in seen_pairs:
                    continue
                seen_pairs.add(pair)
                member_rows.append((gid, member_id, 1, member_pos, item_pos_map.get(pair)))

        # Owner items (e.g. outfit boxes) that display a group's members without being members themselves.
        for (gid, item_id), pos in item_pos_map.items():
            if (gid, item_id) not in seen_pairs:
                seen_pairs.add((gid, item_id))
                member_rows.append((gid, item_id, 0, -1, pos))

        self._conn.executemany(
            """
            INSERT INTO gear_group_members (group_id, item_id, is_member, member_pos, item_pos)
            VALUES (?, ?, ?, ?, ?)
            """,
            member_rows,
        )

    def write_quests(self, quests_doc: dict) -> None:
        from collections import defaultdict

        section_order = {
            "main": 0, "chronicle": 1, "side": 2, "job": 3,
            "beast": 4, "season": 5, "other": 6, "unknown": 7,
        }

        def section_of(cat: dict | None) -> str:
            if not cat:
                return "unknown"
            raw = str(cat.get("section", "255"))
            if raw in ("0", "1"):
                return "main"
            if raw == "2":
                return "chronicle"
            if raw == "3":
                return "side"
            if raw in ("4", "5"):
                return "beast"
            if raw == "6":
                return "job"
            if raw == "7":
                return "season" if cat.get("name") == "季节活动" else "other"
            return "unknown"

        quests = quests_doc["quests"]
        genres = quests_doc.get("genres", {})
        categories = quests_doc.get("categories", {})

        self.write_lookup("quest_genres", genres)
        self.write_lookup("quest_categories", categories)
        self.write_lookup("places", quests_doc.get("places", {}))
        self.write_lookup("npcs", quests_doc.get("npcs", {}))
        self.write_lookup("expansions", quests_doc.get("expansions", {}))
        self.write_lookup("beast_tribes", quests_doc.get("beastTribes", {}))
        self.write_lookup("festivals", quests_doc.get("festivals", {}))
        for doc_key, lookup_kind in (
            ("classJobs", "class_jobs"),
            ("grandCompanies", "grand_companies"),
            ("gcRanks", "gc_ranks"),
            ("beastRanks", "beast_ranks"),
            ("mounts", "mounts"),
            ("rewardOthers", "quest_reward_others"),
            ("emotes", "emotes"),
            ("actions", "actions"),
            ("generalActions", "general_actions"),
            ("instances", "instances"),
            ("redoChapters", "quest_redo_chapters"),
            ("scenarioTree", "quest_scenario_tree"),
        ):
            if quests_doc.get(doc_key):
                self.write_lookup(lookup_kind, quests_doc[doc_key])
        self.set_meta("quest_source_json", compact_json(quests_doc.get("source", {})))

        by_id = {q["id"]: q for q in quests}
        enriched = []
        series_members: dict[str, list[dict]] = defaultdict(list)

        for q in quests:
            genre_id = int(q.get("genre") or 0)
            genre = genres.get(str(genre_id))
            cat_id = int(genre["category"]) if genre else 0
            cat = categories.get(str(cat_id)) if genre else categories.get(str(q.get("category") or 0))
            sec = section_of(cat)
            prev_valid = [pid for pid in q.get("prev", []) if pid in by_id]
            add_prev_valid = [pid for pid in q.get("addPrev", []) if pid in by_id and pid not in prev_valid]
            lock_valid = [lid for lid in q.get("lock", []) if lid in by_id]
            series_slug = f"g{genre_id}" if (genre_id and str(genre_id) in genres) else f"c{cat_id}"
            item = {
                **q,
                "_category": cat_id,
                "_category_name": cat["name"] if cat else "未分类",
                "_genre_name": genre["name"] if genre else "未分类",
                "_section": sec,
                "_prev": prev_valid,
                "_add_prev": add_prev_valid,
                "_lock": lock_valid,
                "_series_slug": series_slug,
            }
            enriched.append(item)
            series_members[series_slug].append(item)

        for slug, members in series_members.items():
            members.sort(key=lambda r: (r.get("sort") or 10**9, r["id"]))
            for idx, r in enumerate(members):
                r["_series_index"] = 0 if slug == "c0" else idx
                r["_series_total"] = 1 if slug == "c0" else len(members)

        story_sorted = sorted(
            enriched,
            key=lambda r: (
                section_order[r["_section"]],
                r["_category_name"],
                r.get("sort") or 10**9,
                r["id"],
            ),
        )
        rank_by_id = {r["id"]: rank for rank, r in enumerate(story_sorted)}

        self._conn.executemany(
            """
            INSERT INTO quests (
              id, story_rank, name, level, level2, expansion, section,
              category, genre, place, sort, event_icon, icon, repeatable,
              issuer, target, beast, festival, redo_chapter, prev_join,
              series_slug, series_index, series_total,
              rewards_json, steps_json, todos_json, requirements_json
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?,
              ?, ?, ?,
              ?, ?, ?, ?
            )
            """,
            (
                (
                    int(r["id"]),
                    rank_by_id[r["id"]],
                    r["name"],
                    int(r["level"]),
                    int(r.get("level2") or 0),
                    int(r.get("expansion") or 0),
                    r["_section"],
                    int(r["_category"]),
                    int(r.get("genre") or 0),
                    int(r.get("place") or 0),
                    int(r.get("sort") or 0),
                    int(r.get("event") or 0),
                    int(r.get("icon") or 0),
                    int(bool(r.get("repeatable"))),
                    int(r.get("issuer") or 0),
                    int(r.get("target") or 0),
                    int(r.get("beast") or 0),
                    int(r.get("festival") or 0),
                    int(r.get("redoChapter") or 0),
                    int(r.get("prevJoin") or 0),
                    r["_series_slug"],
                    int(r["_series_index"]),
                    int(r["_series_total"]),
                    compact_json(r.get("rewards", {})),
                    compact_json(r.get("steps", [])),
                    compact_json(r.get("todos", [])),
                    compact_json(r.get("requirements", {})),
                )
                for r in enriched
            ),
        )

        dialogue_rows = [
            (int(r["id"]), compact_json(r["dialogues"]))
            for r in enriched
            if r.get("dialogues")
        ]
        if dialogue_rows:
            self._conn.executemany(
                "INSERT INTO quest_dialogues (quest_id, lines_json) VALUES (?, ?)",
                dialogue_rows,
            )

        link_rows: list[tuple[int, str, int, int]] = []
        relation_rows: list[tuple[int, str, str, int, str, int, int, int | None, int, str | None]] = []
        for r in enriched:
            qid = int(r["id"])
            for pos, pid in enumerate(r["_prev"]):
                link_rows.append((qid, "prev", pos, int(pid)))
            for pos, aid in enumerate(r["_add_prev"]):
                link_rows.append((qid, "add_prev", pos, int(aid)))
            for pos, lid in enumerate(r["_lock"]):
                link_rows.append((qid, "lock", pos, int(lid)))
            for pos, rew in enumerate(r.get("itemRewards", [])):
                meta = compact_json(rew["meta"]) if rew.get("meta") else None
                relation_rows.append((
                    int(rew["itemId"]), "source", "quest", qid,
                    str(rew["role"]), int(rew.get("qty") or 0), int(bool(rew.get("hq"))),
                    None, pos, meta,
                ))
            for pos, ti in enumerate(r.get("turnIns", [])):
                meta = compact_json(ti["meta"]) if ti.get("meta") else None
                relation_rows.append((
                    int(ti["itemId"]), "use", "quest", qid,
                    str(ti["role"]), int(ti.get("qty") or 0), int(bool(ti.get("hq"))),
                    None, pos, meta,
                ))

        self._conn.executemany(
            "INSERT INTO quest_links (quest_id, kind, pos, target_quest_id) VALUES (?, ?, ?, ?)",
            link_rows,
        )
        self.write_item_relations(relation_rows)

        series_rows = []
        for slug, members in sorted(series_members.items()):
            if len(members) < 2 or slug.startswith("g0") or slug == "c0":
                continue
            series_rows.append((
                slug,
                members[0]["_genre_name"],
                members[0]["_section"],
                len(members),
            ))
        self._conn.executemany(
            "INSERT INTO quest_series (slug, name, section, total) VALUES (?, ?, ?, ?)",
            series_rows,
        )

        duty_rows = quests_doc.get("duties", [])
        if duty_rows:
            self._conn.executemany(
                """
                INSERT INTO duties (
                  id, content_id, name, content_type, type_name,
                  expansion, level_req, level_sync, ilvl_req, ilvl_sync, image, req_duty_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(d["id"]),
                        int(d.get("contentId") or 0),
                        d["name"],
                        int(d.get("contentType") or 0),
                        d.get("typeName") or "",
                        int(d.get("expansion") or 0),
                        int(d.get("levelReq") or 0),
                        int(d.get("levelSync") or 0),
                        int(d.get("ilvlReq") or 0),
                        int(d.get("ilvlSync") or 0),
                        int(d.get("image") or 0),
                        int(d.get("reqDutyId") or 0),
                    )
                    for d in duty_rows
                ),
            )

        quest_duty_rows = quests_doc.get("questDuties", [])
        if quest_duty_rows:
            self._conn.executemany(
                "INSERT INTO quest_duties (quest_id, duty_id, role, pos) VALUES (?, ?, ?, ?)",
                quest_duty_rows,
            )

        quest_battle_rows = quests_doc.get("questBattles", [])
        if quest_battle_rows:
            self._conn.executemany(
                """
                INSERT INTO quest_battles (
                  quest_id, pos, kind, battle_id, content_id,
                  name, level_req, level_sync, time_limit, scene
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                quest_battle_rows,
            )

    def write_shops(self, shops_doc: dict) -> None:
        lookups = shops_doc.get("lookups", {})
        for kind in ("npcs", "eobjs", "places", "achievements"):
            mapping = lookups.get(kind)
            if mapping:
                self.write_lookup(kind, mapping)

        shop_rows = shops_doc.get("shops", [])
        if shop_rows:
            self._conn.executemany(
                "INSERT INTO shops (id, kind, name, unlock_quest, meta_json) VALUES (?, ?, ?, ?, ?)",
                (
                    (
                        int(s["id"]),
                        str(s["kind"]),
                        str(s.get("name") or ""),
                        int(s.get("unlockQuest") or 0),
                        compact_json(s["meta"]) if s.get("meta") else None,
                    )
                    for s in shop_rows
                ),
            )

        shop_npc_rows = shops_doc.get("shopNpcs", [])
        if shop_npc_rows:
            self._conn.executemany(
                """
                INSERT INTO shop_npcs (
                  shop_id, actor_type, actor_id, map_id, place_id, map_x, map_y, tab_name, unlock_quest, pos
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                shop_npc_rows,
            )

        trade_rows = shops_doc.get("trades", [])
        if trade_rows:
            self._conn.executemany(
                """
                INSERT INTO shop_trades (
                  id, shop_id, kind, pos, receives_json, costs_json, req_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(t["id"]),
                        int(t["shopId"]),
                        str(t["kind"]),
                        int(t.get("pos") or 0),
                        compact_json(t["receives"]),
                        compact_json(t["costs"]),
                        compact_json(t["req"]) if t.get("req") else None,
                    )
                    for t in trade_rows
                ),
            )

        self.write_item_relations(shops_doc.get("relations", []))

    def write_npcs(self, npcs_doc: dict) -> None:
        lookups = npcs_doc.get("lookups", {})
        for kind in ("races", "tribes", "places"):
            if lookups.get(kind):
                self.write_lookup(kind, lookups[kind])

        npc_rows = npcs_doc.get("npcs", [])
        if npc_rows:
            self._conn.executemany(
                """
                INSERT INTO npcs (
                  id, name, title, map_icon, race, tribe, gender, body_type, scale,
                  model_chara_json, customize_json, equip_json, balloon,
                  triple_triad_json, satisfaction_json, flags
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(n["id"]),
                        n["name"],
                        n.get("title") or "",
                        int(n.get("mapIcon") or 0),
                        int(n.get("race") or 0),
                        int(n.get("tribe") or 0),
                        int(n.get("gender") or 0),
                        int(n.get("bodyType") or 0),
                        float(n.get("scale") if n.get("scale") is not None else 1.0),
                        compact_json(n["modelChara"]) if n.get("modelChara") is not None else None,
                        compact_json(n["customize"]) if n.get("customize") is not None else None,
                        compact_json(n["equip"]) if n.get("equip") is not None else None,
                        n.get("balloon") or "",
                        compact_json(n["tripleTriad"]) if n.get("tripleTriad") is not None else None,
                        compact_json(n["satisfaction"]) if n.get("satisfaction") is not None else None,
                        int(n.get("flags") or 0),
                    )
                    for n in npc_rows
                ),
            )

        loc_rows = npcs_doc.get("locations", [])
        if loc_rows:
            self._conn.executemany(
                """
                INSERT INTO npc_locations (
                  npc_id, map_id, place_id, map_x, map_y, pos
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                loc_rows,
            )

    def write_achievements(self, achievements_doc: dict) -> None:
        lookups = achievements_doc.get("lookups", {})
        for kind in ("achievement_categories", "achievement_kinds", "titles"):
            if lookups.get(kind):
                self.write_lookup(kind, lookups[kind])

        ach_rows = achievements_doc.get("achievements", [])
        if ach_rows:
            self._conn.executemany(
                """
                INSERT INTO achievements (
                  id, name, description, points, category_id, kind_id, title_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(a["id"]),
                        a["name"],
                        a.get("description") or "",
                        int(a.get("points") or 0),
                        int(a.get("categoryId") or 0),
                        int(a.get("kindId") or 0),
                        int(a.get("titleId") or 0),
                    )
                    for a in ach_rows
                ),
            )

        self.write_item_relations(achievements_doc.get("relations", []))

    def write_maps(self, maps_doc: dict) -> None:
        if maps_doc.get("places"):
            self.write_lookup("places", maps_doc["places"])
        map_rows = maps_doc.get("maps", [])
        if map_rows:
            self._conn.executemany(
                """
                INSERT INTO maps (
                  id, tex_id, place_id, sub_place_id, region_id,
                  size_factor, offset_x, offset_y, markers_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(m["id"]),
                        str(m.get("texId") or ""),
                        int(m.get("placeId") or 0),
                        int(m.get("subPlaceId") or 0),
                        int(m.get("regionId") or 0),
                        int(m.get("sizeFactor") or 100),
                        int(m.get("offsetX") or 0),
                        int(m.get("offsetY") or 0),
                        compact_json(m.get("markers") or []),
                    )
                    for m in map_rows
                ),
            )

    def write_emotes(self, emotes_doc: dict) -> None:
        lookups = emotes_doc.get("lookups", {})
        if lookups.get("emote_categories"):
            self.write_lookup("emote_categories", lookups["emote_categories"])

        emote_rows = emotes_doc.get("emotes", [])
        if emote_rows:
            self._conn.executemany(
                """
                INSERT INTO emotes (
                  id, name, category, sort_order, icon, patch, emote_mode,
                  unlock_link, flags, text_command_id,
                  cmd_zh, cmd_zh_short, cmd_en, cmd_en_short, cmd_desc,
                  log_targeted, log_untargeted, timelines_json, variants_json
                ) VALUES (
                  ?, ?, ?, ?, ?, ?, ?,
                  ?, ?, ?,
                  ?, ?, ?, ?, ?,
                  ?, ?, ?, ?
                )
                """,
                (
                    (
                        int(e["id"]),
                        e["name"],
                        int(e["category"]),
                        int(e["sortOrder"]),
                        int(e["icon"]),
                        int(e.get("patch") or 1),
                        int(e.get("emoteMode") or 0),
                        int(e.get("unlockLink") or 0),
                        int(e.get("flags") or 0),
                        int(e.get("textCommandId") or 0),
                        e.get("cmdZh") or "",
                        e.get("cmdZhShort") or "",
                        e.get("cmdEn") or "",
                        e.get("cmdEnShort") or "",
                        e.get("cmdDesc") or "",
                        e.get("logTargeted") or "",
                        e.get("logUntargeted") or "",
                        compact_json(e.get("timelines") or []),
                        compact_json(e["variants"]) if e.get("variants") else None,
                    )
                    for e in emote_rows
                ),
            )

        source_rows = emotes_doc.get("sources", [])
        if source_rows:
            self._conn.executemany(
                """
                INSERT INTO emote_sources (
                  emote_id, kind, target_id, pos, meta_json
                ) VALUES (?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(eid),
                        str(kind),
                        int(target_id),
                        int(pos),
                        compact_json(meta) if meta else None,
                    )
                    for eid, kind, target_id, pos, meta in source_rows
                ),
            )

    def write_gathering(self, gathering_doc: dict) -> None:
        if gathering_doc.get("places"):
            self.write_lookup("places", gathering_doc["places"])
        point_rows = gathering_doc.get("points", [])
        if point_rows:
            self._conn.executemany(
                """
                INSERT INTO gathering_points (
                  id, gathering_type, level, map_id, territory_id, place_id, zone_place_id,
                  map_x, map_y, radius, folklore_item_id, node_type, timed_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(p["id"]),
                        int(p["gatheringType"]),
                        int(p.get("level") or 0),
                        int(p.get("mapId") or 0),
                        int(p.get("territoryId") or 0),
                        int(p.get("placeId") or 0),
                        int(p.get("zonePlaceId") or 0),
                        p.get("mapX"),
                        p.get("mapY"),
                        int(p.get("radius") or 0),
                        int(p.get("folkloreItemId") or 0),
                        int(p.get("nodeType") or 0),
                        compact_json(p["timed"]) if p.get("timed") else None,
                    )
                    for p in point_rows
                ),
            )
        self.write_item_relations(gathering_doc.get("relations", []))

    def write_fishing(self, fishing_doc: dict) -> None:
        if fishing_doc.get("places"):
            self.write_lookup("places", fishing_doc["places"])
        spot_rows = fishing_doc.get("spots", [])
        if spot_rows:
            self._conn.executemany(
                """
                INSERT INTO fishing_spots (
                  id, kind, name, level, category, map_id, territory_id, place_id, zone_place_id,
                  map_x, map_y, radius, is_shadow
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(s["id"]),
                        str(s["kind"]),
                        str(s["name"]),
                        int(s.get("level") or 0),
                        int(s.get("category") or 0),
                        int(s.get("mapId") or 0),
                        int(s.get("territoryId") or 0),
                        int(s.get("placeId") or 0),
                        int(s.get("zonePlaceId") or 0),
                        s.get("mapX"),
                        s.get("mapY"),
                        int(s.get("radius") or 0),
                        int(s.get("isShadow") or 0),
                    )
                    for s in spot_rows
                ),
            )
        self.write_item_relations(fishing_doc.get("relations", []))

    def write_retainer_tasks(self, retainer_doc: dict) -> None:
        task_rows = retainer_doc.get("tasks", [])
        if task_rows:
            self._conn.executemany(
                """
                INSERT INTO retainer_tasks (
                  id, item_id, level, job_cat, venture_cost, duration_min, experience,
                  req_ilvl, req_gathering, qtys_json, thresholds_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(t["id"]),
                        int(t["itemId"]),
                        int(t.get("level") or 0),
                        int(t.get("jobCat") or 0),
                        int(t.get("ventureCost") or 0),
                        int(t.get("durationMin") or 0),
                        int(t.get("experience") or 0),
                        int(t.get("reqIlvl") or 0),
                        int(t.get("reqGathering") or 0),
                        compact_json(t["qtys"]),
                        compact_json(t["thresholds"]) if t.get("thresholds") else None,
                    )
                    for t in task_rows
                ),
            )
        self.write_item_relations(retainer_doc.get("relations", []))

    def write_company_crafts(self, crafts_doc: dict) -> None:
        craft_rows = crafts_doc.get("crafts", [])
        if craft_rows:
            self._conn.executemany(
                """
                INSERT INTO company_crafts (
                  id, result_item_id, craft_type, draft_category, draft_id, draft_name,
                  draft_items_json, parts_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    (
                        int(c["id"]),
                        int(c["resultItemId"]),
                        str(c.get("craftType") or ""),
                        str(c.get("draftCategory") or ""),
                        int(c.get("draftId") if c.get("draftId") is not None else -1),
                        str(c.get("draftName") or ""),
                        compact_json(c["draftItems"]) if c.get("draftItems") else None,
                        compact_json(c["parts"]),
                    )
                    for c in craft_rows
                ),
            )
        self.write_item_relations(crafts_doc.get("relations", []))

    def write_leves(self, leves_doc: dict) -> None:
        if leves_doc.get("places"):
            self.write_lookup("places", leves_doc["places"])
        lookups = leves_doc.get("lookups", {})
        for kind in ("leve_assignment_types", "towns"):
            if lookups.get(kind):
                self.write_lookup(kind, lookups[kind])
        leve_rows = leves_doc.get("leves", [])
        if leve_rows:
            self._conn.executemany(
                """
                INSERT INTO leves (
                  id, name, level, assignment_type, type_name, job_cat, place_id, zone_place_id,
                  allowance_cost, gil_reward, exp_reward, repeats,
                  sub_kind, category, expansion, description, client_name,
                  town_id, issued_place_id, time_limit, max_difficulty, exp_factor,
                  issuer_npc_id, turnin_npc_id,
                  issuer_map_id, issuer_x, issuer_y,
                  turnin_map_id, turnin_x, turnin_y,
                  start_map_id, start_x, start_y,
                  fishing_spot_id, unlock_quest_id,
                  vfx_icon, frame_icon, city_icon, issuer_icon, detail_json
                ) VALUES (
                  ?, ?, ?, ?, ?, ?, ?, ?,
                  ?, ?, ?, ?,
                  ?, ?, ?, ?, ?,
                  ?, ?, ?, ?, ?,
                  ?, ?,
                  ?, ?, ?,
                  ?, ?, ?,
                  ?, ?, ?,
                  ?, ?,
                  ?, ?, ?, ?, ?
                )
                """,
                (
                    (
                        int(lv["id"]),
                        str(lv["name"]),
                        int(lv.get("level") or 0),
                        int(lv.get("assignmentType") or 0),
                        str(lv.get("typeName") or ""),
                        int(lv.get("jobCat") or 0),
                        int(lv.get("placeId") or 0),
                        int(lv.get("zonePlaceId") or 0),
                        int(lv.get("allowanceCost") or 1),
                        int(lv.get("gilReward") or 0),
                        int(lv.get("expReward") or 0),
                        int(lv.get("repeats") or 0),
                        str(lv.get("subKind") or ""),
                        str(lv.get("category") or ""),
                        int(lv.get("expansion") or 0),
                        str(lv.get("description") or ""),
                        str(lv.get("clientName") or ""),
                        int(lv.get("townId") or 0),
                        int(lv.get("issuedPlaceId") or 0),
                        int(lv.get("timeLimit") or 0),
                        int(lv.get("maxDifficulty") or 0),
                        float(lv.get("expFactor") if lv.get("expFactor") is not None else 1.0),
                        int(lv.get("issuerNpcId") or 0),
                        int(lv.get("turninNpcId") or 0),
                        int(lv.get("issuerMapId") or 0),
                        lv.get("issuerX"),
                        lv.get("issuerY"),
                        int(lv.get("turninMapId") or 0),
                        lv.get("turninX"),
                        lv.get("turninY"),
                        int(lv.get("startMapId") or 0),
                        lv.get("startX"),
                        lv.get("startY"),
                        int(lv.get("fishingSpotId") or 0),
                        int(lv.get("unlockQuestId") or 0),
                        int(lv.get("vfxIcon") or 0),
                        int(lv.get("frameIcon") or 0),
                        int(lv.get("cityIcon") or 0),
                        int(lv.get("issuerIcon") or 0),
                        compact_json(lv["detail"]) if lv.get("detail") is not None else None,
                    )
                    for lv in leve_rows
                ),
            )
        self.write_item_relations(leves_doc.get("relations", []))

    def commit(self) -> Path:
        self._conn.commit()
        self._conn.execute("ANALYZE")
        self._conn.execute("PRAGMA journal_mode = DELETE")
        self._conn.execute("VACUUM")
        self._conn.close()
        self._conn = None
        os.chmod(self._tmp_path, 0o644)
        self._tmp_path.replace(self.target_path)
        return self.target_path

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None
        if self._tmp_path.exists():
            self._tmp_path.unlink(missing_ok=True)

    def __enter__(self) -> IcexivDbWriter:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if exc_type is None:
            self.commit()
        else:
            self.close()


def write_item_routes(db_path: Path, source: dict, rows: list[dict]) -> None:
    """Replace item_routes rows and metadata in-place inside an existing icexiv.sqlite."""
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA journal_mode = MEMORY")
        conn.execute("DELETE FROM item_routes")
        conn.executemany(
            """
            INSERT INTO item_routes (
              item_id, name, input_json, preview_json, check_status,
              semantic_json, review, issue, expected_json, expected_unlock
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                (
                    int(r["id"]),
                    r["name"],
                    compact_json(r["input"]),
                    compact_json(r["preview"]) if r.get("preview") is not None else None,
                    r["check"],
                    compact_json(r["semantic"]) if r.get("semantic") is not None else None,
                    r.get("review"),
                    r.get("issue"),
                    compact_json(r["expected"]) if "expected" in r else None,
                    r.get("expectedUnlock"),
                )
                for r in rows
            ),
        )
        conn.execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
            ("item_routes_source_json", compact_json(source)),
        )
        conn.commit()
        conn.execute("ANALYZE")
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.execute("VACUUM")
    finally:
        conn.close()
