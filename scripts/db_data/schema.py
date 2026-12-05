"""Canonical IceXIV SQLite schema and atomic database writer."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sqlite3
import tempfile

DB_SCHEMA_VERSION = 1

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
  catalog_rank INTEGER NOT NULL UNIQUE,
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
  pos INTEGER NOT NULL
);
CREATE INDEX idx_recipes_result ON recipes(result_item_id, pos, id);

CREATE TABLE recipe_ingredients (
  recipe_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  result_item_id INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  PRIMARY KEY (recipe_id, pos)
) WITHOUT ROWID;
CREATE INDEX idx_recipe_ingredients_item ON recipe_ingredients(item_id, result_item_id, recipe_id);

CREATE TABLE recipe_books (
  book_item_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  recipe_id INTEGER NOT NULL,
  product_item_id INTEGER NOT NULL,
  yield_count INTEGER NOT NULL,
  PRIMARY KEY (book_item_id, pos)
) WITHOUT ROWID;

CREATE TABLE gear_groups (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL
);

CREATE TABLE gear_group_members (
  group_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, pos)
) WITHOUT ROWID;

CREATE TABLE item_gear_groups (
  item_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  PRIMARY KEY (item_id, pos)
) WITHOUT ROWID;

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
  prev_join INTEGER NOT NULL DEFAULT 0,
  series_slug TEXT NOT NULL,
  series_index INTEGER NOT NULL DEFAULT 0,
  series_total INTEGER NOT NULL DEFAULT 1,
  prev_json TEXT NOT NULL,
  next_json TEXT NOT NULL,
  lock_json TEXT NOT NULL,
  rewards_json TEXT NOT NULL,
  steps_json TEXT NOT NULL
);
CREATE INDEX idx_quests_series ON quests(series_slug, series_index);

CREATE TABLE quest_series (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  section TEXT NOT NULL,
  total INTEGER NOT NULL,
  member_ids_json TEXT NOT NULL
) WITHOUT ROWID;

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

    def write_items(self, items: list[dict], versions: dict[int, str]) -> None:
        ordered = sorted(items, key=lambda item: int(item["id"]))
        self._conn.executemany(
            """
            INSERT INTO items (
              id, catalog_rank, name, description, icon, category, search_category,
              equip_level, rarity, stack_size, is_unique, untradable, hq,
              dye_count, item_level, equip_slot, job_category, patch,
              unlock, orchestrion, consumable_json, portrait_json, preview_json
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?
            )
            """,
            (
                (
                    int(item["id"]),
                    rank,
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
                for rank, item in enumerate(ordered)
            ),
        )

    def write_recipes(self, recipes_doc: dict) -> None:
        recipe_rows = []
        ingredient_rows = []
        for result_str, formulas in recipes_doc.get("byResult", {}).items():
            result_id = int(result_str)
            for pos, (recipe_id, craft, yield_count, ingredients) in enumerate(formulas):
                rid = int(recipe_id)
                recipe_rows.append((rid, result_id, craft, int(yield_count), pos))
                for ing_pos, (mat_id, qty) in enumerate(ingredients):
                    if mat_id:
                        ingredient_rows.append((rid, ing_pos, int(mat_id), result_id, int(qty)))
        self._conn.executemany(
            "INSERT INTO recipes (id, result_item_id, craft, yield_count, pos) VALUES (?, ?, ?, ?, ?)",
            recipe_rows,
        )
        self._conn.executemany(
            "INSERT INTO recipe_ingredients (recipe_id, pos, item_id, result_item_id, qty) VALUES (?, ?, ?, ?, ?)",
            ingredient_rows,
        )

        book_rows = []
        for book_str, entries in recipes_doc.get("books", {}).items():
            book_id = int(book_str)
            for pos, (recipe_id, product_id, yield_count) in enumerate(entries):
                book_rows.append((book_id, pos, int(recipe_id), int(product_id), int(yield_count)))
        self._conn.executemany(
            """
            INSERT INTO recipe_books (book_item_id, pos, recipe_id, product_item_id, yield_count)
            VALUES (?, ?, ?, ?, ?)
            """,
            book_rows,
        )

    def write_gear_groups(
        self,
        groups: list[tuple[int, str, str, tuple[int, ...]]],
        by_item: dict[int, list[int]],
    ) -> None:
        self._conn.executemany(
            "INSERT INTO gear_groups (id, kind, title) VALUES (?, ?, ?)",
            ((gid, kind, title) for gid, kind, title, _ in groups),
        )
        self._conn.executemany(
            "INSERT INTO gear_group_members (group_id, pos, item_id) VALUES (?, ?, ?)",
            (
                (gid, pos, member_id)
                for gid, _, _, members in groups
                for pos, member_id in enumerate(members)
            ),
        )
        self._conn.executemany(
            "INSERT INTO item_gear_groups (item_id, pos, group_id) VALUES (?, ?, ?)",
            (
                (item_id, pos, gid)
                for item_id, gids in by_item.items()
                for pos, gid in enumerate(gids)
            ),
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
        self.set_meta("quest_source_json", compact_json(quests_doc.get("source", {})))

        by_id = {q["id"]: q for q in quests}
        enriched = []
        next_map: dict[int, list[int]] = defaultdict(list)
        series_members: dict[str, list[dict]] = defaultdict(list)

        for q in quests:
            genre_id = int(q.get("genre") or 0)
            genre = genres.get(str(genre_id))
            cat_id = int(genre["category"]) if genre else 0
            cat = categories.get(str(cat_id)) if genre else categories.get(str(q.get("category") or 0))
            sec = section_of(cat)
            prev_valid = [pid for pid in q.get("prev", []) if pid in by_id]
            for pid in prev_valid:
                next_map[pid].append(q["id"])
            series_slug = f"g{genre_id}" if (genre_id and str(genre_id) in genres) else f"c{cat_id}"
            item = {
                **q,
                "_category": cat_id,
                "_category_name": cat["name"] if cat else "未分类",
                "_genre_name": genre["name"] if genre else "未分类",
                "_section": sec,
                "_prev": prev_valid,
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
              issuer, target, beast, festival, prev_join,
              series_slug, series_index, series_total,
              prev_json, next_json, lock_json, rewards_json, steps_json
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?,
              ?, ?, ?,
              ?, ?, ?, ?, ?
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
                    int(r.get("prevJoin") or 0),
                    r["_series_slug"],
                    int(r["_series_index"]),
                    int(r["_series_total"]),
                    compact_json(r["_prev"]),
                    compact_json(
                        sorted(set(next_map.get(r["id"], [])), key=lambda qid: (by_id[qid].get("sort") or 0, qid))
                    ),
                    compact_json([lid for lid in r.get("lock", []) if lid in by_id]),
                    compact_json(r.get("rewards", {})),
                    compact_json(r.get("steps", [])),
                )
                for r in enriched
            ),
        )

        series_rows = []
        for slug, members in sorted(series_members.items()):
            if len(members) < 2 or slug.startswith("g0") or slug == "c0":
                continue
            series_rows.append((
                slug,
                members[0]["_genre_name"],
                members[0]["_section"],
                len(members),
                compact_json([m["id"] for m in members]),
            ))
        self._conn.executemany(
            "INSERT INTO quest_series (slug, name, section, total, member_ids_json) VALUES (?, ?, ?, ?, ?)",
            series_rows,
        )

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
