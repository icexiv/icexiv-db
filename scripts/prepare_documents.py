"""Adapt the pinned Notist CLI's document fragments to the Astro content boundary.

A Vite Notist integration can supply this same HTML/metadata/resource contract
directly, including transitive .not/data/JS/CSS watch dependencies. No database
row or site layout goes through the document compiler.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def prepare():
    output = ROOT / "notist-output/db-documents"
    local = ROOT / "result-notist/bin/notist"
    notist = os.environ.get("NOTIST") or shutil.which("notist") or (str(local) if local.is_file() else None)
    if not notist:
        raise SystemExit("需要 Notist 编译手写文档。请进入 nix develop，或设置 NOTIST=/path/to/notist。")
    shutil.rmtree(output, ignore_errors=True)
    subprocess.run([notist, "build", "-j", "2"], cwd=ROOT, check=True)

    # Preserve Notist's relative links. The public resource tree has exactly
    # the same layout relative to /docs/<slug>.html on both deployment bases.
    assets = ROOT / "static/docs"
    shutil.rmtree(assets, ignore_errors=True)
    docs = {}
    for path in sorted(output.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(output)
        if path.suffix == ".html":
            docs[rel.with_suffix("").as_posix()] = json.loads(path.read_text(encoding="utf-8"))
        else:
            (assets / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, assets / rel)
    if "renderer" not in docs:
        raise ValueError("Missing renderer document")
    target = ROOT / "content/.data/documents.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(docs, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    prepare()
