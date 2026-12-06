"""Export emote action programs from SQLite for the db-assets VFS crawler.

The renderer's ``icexiv-action`` tool owns TMB/PAP/AVFX decoding. This script
maps item previews to timelines, emits per-clade programs, and resolves the
hand-prop attachment tables used by the web preview builder.
"""

import argparse
import json
import math
from pathlib import Path
import re
import sqlite3
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


class Vfs:
    def __init__(self, assets: Path):
        self.assets = assets
        manifest = json.loads((assets / "manifest.json").read_bytes())
        self.root = manifest["vfsRoot"]
        self.nodes = {}

    def _path(self, kind: str, sha: str, suffix: str = "") -> Path:
        return self.assets / kind / sha[:2] / f"{sha}{suffix}"

    def lookup(self, path: str) -> str | None:
        path = path.strip().replace("\\", "/").lower()
        sha = self.root
        while True:
            if sha not in self.nodes:
                self.nodes[sha] = json.loads(self._path("index", sha, ".json").read_bytes())
            node = self.nodes[sha]
            if node["kind"] == "leaf":
                return node["entries"].get(path)
            if node["kind"] != "node":
                raise ValueError(f"invalid VFS node {sha}")
            keys = node["keys"]
            lo, hi = 0, len(keys)
            while lo < hi:
                mid = (lo + hi) // 2
                if keys[mid] <= path:
                    lo = mid + 1
                else:
                    hi = mid
            sha = node["children"][lo]

    def read(self, path: str) -> bytes:
        sha = self.lookup(path)
        if not sha:
            raise FileNotFoundError(path)
        return self._path("blobs", sha).read_bytes()


def read_cstring(data: bytes, offset: int) -> str:
    end = data.find(b"\0", offset)
    if end < 0:
        end = len(data)
    return data[offset:end].decode("utf-8")


def read_tag4(data: bytes, offset: int) -> str:
    raw = data[offset:offset + 4].rstrip(b"\0")
    return raw[::-1].decode("ascii")


def parse_wtd(data: bytes) -> list[tuple[int, str]]:
    version, count = struct.unpack_from("<HH", data)
    if version != 1 or len(data) < 4 + 8 * count:
        raise ValueError("unsupported attach.wtd")
    return [
        (struct.unpack_from("<I", data, 4 + 8 * i)[0], read_tag4(data, 8 + 8 * i))
        for i in range(count)
    ]


def trs_matrix(scale, x, y, z, rx, ry, rz):
    a, b, c = math.cos(rx), math.cos(ry), math.cos(rz)
    u, v, w = math.sin(rx), math.sin(ry), math.sin(rz)
    return [
        c * b * scale, w * b * scale, -v * scale, 0,
        (c * v * u - w * a) * scale, (w * v * u + c * a) * scale, b * u * scale, 0,
        (c * v * a + w * u) * scale, (w * v * a - c * u) * scale, b * a * scale, 0,
        x, y, z, 1,
    ]


def parse_atch(data: bytes) -> dict[str, list[dict | None]]:
    count, states = struct.unpack_from("<HH", data)
    start = 36 + 4 * count
    rows = {}
    for i in range(count):
        key = read_tag4(data, 4 + 4 * i)
        values = []
        for state in range(states):
            pos = start + 32 * (i * states + state)
            offset, scale, x, y, z, rx, ry, rz = struct.unpack_from("<I7f", data, pos)
            bone = read_cstring(data, offset) if offset < len(data) else ""
            valid = bone and scale != 0 and all(math.isfinite(v) for v in (scale, x, y, z, rx, ry, rz))
            values.append({"anchor": bone, "offset": trs_matrix(scale, x, y, z, rx, ry, rz)} if valid else None)
        rows[key] = values
    return rows


class Attachments:
    def __init__(self, vfs: Vfs):
        self.vfs = vfs
        self.ranges = parse_wtd(vfs.read("chara/xls/weapontype/attach.wtd"))
        self.clades = {}

    def resolve(self, model_main: str, skeleton: str) -> dict:
        match = re.search(r"/c(\d{4})/", skeleton)
        if not match:
            raise ValueError(f"cannot derive clade from {skeleton}")
        clade = f"c{match.group(1)}"
        if clade not in self.clades:
            self.clades[clade] = parse_atch(self.vfs.read(f"chara/xls/attachoffset/{clade}.atch"))
        model = int(model_main) & 0xFFFF
        key = next((key for start, key in reversed(self.ranges) if start <= model), None)
        entry = self.clades[clade].get(key, [None])[0]
        if not entry:
            raise ValueError(f"missing attachment {clade}:{key or model}")
        return entry


def pick_timelines(timelines: list[list]) -> list[int]:
    full = [(row, key) for row, key in timelines if not key.rsplit("/", 1)[-1].startswith(("u_", "add_"))]
    if not full:
        return [timelines[0][0]]
    starts = [row for row, key in full if key.endswith("_start")]
    loops = [row for row, key in full if key.endswith("_loop")]
    ends = [row for row, key in full if key.endswith("_end")]
    sequence = []
    if starts:
        sequence.append(starts[0])
    if loops:
        sequence.append(loops[0])
    if ends:
        sequence.append(ends[0])
    return sequence or [full[0][0]]


