"""Prepare Notist article fragments, complete book chapters and their assets for Astro."""
import gzip
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ROUTES_DATA = ROOT / "cdn/data/db/item-routes.json"


def write_if_changed(path, data):
    if path.is_file() and path.read_bytes() == data:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".notist-", delete=False)
    pending = Path(tmp.name)
    try:
        with tmp:
            tmp.write(data)
        pending.chmod(0o644)
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)


def publish_documents(output, assets, target, *, extra_assets=None):
    docs = {}
    resources = {}
    for path in sorted(output.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(output)
        if path.suffix == ".html":
            docs[rel.with_suffix("").as_posix()] = json.loads(path.read_text(encoding="utf-8"))
        else:
            resources[rel] = path
    if "renderer" not in docs:
        raise ValueError("Missing renderer document")

    # Vite watches these directories and indexes public URLs on add/unlink.
    # Keep the directories and unchanged files in place even on a full rebuild.
    previous = {
        path.relative_to(assets) for path in assets.rglob("*")
        if path.is_file() and not path.name.startswith(".notist-")
    }
    for rel, path in resources.items():
        write_if_changed(assets / rel, path.read_bytes())
    extra = extra_assets or {}
    for rel, payload in extra.items():
        write_if_changed(assets / rel, payload)
    write_if_changed(target, json.dumps(docs, ensure_ascii=False).encode("utf-8"))
    for rel in previous - (resources.keys() | extra.keys()):
        (assets / rel).unlink(missing_ok=True)


def prepare():
    local = ROOT / "result-notist/bin/notist"
    notist = os.environ.get("NOTIST") or shutil.which("notist") or (str(local) if local.is_file() else None)
    if not notist:
        raise SystemExit("需要 Notist 编译手写文档。请进入 nix develop，或设置 NOTIST=/path/to/notist。")
    extra_assets = {}
    if ROUTES_DATA.is_file():
        extra_assets[Path("item-routes.json.gz")] = gzip.compress(
            ROUTES_DATA.read_bytes(), compresslevel=9, mtime=0
        )
    # A dev refresh and a site build can compile the same sources at the same time.
    with tempfile.TemporaryDirectory(prefix="icexiv-notist-") as output:
        subprocess.run([notist, "build", "-j", "2", "--out-dir", output], cwd=ROOT, check=True)
        publish_documents(
            Path(output),
            ROOT / "static/docs",
            ROOT / "content/.data/documents.json",
            extra_assets=extra_assets,
        )


if __name__ == "__main__":
    prepare()
