"""Verify the built SSR release (server bundle, SQLite DB, prerendered docs, live HTTP routes)."""

import argparse
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import socket
import sqlite3
import subprocess
import time
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

from export_loader import (
    ROOT,
    prepared_catalog,
    prepared_emotes,
    prepared_leves,
    prepared_npcs,
    prepared_quests,
)


TRACKER_SRC = "/_analytics/tracker.js"
TRACKER_ATTRS = {"src": TRACKER_SRC, "defer": None, "referrerpolicy": "no-referrer"}


class Links(HTMLParser):
    def __init__(self, *, read_media=False):
        super().__init__()
        self.urls = set()
        self.ids = set()
        self.quest_fallback = False
        self.preview = False
        self.read_media = read_media
        self.in_config = False
        self.media_bases = ()
        self.media_urls = set()
        self.trackers = []
        self.registration = False

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        for key in (
            "href",
            "src",
            "action",
            "data-index",
            "data-index-url",
            "data-filters-url",
            "data-catalog-url",
            "data-quests-index",
            "data-quests-url",
            "data-npcs-index",
            "data-npcs-url",
            "data-emotes-index",
            "data-emotes-url",
            "data-leves-index",
            "data-leves-url",
        ):
            if url := attrs.get(key):
                self.urls.add(url)
        if id_ := attrs.get("id"):
            self.ids.add(id_)
        if tag == "script" and self.read_media and attrs.get("id") == "site-assets":
            self.in_config = True
        if tag == "script" and "_analytics/" in attrs.get("src", ""):
            self.trackers.append(attrs)
        if tag == "a" and attrs.get("href") == "https://beian.miit.gov.cn/":
            self.registration = True
        if tag in ("img", "audio"):
            self.media_urls.add(attrs.get("src"))
        elif tag == "a" and "portrait-open" in attrs.get("class", "").split():
            self.media_urls.add(attrs.get("href"))
        if tag == "db-quest-graph":
            for node in json.loads(attrs["data-graph"])["nodes"]:
                if node["id"] != "more":
                    self.urls.add(node["href"])
        elif tag == "db-preview":
            self.preview = True
        if "quest-graph-fallback" in attrs.get("class", "").split():
            self.quest_fallback = True

    def handle_data(self, text):
        if self.in_config:
            config = json.loads(text)
            self.media_bases = tuple(
                config[k].rstrip("/") + "/"
                for k in ("icons", "portraits", "orchestrion")
                if config.get(k, "").startswith("/")
            )

    def handle_endtag(self, tag):
        if tag == "script":
            self.in_config = False


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_SSR_ROUTE_RE = re.compile(
    r"^(?:index\.html|(?:items|quests|npcs|emotes|leves)/(?:index\.html|page/\d+\.html|\d+\.html)|quests/series/[A-Za-z0-9_-]+\.html|labs/quest-atlas\.html)$"
)


def _local_target(directory: str, url: str) -> str | None:
    parsed = urlsplit(url)
    if parsed.scheme or parsed.netloc or not parsed.path:
        return None
    path = unquote(parsed.path)
    if path.startswith("/"):
        path = path[1:]
    else:
        path = posixpath.join(directory, path)
    return posixpath.normpath(path + ("index.html" if not path or path.endswith("/") else ""))


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _pick_runtime() -> str:
    for candidate in ("bun", "node"):
        if path := shutil.which(candidate):
            return path
    raise RuntimeError("Neither bun nor node is available to verify the SSR server")


