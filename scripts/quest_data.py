"""Emit the client-side quest catalog search index and filters from canonical icexiv.sqlite."""

import hashlib
import json
import sqlite3

SECTION_ORDER = {
    "main": 0, "chronicle": 1, "side": 2, "job": 3,
    "beast": 4, "season": 5, "other": 6, "unknown": 7,
}
SECTION_LABEL = {
    "main": "主线", "chronicle": "编年史", "side": "支线", "job": "职业",
    "beast": "蛮族", "season": "季节活动", "other": "其他", "unknown": "未分类",
}


def prepare_quests(*, root, conn: sqlite3.Connection, lookups: dict[str, dict], emit_json, digest: str) -> str:
    rows = conn.execute(
        """
        SELECT id, name, section, category, genre, level, expansion, place, sort, event_icon, rewards_json
        FROM quests
        ORDER BY id
        """
    ).fetchall()
    if not rows:
        return ""

    genres = lookups.get("quest_genres", {})
    categories = lookups.get("quest_categories", {})
    places = lookups.get("places", {})
    expansions = lookups.get("expansions", {})

    index_rows = []
    categories_out: dict[str, list] = {}
    genres_out: dict[str, list] = {}
    used_places: set[str] = set()
    section_counts: dict[str, int] = {k: 0 for k in SECTION_ORDER}
    min_level = 10**9
    max_level = 0

    has_item_relations = bool(
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'item_relations'"
        ).fetchone()
    )
    reward_counts: dict[int, int] = {}
    if has_item_relations:
        reward_counts = {
            int(qid): int(cnt)
            for qid, cnt in conn.execute(
                """
                SELECT target_id, COUNT(*)
                FROM item_relations
                WHERE kind = 'quest' AND direction = 'source'
                GROUP BY target_id
                """
            )
        }

    for qid, name, section, category, genre, level, expansion, place, sort, event_icon, rewards_json in rows:
        rewards = json.loads(rewards_json)
        item_reward_count = reward_counts.get(qid, 0) if has_item_relations else len(rewards.get("items", []))
        index_rows.append([
            qid, name, section, category, genre, level, expansion,
            place, sort, event_icon,
            rewards.get("gil") or 0,
            rewards.get("exp") or 0,
            item_reward_count,
        ])
        section_counts[section] = section_counts.get(section, 0) + 1
        cat_key = str(category)
        if cat_key not in categories_out:
            cat = categories.get(cat_key)
            categories_out[cat_key] = [cat["name"] if cat else "未分类", section, 0]
        categories_out[cat_key][2] += 1

        genre_key = str(genre)
        if genre_key not in genres_out:
            g = genres.get(genre_key)
            genres_out[genre_key] = [g["name"] if g else "未分类", category]
        used_places.add(str(place))
        if level < min_level:
            min_level = level
        if level > max_level:
            max_level = level

    filters = {
        "sections": [
            [key, SECTION_LABEL[key], section_counts.get(key, 0)]
            for key in sorted(SECTION_ORDER, key=SECTION_ORDER.get)
        ],
        "categories": categories_out,
        "genres": genres_out,
        "places": {key: places[key] for key in places if key in used_places},
        "expansions": expansions,
        "levels": [min_level, max_level],
        "count": len(rows),
    }

    payload = (b"quest-facets-v2\0" + digest.encode() + json.dumps(filters, ensure_ascii=False, sort_keys=True).encode())
    asset_path = "generated/quests-" + hashlib.sha256(payload).hexdigest()[:16]
    assets = root / "static" / asset_path
    emit_json(assets / "index.json", index_rows)
    emit_json(assets / "filters.json", filters)
    print(f"Prepared {len(rows)} quest search records -> static/{asset_path}")
    return asset_path
