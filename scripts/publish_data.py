#!/usr/bin/env python3
"""Publish cdn/data/* to the Volcengine TOS /data prefix."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys

try:
    from scripts.tos_client import ObjectMeta, TosClient, join_prefix, load_dotenv
except ModuleNotFoundError:
    from tos_client import ObjectMeta, TosClient, join_prefix, load_dotenv


ROOT = Path(__file__).resolve().parents[1]
JSON_CACHE = "no-cache"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "cdn/data")
    parser.add_argument("--prefix", default="data")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--github-output", action="store_true")
    return parser.parse_args(argv)


def collect_entries(data_dir: Path) -> list[tuple[str, bytes]]:
    manifest_path = data_dir / "manifest.json"
    manifest_raw = manifest_path.read_bytes()
    manifest = json.loads(manifest_raw)
    files = manifest.get("files")
    if not isinstance(files, dict) or not files:
        raise ValueError(f"{manifest_path} is missing files")

    entries: list[tuple[str, bytes]] = []
    seen: set[str] = set()
    for name, meta in files.items():
        if not isinstance(meta, dict) or not isinstance(meta.get("path"), str):
            raise ValueError(f"{manifest_path}: invalid file entry {name!r}")
        rel = meta["path"].lstrip("/")
        if rel == "manifest.json" or rel in seen or ".." in Path(rel).parts:
            raise ValueError(f"{manifest_path}: invalid file path {rel!r}")
        seen.add(rel)
        raw = (data_dir / rel).read_bytes()
        expected_sha = meta.get("sha256")
        if expected_sha and hashlib.sha256(raw).hexdigest() != expected_sha:
            raise ValueError(f"Local file SHA-256 mismatch: {rel}")
        expected_bytes = meta.get("bytes")
        if expected_bytes is not None and len(raw) != expected_bytes:
            raise ValueError(f"Local file size mismatch: {rel}")
        entries.append((rel, raw))

    # Publish manifest.json last so readers never observe a manifest pointing to unuploaded files.
    entries.append(("manifest.json", manifest_raw))
    return entries


def _write_github_output(changed: bool) -> None:
    target = os.environ.get("GITHUB_OUTPUT")
    if not target:
        return
    with Path(target).open("a", encoding="utf-8") as handle:
        handle.write(f"changed={'true' if changed else 'false'}\n")


def _content_type(rel: str) -> str:
    if rel.endswith(".sqlite"):
        return "application/vnd.sqlite3"
    return "application/json; charset=utf-8"


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    entries = collect_entries(args.data_dir)

    load_dotenv(ROOT / ".env")
    client = TosClient.from_env()
    pending = []
    for rel, raw in entries:
        payload = gzip.compress(raw, compresslevel=9, mtime=0)
        etag = hashlib.md5(payload, usedforsecurity=False).hexdigest()
        cache = "no-cache" if rel == "manifest.json" else JSON_CACHE
        meta = ObjectMeta(_content_type(rel), cache, "gzip")
        key = join_prefix(args.prefix, rel)
        remote = client.head_object(key)
        unchanged = (
            remote is not None
            and remote.etag == etag
            and remote.size == len(payload)
            and remote.content_type == meta.content_type
            and remote.cache_control == meta.cache_control
            and remote.content_encoding == meta.content_encoding
        )
        pending.append((rel, key, payload, etag, meta, unchanged))

    planned = sum(not item[-1] for item in pending)
    skipped = len(pending) - planned
    print(f"Plan: upload={planned} skip={skipped} dry_run={args.dry_run}", flush=True)
    if args.dry_run:
        if args.github_output:
            _write_github_output(planned > 0)
        return 0

    uploaded = 0
    for rel, key, payload, etag, meta, unchanged in pending:
        if unchanged:
            print(f"Skip {key}", flush=True)
            continue
        head = client.put_object(key, payload, meta)
        if head.etag != etag or head.size != len(payload):
            raise RuntimeError(f"Uploaded object verification failed: {key}")
        if (
            head.content_type != meta.content_type
            or head.cache_control != meta.cache_control
            or head.content_encoding != meta.content_encoding
        ):
            raise RuntimeError(f"Uploaded object metadata verification failed: {key}")
        uploaded += 1
        print(f"Uploaded {key} ({len(payload)} bytes)", flush=True)

    if args.github_output:
        _write_github_output(uploaded > 0)
    print(f"Done (uploaded={uploaded}, skipped={skipped})", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("Interrupted", file=sys.stderr)
        raise SystemExit(130)
    except Exception as error:
        print(f"publish_data: {error}", file=sys.stderr)
        raise SystemExit(1)