def verify(output: Path, domestic: bool) -> None:
    output = output.resolve()
    client_dir = output / "client"
    server_entry = output / "server" / "entry.mjs"
    db_path = output / "data" / "icexiv.sqlite"
    receipt_path = output / "data" / "prepared.json"
    docs_path = output / "data" / "documents.json"

    for required in (server_entry, db_path, receipt_path, docs_path):
        assert required.is_file(), f"Missing release artifact: {required}"
    assert client_dir.is_dir(), f"Missing client asset directory: {client_dir}"

    ids, items = prepared_catalog()
    quests = prepared_quests()
    npcs = prepared_npcs()
    emotes = prepared_emotes()
    leves = prepared_leves()
    assert quests is not None, "Missing prepared quests metadata"

    # Verify bundled SQLite matches prepared catalog.
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        db_item_count = conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]
        db_quest_count = conn.execute("SELECT COUNT(*) FROM quests").fetchone()[0]
        db_recipe_count = conn.execute("SELECT COUNT(*) FROM recipes").fetchone()[0]
        has_v2 = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'item_relations'").fetchone()
        )
        has_shops = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shop_trades'").fetchone()
        )
        has_maps = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'maps'").fetchone()
        )
        has_npcs = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'npcs'").fetchone()
        )
        has_emotes = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emotes'").fetchone()
        )
        has_leves = bool(
            conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leves'").fetchone()
        )
        assert db_item_count == len(ids), f"SQLite items count mismatch: {db_item_count} != {len(ids)}"
        assert db_quest_count == len(quests["items"]), "SQLite quests count mismatch"
        assert db_recipe_count > 0, "SQLite recipes table is empty"
        if has_v2:
            db_rel_count = conn.execute("SELECT COUNT(*) FROM item_relations").fetchone()[0]
            assert db_rel_count > 0, "SQLite item_relations table is empty"
        if has_shops:
            db_shop_count = conn.execute("SELECT COUNT(*) FROM shops").fetchone()[0]
            db_trade_count = conn.execute("SELECT COUNT(*) FROM shop_trades").fetchone()[0]
            assert db_shop_count > 0 and db_trade_count > 0, "SQLite shops/shop_trades tables are empty"
        if has_maps:
            db_map_count = conn.execute("SELECT COUNT(*) FROM maps").fetchone()[0]
            assert db_map_count > 100, f"SQLite maps table unexpectedly small: {db_map_count}"
        db_npc_count = 0
        if has_npcs:
            db_npc_count = conn.execute("SELECT COUNT(*) FROM npcs").fetchone()[0]
            assert npcs is not None and db_npc_count == len(npcs["items"]), (
                f"SQLite npcs count mismatch: {db_npc_count}"
            )
        db_emote_count = 0
        if has_emotes:
            db_emote_count = conn.execute("SELECT COUNT(*) FROM emotes").fetchone()[0]
            assert emotes is not None and db_emote_count == len(emotes["items"]), (
                f"SQLite emotes count mismatch: {db_emote_count}"
            )
        db_leve_count = 0
        if has_leves:
            db_leve_count = conn.execute("SELECT COUNT(*) FROM leves").fetchone()[0]
            assert leves is not None and db_leve_count == len(leves["items"]), (
                f"SQLite leves count mismatch: {db_leve_count}"
            )
    finally:
        conn.close()

    client_files = {
        (Path(folder, name).relative_to(client_dir)).as_posix()
        for folder, _, names in os.walk(client_dir)
        for name in names
    }
    documents = json.loads(docs_path.read_text(encoding="utf-8"))
    changelog = sorted(slug.removeprefix("changelog/") for slug in documents if slug.startswith("changelog/"))
    document_routes = sorted(slug for slug in documents if not slug.startswith("changelog/"))

    expected_static_html = {
        *(f"updates/{slug}.html" for slug in changelog),
        *(f"docs/{slug}.html" for slug in document_routes),
    }
    actual_static_html = {p for p in client_files if p.endswith(".html")}
    assert actual_static_html == expected_static_html, (
        f"Prerendered HTML mismatch: missing={sorted(expected_static_html - actual_static_html)[:10]}, "
        f"extra={sorted(actual_static_html - expected_static_html)[:10]}"
    )

    asset_path = items["assetPath"]
    index = json.loads((client_dir / asset_path / "index.json").read_bytes())
    assert [row[0] for row in index] == ids
    assert all(isinstance(row[3], int) and row[3] >= 0 for row in index)
    assert f"{asset_path}/filters.json" in client_files
    assert f"{quests['assetPath']}/index.json" in client_files
    assert f"{quests['assetPath']}/filters.json" in client_files
    assert f"{quests['assetPath']}/graph.json" in client_files
    if npcs is not None and npcs["assetPath"]:
        assert f"{npcs['assetPath']}/index.json" in client_files
        assert f"{npcs['assetPath']}/filters.json" in client_files
    if emotes is not None and emotes["assetPath"]:
        assert f"{emotes['assetPath']}/index.json" in client_files
        assert f"{emotes['assetPath']}/filters.json" in client_files
    if leves is not None and leves["assetPath"]:
        assert f"{leves['assetPath']}/index.json" in client_files
        assert f"{leves['assetPath']}/filters.json" in client_files
    atlas = json.loads((client_dir / quests["assetPath"] / "graph.json").read_bytes())
    assert atlas["meta"]["questCount"] == len(quests["items"])
    assert len(atlas["nodes"]) == len(quests["items"])
    version_ids = [row[0] for row in atlas["versions"]]
    assert version_ids == sorted(version_ids) and len(version_ids) >= 6
    main_x = [row[11] for row in atlas["nodes"] if row[2] == 0]
    other_x = [row[11] for row in atlas["nodes"] if row[2] != 0]
    assert max(main_x) < min(other_x), "Main storyline must remain left of other quests"
    assert not (client_dir / "_analytics").exists(), "Analytics must be served by the origin"
    assert ("police-beian.png" in client_files) == domestic

    # Boot the standalone SSR server from /tmp so bundle-relative data resolution is tested.
    runtime = _pick_runtime()
    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    env = {
        k: v for k, v in os.environ.items()
        if k not in ("ICEXIV_DB_PATH", "ICEXIV_DATA_DIR")
    }
    env.update({"HOST": "127.0.0.1", "PORT": str(port), "NODE_ENV": "production"})
    proc = subprocess.Popen(
        [runtime, str(server_entry)],
        cwd="/tmp",
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    opener = build_opener(_NoRedirect)

    def fetch(path: str):
        try:
            with opener.open(base + path, timeout=10) as resp:
                return resp.status, dict(resp.headers), resp.read().decode("utf-8", "replace")
        except HTTPError as err:
            return err.code, dict(err.headers), err.read().decode("utf-8", "replace")

    try:
        ready = False
        for _ in range(50):
            if proc.poll() is not None:
                raise RuntimeError(f"SSR server exited early: {proc.stderr.read()}")
            try:
                status, _, body = fetch("/healthz")
                if status == 200 and json.loads(body).get("ok"):
                    ready = True
                    break
            except OSError:
                pass
            time.sleep(0.1)
        assert ready, "SSR server failed to become healthy on /healthz"

        # Check redirects & 404s.
        first_series = quests["series"][0][0]
        redirects = [
            ("/items", "/items/index.html"),
            ("/items/", "/items/index.html"),
            ("/items/708", "/items/708.html"),
            ("/items/page/2", "/items/page/2.html"),
            ("/items/page/1.html", "/items/index.html"),
            ("/quests", "/quests/index.html"),
            ("/quests/65537", "/quests/index.html?quest=65537"),
            ("/quests/65537.html", "/quests/index.html?quest=65537"),
            (f"/quests/series/{first_series}", f"/quests/series/{first_series}.html"),
            ("/labs/quest-atlas", "/labs/quest-atlas.html"),
            ("/docs/renderer", "/docs/renderer.html"),
        ]
        if has_npcs:
            redirects.extend([
                ("/npcs", "/npcs/index.html"),
                ("/npcs/", "/npcs/index.html"),
                ("/npcs/1000100", "/npcs/1000100.html"),
                ("/npcs/page/2", "/npcs/page/2.html"),
                ("/npcs/page/1.html", "/npcs/index.html"),
            ])
        if has_emotes:
            redirects.extend([
                ("/emotes", "/emotes/index.html"),
                ("/emotes/", "/emotes/index.html"),
                ("/emotes/158", "/emotes/158.html"),
            ])
        if has_leves:
            redirects.extend([
                ("/leves", "/leves/index.html"),
                ("/leves/", "/leves/index.html"),
                ("/leves/1635", "/leves/1635.html"),
            ])
        for path, expected_loc in redirects:
            status, headers, _ = fetch(path)
            loc = headers.get("Location") or headers.get("location")
            assert status == 301 and loc == expected_loc, f"{path}: expected 301 -> {expected_loc}, got {status} -> {loc}"

        missing_paths = [
            "/items/99999999.html",
            "/items/page/99999.html",
            "/quests/index.html?quest=99999999",
            "/quests/series/doesnotexist.html",
        ]
        if has_npcs:
            missing_paths.extend([
                "/npcs/99999999.html",
                "/npcs/page/99999.html",
            ])
        if has_emotes:
            missing_paths.append("/emotes/99999999.html")
        if has_leves:
            missing_paths.append("/leves/99999999.html")
        for missing in missing_paths:
            status, _, _ = fetch(missing)
            assert status == 404, f"{missing}: expected 404, got {status}"

        # Check unified relations pagination API and compatibility recipes API on Fire Crystal (item 10) and Allagan Silver Piece (item 5825).
        status, _, body = fetch("/api/items/10/relations.json?direction=use&kind=recipe&offset=48&limit=10")
        assert status == 200, f"relations API returned {status}"
        api_data = json.loads(body)
        assert api_data["total"] > 100 and len(api_data["entries"]) == 10

        if has_v2:
            status, _, body = fetch("/api/items/5825/relations.json?direction=source&kind=quest&offset=24&limit=10")
            assert status == 200, f"quest source relations API returned {status}"
            q_api_data = json.loads(body)
            assert q_api_data["total"] > 50 and len(q_api_data["entries"]) == 10

        if has_shops:
            status, _, body = fetch("/api/items/1/relations.json?direction=use&kind=shop_gil&offset=48&limit=10")
            assert status == 200, f"gil shop use relations API returned {status}"
            gil_api = json.loads(body)
            assert gil_api["total"] > 5000 and len(gil_api["entries"]) == 10

            status, _, body = fetch("/api/items/28/relations.json?direction=use&kind=shop_exchange&offset=48&limit=10")
            assert status == 200, f"exchange shop use relations API returned {status}"
            ex_api = json.loads(body)
            assert ex_api["total"] > 1000 and len(ex_api["entries"]) == 10

            status, _, body = fetch("/api/items/4551/relations.json?direction=source&kind=shop_gil&offset=0&limit=10")
            assert status == 200, f"gil shop source relations API returned {status}"
            pot_api = json.loads(body)
            assert pot_api["total"] >= 1 and len(pot_api["entries"][0]["npcs"]) > 3

        if has_maps:
            status, _, body = fetch("/api/maps/2.json")
            assert status == 200, f"map API returned {status}"
            map_api = json.loads(body)
            assert map_api["texId"] == "f1t1/00" and map_api["sizeFactor"] == 200 and len(map_api["markers"]) >= 2

            status, _, _ = fetch("/api/maps/99999999.json")
            assert status == 404, f"missing map API expected 404, got {status}"

        status, _, body = fetch("/api/items/10/recipes.json?mode=uses&offset=48&limit=10")
        assert status == 200, f"recipes compat API returned {status}"
        compat_data = json.loads(body)
        assert compat_data["total"] == api_data["total"] and len(compat_data["entries"]) == 10

        # Check Phase 1 Wardrobe SSR JSON API & error codes.
        status, headers, body = fetch("/api/items/30690/wardrobe.json")
        assert status == 200, f"wardrobe API 30690 returned {status}"
        w30690 = json.loads(body)
        assert w30690["current"]["id"] == 30690
        assert w30690["set"] and len(w30690["set"]["members"]) == 5
        assert any(v["id"] == 30685 for v in w30690["sameModel"]["variants"])
        cc = headers.get("Cache-Control") or headers.get("cache-control") or ""
        assert "s-maxage=86400" in cc, f"wardrobe API missing edge Cache-Control: {cc}"

        status, _, body = fetch("/api/items/2900/wardrobe.json")
        assert status == 200, f"wardrobe API 2900 returned {status}"
        w2900 = json.loads(body)
        assert w2900["set"] and len(w2900["set"]["members"]) == 5
        assert any(m["id"] == 3223 for m in w2900["set"]["members"])
        assert w2900["sameModel"]["exact"][0]["id"] == 8406

        status, _, body = fetch("/api/items/42773/wardrobe.json")
        assert status == 200, f"wardrobe API 42773 returned {status}"
        w42773 = json.loads(body)
        assert w42773["weaponSeries"] and len(w42773["weaponSeries"]["members"]) == 22
        assert any(m["id"] == 42794 for m in w42773["weaponSeries"]["members"])

        status, _, _ = fetch("/api/items/not-a-number/wardrobe.json")
        assert status == 400, f"wardrobe API invalid id expected 400, got {status}"
        status, _, _ = fetch("/api/items/1/wardrobe.json")
        assert status == 404, f"wardrobe API non-wearable id expected 404, got {status}"
        status, _, _ = fetch("/api/items/99999999/wardrobe.json")
        assert status == 404, f"wardrobe API missing id expected 404, got {status}"

        # Inspect HTML pages (home, catalogs, representative items/quests, all prerendered docs & updates).
        status, _, home_html = fetch("/")
        assert status == 200
        home = Links(read_media=True)
        home.feed(home_html)

        pages_to_check = [
            ("index.html", "/"),
            ("index.html", "/index.html"),
            ("items/index.html", "/items/index.html"),
            ("items/page/2.html", "/items/page/2.html"),
            (f"items/page/{items['pageCount']}.html", f"/items/page/{items['pageCount']}.html"),
            ("items/1.html", "/items/1.html"),
            ("items/10.html", "/items/10.html"),
            ("items/708.html", "/items/708.html"),
            ("items/1602.html", "/items/1602.html"),
            ("items/4639.html", "/items/4639.html"),
            ("items/5825.html", "/items/5825.html"),
            ("items/21080.html", "/items/21080.html"),
            ("quests/index.html", "/quests/index.html"),
            ("quests/page/2.html", "/quests/page/2.html"),
            ("quests/index.html", "/quests/index.html?quest=65537"),
            ("quests/index.html", "/quests/index.html?quest=67749"),
            ("quests/index.html", "/quests/index.html?quest=67826"),
            (f"quests/series/{first_series}.html", f"/quests/series/{first_series}.html"),
            ("labs/quest-atlas.html", "/labs/quest-atlas.html"),
            *(
                [
                    ("npcs/index.html", "/npcs/index.html"),
                    ("npcs/page/2.html", "/npcs/page/2.html"),
                    ("npcs/1000100.html", "/npcs/1000100.html"),
                ]
                if has_npcs
                else []
            ),
            *(
                [
                    ("emotes/index.html", "/emotes/index.html"),
                    ("emotes/158.html", "/emotes/158.html"),
                    ("emotes/113.html", "/emotes/113.html"),
                    ("emotes/207.html", "/emotes/207.html"),
                    ("items/30111.html", "/items/30111.html"),
                ]
                if has_emotes
                else []
            ),
            *(
                [
                    ("leves/index.html", "/leves/index.html"),
                    ("leves/1635.html", "/leves/1635.html"),
                    ("leves/911.html", "/leves/911.html"),
                    ("leves/794.html", "/leves/794.html"),
                    ("npcs/1037263.html", "/npcs/1037263.html"),
                ]
                if has_leves
                else []
            ),
            *((p, "/" + p) for p in sorted(expected_static_html)),
        ]

        for logical_path, url_path in pages_to_check:
            status, _, html = fetch(url_path)
            assert status == 200, f"{url_path}: expected 200, got {status}"
            parser = Links()
            parser.feed(html)
            assert parser.trackers == ([TRACKER_ATTRS] if domestic else []), (url_path, parser.trackers)
            assert parser.registration == domestic, url_path
            directory, name = posixpath.split(logical_path)
            if directory == "items" and name != "index.html":
                assert "item-fields" in parser.ids, f"{url_path}: missing static item facts"
            elif directory == "npcs" and name != "index.html":
                assert "npc-fields" in parser.ids, f"{url_path}: missing static npc facts"
            elif directory == "emotes" and name != "index.html":
                assert "emote-fields" in parser.ids, f"{url_path}: missing static emote facts"
            elif directory == "leves" and name != "index.html":
                assert "leve-fields" in parser.ids, f"{url_path}: missing static leve facts"
            elif url_path.startswith("/quests/index.html?quest="):
                assert parser.quest_fallback, f"{url_path}: missing static quest relations"
            elif logical_path == "labs/quest-atlas.html":
                assert {"quest-atlas", "atlas-canvas", "atlas-inspector"} <= parser.ids, f"{url_path}: missing atlas UI"
            if parser.preview:
                assert "model-sdk/icexiv-viewport.js" in client_files, f"{url_path}: missing renderer SDK"
            for url in parser.urls:
                if domestic and url == TRACKER_SRC:
                    continue  # Served by the origin, outside the SSR archive.
                target = _local_target(directory, url)
                if url in parser.media_urls and url.startswith(home.media_bases):
                    continue
                if target is None or target in client_files or _SSR_ROUTE_RE.match(target):
                    continue
                raise AssertionError(f"{url_path}: {url} -> unresolved target {target}")

        print(
            f"Verified SSR release ({db_item_count:,} items, {db_quest_count:,} quests, {db_npc_count:,} npcs, "
            f"{db_emote_count:,} emotes, {db_leve_count:,} leves, {len(expected_static_html)} prerendered pages, "
            f"{len(pages_to_check)} live HTTP checks via {Path(runtime).name})"
        )
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--domestic", action="store_true")
    args = cli.parse_args()
    verify(args.output, args.domestic)
