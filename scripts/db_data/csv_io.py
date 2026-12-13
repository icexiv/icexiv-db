"""CSV parsing, scalar conversion, hashing, and 1-record-per-line JSON serialization."""

from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path
from typing import Iterator


def sheet(path: Path) -> Iterator[dict[str, str]]:
    """Yield dict rows from a 2-row EXDSchema FFXIV datamining CSV."""
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = csv.reader(f)
        header = next(rows, None)
        next(rows, None)  # type row
        if not header:
            return
        for row in rows:
            yield dict(zip(header, row))


def raw_rows(path: Path) -> tuple[list[str], list[list[str]]]:
    """Read a 2-row EXDSchema CSV keeping positional columns."""
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    if len(rows) < 2:
        return [], []
    return rows[0], rows[2:]


def find_col(header: list[str] | dict[str, int], name: str, default: int = -1) -> int:
    """Return the column index for ``name``, or ``default``."""
    if isinstance(header, dict):
        return header.get(name, default)
    try:
        return header.index(name)
    except ValueError:
        return default


def as_int(row: dict[str, str], col: str, default: int = 0) -> int:
    raw = row.get(col, "")
    if raw in ("", None):
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def as_flag(row: dict[str, str], col: str) -> bool:
    return row.get(col, "") == "True"


def pack_model(raw: str) -> int:
    """Pack an EXDSchema quad string ``'a, b, c, d'`` (or decimal int) into u64."""
    text = (raw or "").strip()
    if not text:
        return 0
    if "," not in text:
        try:
            return int(text)
        except ValueError:
            return 0
    parts = [int(p.strip()) for p in text.split(",")]
    while len(parts) < 4:
        parts.append(0)
    a, b, c, d = (p & 0xFFFF for p in parts[:4])
    return a | (b << 16) | (c << 32) | (d << 48)


def sha256_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def file_sha256(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write_lined_json(
    path: Path,
    data: dict,
    *,
    list_keys: tuple[str, ...] = (),
    map_keys: tuple[str, ...] = (),
) -> bytes:
    """Write standard JSON with 1 record per line inside designated arrays/dicts for clean git diffs."""
    parts = ["{\n"]
    keys = list(data.keys())
    for idx, key in enumerate(keys):
        val = data[key]
        comma = "," if idx + 1 < len(keys) else ""
        key_json = json.dumps(key, ensure_ascii=False)
        if key in list_keys and isinstance(val, list):
            if not val:
                parts.append(f"  {key_json}: []{comma}\n")
            else:
                parts.append(f"  {key_json}: [\n")
                for i, elem in enumerate(val):
                    ec = "," if i + 1 < len(val) else ""
                    parts.append("    " + json.dumps(elem, ensure_ascii=False, separators=(",", ":")) + ec + "\n")
                parts.append(f"  ]{comma}\n")
        elif key in map_keys and isinstance(val, dict):
            if not val:
                parts.append(f"  {key_json}: {{}}{comma}\n")
            else:
                parts.append(f"  {key_json}: {{\n")
                items = list(val.items())
                for i, (mk, mv) in enumerate(items):
                    ec = "," if i + 1 < len(items) else ""
                    parts.append(
                        "    "
                        + json.dumps(str(mk), ensure_ascii=False)
                        + ": "
                        + json.dumps(mv, ensure_ascii=False, separators=(",", ":"))
                        + ec + "\n"
                    )
                parts.append(f"  }}{comma}\n")
        else:
            parts.append(f"  {key_json}: " + json.dumps(val, ensure_ascii=False, separators=(",", ":")) + f"{comma}\n")
    parts.append("}\n")
    raw = "".join(parts).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(raw)
    tmp.replace(path)
    return raw