def preview_for(bundle: dict) -> dict:
    bindings = []
    seen_targets = set()
    has_full = any(
        [13, 0, 0] in (link.get("conditions") or [])
        for effect in bundle.get("effects", [])
        for link in effect.get("chain", [])
    )
    enabled_tracks = []
    seen_tracks = set()
    for effect in bundle.get("effects", []):
        for target in effect.get("targets", []):
            key = (target["origin"], target["kind"], target["id"])
            if key not in seen_targets:
                seen_targets.add(key)
                bindings.append({"target": target, "position": [0, 0, 0]})
        chain = effect.get("chain", [])
        simplified = any([12, 0, 0] in (link.get("conditions") or []) for link in chain)
        if has_full and simplified:
            continue
        for link in chain:
            if link.get("conditions"):
                track = (link["tmb"], link["track"])
                if track not in seen_tracks:
                    seen_tracks.add(track)
                    enabled_tracks.append([track[0], track[1]])
    return {"units_per_second": 30, "bindings": bindings, "enabled_tracks": enabled_tracks}


def run_export(tool: Path, game: Path, timelines: list[int], race: int, cas: Path) -> dict:
    command = [
        str(tool), "--pack", str(game / "sqpack"),
        "--timelines", ",".join(map(str, timelines)), str(cas), "--actor", str(race),
    ]
    result = subprocess.run(command, check=True, capture_output=True, text=True)
    return json.loads(result.stdout)


def export_item(item_id: int, preview: dict, tool: Path, game: Path, vfs: Vfs, actors: dict) -> dict:
    attachments = Attachments(vfs)
    actor_races = {}
    for key, actor in actors.items():
        match = re.search(r"/c(\d{4})/", actor["sklb"])
        if match:
            actor_races[key] = int(match.group(1))
    races = sorted(set(actor_races.values()))
    if 101 not in races:
        races.insert(0, 101)

    targets = []
    for target in preview["emotes"]:
        timelines = pick_timelines(target["timelines"])
        programs = []
        by_race = {}
        for race in races:
            with tempfile.TemporaryDirectory(prefix="icexiv-action-") as temporary:
                bundle = run_export(tool, game, timelines, race, Path(temporary))
            if bundle.get("unresolvedClips") or not bundle.get("clips"):
                # Some clades do not ship this emote's PAP. The web builder
                # falls back to the default program for those actors.
                continue
            bundle["papSkeletons"] = {clip["name"]: bundle["sklb"] for clip in bundle["clips"]}
            for prop in bundle.get("props", []):
                prop["attachmentBySkeleton"] = {
                    program["bundle"]["sklb"]: attachments.resolve(prop["modelMain"], program["bundle"]["sklb"])
                    for program in programs
                }
                prop["attachmentBySkeleton"][bundle["sklb"]] = attachments.resolve(prop["modelMain"], bundle["sklb"])
                prop["attachment"] = attachments.resolve(prop["modelMain"], bundle["sklb"])
            by_race[race] = len(programs)
            programs.append({"bundle": bundle, "preview": preview_for(bundle)})
        if not programs:
            raise ValueError(f"item {item_id} emote {target['emote']}: no usable program")
        targets.append({
            "emote": target["emote"],
            "name": target["name"],
            "programs": programs,
            "byRace": by_race,
            "actorPrograms": {key: by_race.get(race, -1) for key, race in actor_races.items()},
        })

    # The web builder expects one selected emote program per item. The first
    # target is the default; additional targets remain available to callers.
    default = targets[0]
    default_programs = default["programs"]
    actor_programs = {key: default["byRace"].get(race, -1) for key, race in actor_races.items()}
    return {
        "actorPrograms": actor_programs,
        "bundle": default_programs[0]["bundle"],
        "preview": default_programs[0]["preview"],
        "programs": default_programs,
        "targets": targets,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", type=Path)
    parser.add_argument("--renderer", type=Path, default=ROOT.parent / "icexiv-renderer")
    parser.add_argument("--tool", type=Path)
    parser.add_argument("--data", type=Path, default=ROOT / "cdn/data")
    parser.add_argument("--assets", type=Path, default=ROOT / "cdn/assets")
    parser.add_argument("--output", type=Path, default=ROOT / "sources/actions")
    parser.add_argument("--items", help="comma-separated item IDs")
    args = parser.parse_args()

    game = args.game / "game" if (args.game / "game/sqpack").is_dir() else args.game
    tool = args.tool or args.renderer / "tools/action/target/release/icexiv-action"
    if not tool.is_file():
        raise SystemExit(f"missing {tool}; build tools/action/Cargo.toml first")
    requested = {int(value) for value in args.items.split(",")} if args.items else None
    connection = sqlite3.connect(f"file:{args.data / 'icexiv.sqlite'}?mode=ro", uri=True)
    try:
        rows = connection.execute("SELECT id, preview_json FROM items WHERE preview_json IS NOT NULL ORDER BY id").fetchall()
    finally:
        connection.close()
    vfs = Vfs(args.assets)
    actors = json.loads(vfs.read("_actors.json"))
    args.output.mkdir(parents=True, exist_ok=True)
    written = 0
    for item_id, raw in rows:
        preview = json.loads(raw)
        if preview.get("kind") != "emote" or (requested is not None and item_id not in requested):
            continue
        document = export_item(item_id, preview, tool, game, vfs, actors)
        path = args.output / f"{item_id}.json"
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        temporary.replace(path)
        written += 1
        print(f"{item_id}: {len(document['targets'])} emote target(s)")
    if requested and written != len(requested):
        raise SystemExit(f"wrote {written} manifests for {len(requested)} requested items")


if __name__ == "__main__":
    main()
