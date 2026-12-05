"""Check the entire static release at its actual deployment base, without a server."""
import argparse
from functools import lru_cache
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
from urllib.parse import unquote, urlsplit

from export_loader import RECIPE_SHARD, RELATIONS_PER_SHARD, ROOT, prepared_catalog, prepared_quests


class Links(HTMLParser):
    def __init__(self, item_assets, *, read_media=False):
        super().__init__()
        self.urls = set()
        self.item_assets = item_assets
        self.shards = set()
        self.ids = set()
        self.quest_fallback = False
        self.preview = False
        self.read_media = read_media
        self.in_config = False
        self.media_bases = ()
        self.media_urls = set()
        self.tracker = False
        self.registration = False

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        for key in ("href", "src", "action", "data-index", "data-index-url", "data-filters-url", "data-catalog-url"):
            if url := attrs.get(key):
                self.urls.add(url)
        if id_ := attrs.get("id"):
            self.ids.add(id_)
        if tag == "script" and self.read_media and attrs.get("id") == "site-assets":
            self.in_config = True
        if tag == "script" and attrs.get("src", "").endswith("/_analytics/tracker.js"):
            self.tracker = True
        if tag == "a" and attrs.get("href") == "https://beian.miit.gov.cn/":
            self.registration = True
        if tag in ("img", "audio"):
            self.media_urls.add(attrs.get("src"))
        elif tag == "a" and "portrait-open" in attrs.get("class", "").split():
            self.media_urls.add(attrs.get("href"))
        if tag == "db-recipe-panel":
            self.shards.add(f"{self.item_assets}/recipes/{int(attrs['data-id']) // RECIPE_SHARD}.json")
        elif tag == "db-gear-group":
            self.shards.add(f"{self.item_assets}/relations/{int(attrs['data-key']) // RELATIONS_PER_SHARD}.json")
        elif tag == "db-quest-graph":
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
            self.media_bases = tuple(config[k].rstrip("/") + "/" for k in ("icons", "portraits", "orchestrion")
                                     if config.get(k, "").startswith("/"))

    def handle_endtag(self, tag):
        if tag == "script":
            self.in_config = False


@lru_cache(maxsize=32768)
def local_target(directory, url, base):
    parsed = urlsplit(url)
    if parsed.scheme or parsed.netloc or not parsed.path:
        return None
    path = unquote(parsed.path)
    if path.startswith("/"):
        if not path.startswith(base):
            raise ValueError(f"{url}: URL escapes site base {base}")
        path = path[len(base):]
    else:
        path = posixpath.join(directory, path)
    return posixpath.normpath(path + ("index.html" if not path or path.endswith("/") else ""))


def verify(output, base, domestic):
    ids, items = prepared_catalog()
    quests = prepared_quests()
    files = {(Path(folder, name).relative_to(output)).as_posix()
             for folder, _, names in os.walk(output) for name in names}
    documents = json.loads((ROOT / "content/.data/documents.json").read_text())
    changelog = [slug.removeprefix("changelog/") for slug in documents if slug.startswith("changelog/")]
    document_routes = [slug for slug in documents if not slug.startswith("changelog/")]
    expected = {"index.html", *(f"updates/{slug}.html" for slug in changelog),
                *(f"docs/{slug}.html" for slug in document_routes)}
    asset_path = items["assetPath"]
    index = json.loads((output / asset_path / "index.json").read_bytes())
    assert [row[0] for row in index] == ids
    assert all(isinstance(row[3], int) and row[3] >= 0 for row in index)
    for section, records, metadata in [("items", ids, items), ("quests", quests["items"], quests)]:
        expected.update(f"{section}/{id_}.html" for id_ in records)
        expected.add(f"{section}/index.html")
        expected.update(f"{section}/page/{n}.html" for n in range(2, metadata["pageCount"] + 1))
    expected.update(f"quests/series/{slug}.html" for slug, _, _ in quests["series"])
    actual = {p for p in files if p.endswith(".html")}
    assert actual == expected, f"HTML route mismatch: missing={sorted(expected-actual)[:10]}, extra={sorted(actual-expected)[:10]}"
    assert ("_analytics/tracker.js" in files) == domestic and ("police-beian.png" in files) == domestic
    home = Links(asset_path, read_media=True)
    home.feed((output / "index.html").read_text(encoding="utf-8"))

    for path in sorted(actual):
        html = (output / path).read_text(encoding="utf-8")
        parser = Links(asset_path)
        parser.feed(html)
        assert parser.tracker == domestic and parser.registration == domestic, path
        directory, name = posixpath.split(path)
        if directory == "items" and name != "index.html":
            assert "item-fields" in parser.ids, f"{path}: missing static item facts"
        elif directory == "quests" and name != "index.html":
            assert parser.quest_fallback, f"{path}: missing static quest relations"
        if parser.preview:
            assert "model-sdk/icexiv-viewport.js" in files, f"{path}: missing renderer SDK"
        for target in parser.shards:
            assert target in files, f"{path}: missing shard {target}"
        for url in parser.urls:
            target = local_target(directory, url, base)
            # A configured same-origin game-media mount is served separately
            # from the static release, just like an absolute HTTPS CDN base.
            if url in parser.media_urls and url.startswith(home.media_bases):
                continue
            assert target is None or target in files, f"{path}: {url} -> missing {target}"
    print(f"Verified {len(actual):,} HTML routes, static fallbacks, graph links and data shards at {base}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--base", default="/")
    cli.add_argument("--domestic", action="store_true")
    args = cli.parse_args()
    verify(args.output, "/" + args.base.strip("/") + "/" if args.base.strip("/") else "/", args.domestic)
