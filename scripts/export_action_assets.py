"""Export emote action programs from SQLite for the db-assets VFS importer.

The renderer's ``icexiv-action`` tool owns TMB/PAP/AVFX decoding. This script
maps every timeline-backed emote (and its companion variants) to an emoteId-keyed
manifest (``_emotes/<emoteId>.json``), resolves ``paploadtable.plt`` redirects
across all 18 adult clades, passes default ``--face`` sets for facial animations,
assigns default representative weapons for weapon-stance emotes, and computes
hand-prop attachment tables used by the web preview builder.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import math
from pathlib import Path
import re
import sqlite3
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]

# Emote bitmask flags matching scripts/db_data/emotes.py
FLAG_DRAWS_WEAPON = 1 << 4
FLAG_SHEATHES_WEAPON = 1 << 5

# Representative Paladin sword + shield (already present in VFS) for weapon-stance
# emotes (#110, #121, #122, #138, #237, #238, #318-#320) so characters never swing empty hands.
DEFAULT_WEAPON_PREVIEW = {
    "style": "bt_swd_sld",
    "main": "4295622857",  # #12117 无锋剑柯塔纳（复制品） (w0201b0010v01)
    "sub": "4295688293",   # #12206 神圣盾（复制品） (w0101b0011v01)
    "drawn": True,
}

WEAPON_TIMELINE_RE = re.compile(r"^(?:emote/battle\d+|event/event_bt_(?:active|deactive))$")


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


class PapLoadTable:
    """Binary parser for FFXIV ``chara/xls/animation/paploadtable.plt``."""

    def __init__(self, data: bytes):
        if len(data) < 16:
            raise ValueError("unsupported paploadtable.plt layout")
        entry_count, skel_count = struct.unpack_from("<HH", data, 0)
        style_off, pap_off = struct.unpack_from("<II", data, 8)
        skel_start = 16 + entry_count * 12
        redir_start = skel_start + skel_count * 0xA8
        if len(data) < redir_start or style_off > len(data) or pap_off > len(data):
            raise ValueError("unsupported paploadtable.plt layout")

        self._data = data
        self._style_off = style_off
        self._redir_start = redir_start
        self._entries: dict[tuple[str, str], int] = {}
        for i in range(entry_count):
            off = 16 + i * 12
            soff, poff = struct.unpack_from("<II", data, off + 4)
            style = read_cstring(data, style_off + soff)
            pap = read_cstring(data, pap_off + poff)
            self._entries[(style, pap)] = i

        self._skels: dict[tuple[int, int], tuple[int, tuple[int, ...]]] = {}
        for i in range(skel_count):
            off = skel_start + i * 0xA8
            key, aid, base_blk = struct.unpack_from("<IHH", data, off)
            bitmap = struct.unpack_from("<40I", data, off + 8)
            self._skels[(key, aid)] = (base_blk, bitmap)

    def resolve(self, race_code: int, style: str, rel: str, aid: int = 1, kind: int = 0) -> tuple[int, str, bool]:
        """Resolve a human animation relative path (e.g. ``emote/dance01_loop``) via PLT."""
        clean = rel[:-4] if rel.lower().endswith(".pap") else rel
        idx = self._entries.get((style, clean))
        if idx is None and "/" in clean:
            idx = self._entries.get((style, f"{clean.split('/', 1)[0]}/*"))
        if idx is None:
            return (race_code, style, False)

        skel_key = ((kind << 16) | (race_code & 0xFFFF), aid)
        rec = self._skels.get(skel_key)
        if rec is None:
            return (race_code, style, False)

        base_blk, bitmap = rec
        blk = idx >> 2
        sub = idx & 3
        w32 = blk >> 5
        bit32 = blk & 31
        if w32 >= len(bitmap) or ((bitmap[w32] >> bit32) & 1) == 0:
            return (race_code, style, False)

        rank = sum(bitmap[w].bit_count() for w in range(w32))
        if bit32 > 0:
            rank += (bitmap[w32] & ((1 << bit32) - 1)).bit_count()
        slot = ((base_blk + rank) << 2) + sub
        roff = self._redir_start + slot * 8
        if roff + 8 > len(self._data):
            return (race_code, style, False)
        tkey, _taid, tsoff = struct.unpack_from("<IHH", self._data, roff)
        tsid = tkey & 0xFFFF
        tstyle = read_cstring(self._data, self._style_off + tsoff) or style
        return (tsid, tstyle, True)


class Attachments:
    def __init__(self, vfs: Vfs):
        self.vfs = vfs
        self.ranges = parse_wtd(vfs.read("chara/xls/weapontype/attach.wtd"))
        self.clades: dict[str, dict[str, list[dict | None]]] = {}

    def resolve(self, model_main: str, skeleton: str, state: int = 0) -> dict:
        match = re.search(r"/c(\d{4})/", skeleton)
        if not match:
            raise ValueError(f"cannot derive clade from {skeleton}")
        clade = f"c{match.group(1)}"
        if clade not in self.clades:
            self.clades[clade] = parse_atch(self.vfs.read(f"chara/xls/attachoffset/{clade}.atch"))
        model = int(model_main) & 0xFFFF
        key = next((key for start, key in reversed(self.ranges) if start <= model), None)
        states = self.clades[clade].get(key, [])
        entry = states[state] if 0 <= state < len(states) else None
        if not entry and states:
            entry = states[0]
        if not entry:
            raise ValueError(f"missing attachment {clade}:{key or model}")
        return entry


def human_face_file_base(race_code: int) -> int:
    """Match icexiv-renderer's CharacterCustomize.head -> face set file base."""
    if race_code == 1601:
        return 5
    if race_code in (301, 401):
        return 101
    return 1


def actor_face_set(race_code: int, customize: list[int] | None) -> int:
    head = int(customize[5]) if customize and len(customize) > 5 else 0
    return head + human_face_file_base(race_code)


def pick_timelines(timelines: list[list]) -> list[int]:
    full = [
        (int(entry[0]), str(entry[1]))
        for entry in timelines
        if not str(entry[1]).rsplit("/", 1)[-1].startswith(("u_", "add_"))
    ]
    if not full:
        return [int(timelines[0][0])]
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


def default_weapon_for_emote(flags: int, timelines: list[list]) -> dict | None:
    if flags & (FLAG_DRAWS_WEAPON | FLAG_SHEATHES_WEAPON):
        return dict(DEFAULT_WEAPON_PREVIEW)
    for entry in timelines:
        key = str(entry[1]) if len(entry) > 1 else ""
        if WEAPON_TIMELINE_RE.match(key):
            return dict(DEFAULT_WEAPON_PREVIEW)
    return None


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


def _run_icexiv_action(
    tool: Path,
    game: Path,
    timelines: list[int],
    *,
    race: int | None = None,
    weapon_style: str | None = None,
    face_set: int | None = None,
    paps: list[str] | None = None,
) -> tuple[dict | None, str]:
    with tempfile.TemporaryDirectory(prefix="icexiv-action-") as temporary:
        command = [
            str(tool),
            "--pack",
            str(game / "sqpack"),
            "--timelines",
            ",".join(map(str, timelines)),
            temporary,
        ]
        if race is not None:
            command += ["--actor", str(race)]
            if weapon_style:
                command += ["--weapon-style", weapon_style]
            if face_set is not None:
                command += ["--face", str(face_set)]
        if paps:
            command += list(paps)
        result = subprocess.run(command, capture_output=True, text=True)
        if result.returncode != 0:
            return None, (result.stderr or result.stdout).strip()
        return json.loads(result.stdout), ""


def _tmb_keys_for_clips(clips: list[dict]) -> list[str]:
    keys: list[str] = []
    for clip in clips:
        for link in reversed(clip.get("chain") or []):
            tmb = link.get("tmb")
            if isinstance(tmb, str) and tmb.startswith("chara/action/") and tmb.endswith(".tmb"):
                key = tmb[len("chara/action/"):-len(".tmb")]
                if key not in keys:
                    keys.append(key)
    return keys


def _is_facial_clip(clip: dict) -> bool:
    name = str(clip.get("name") or "")
    if name.startswith("cfx"):
        return True
    for link in clip.get("chain") or []:
        tmb = str(link.get("tmb") or "")
        if tmb.startswith("chara/action/facial/pose/"):
            return True
    return False


def _fixup_bundle_skeletons(bundle: dict) -> None:
    """Point each body clip's papSkeletons entry to the PAP's owning clade skeleton.

    When paploadtable.plt redirects c1401 -> c0801 or c0101, icexiv-action records
    ``--actor``'s skeleton in ``papSkeletons``, whereas ``SkeletonClip.loadNamed``
    must decode the PAP against the PAP's own skeleton before retargeting onto
    the active actor. Facial clips keep their exact ``skl_cXXXXfYYYY.sklb`` rig.
    """
    pap_layers = bundle.get("papLayers") or {}
    pap_skeletons = dict(bundle.get("papSkeletons") or {})
    files = dict(bundle.get("files") or {})
    for clip_name, pap_path in (bundle.get("paps") or {}).items():
        if pap_layers.get(clip_name) == "face":
            continue
        match = re.search(r"chara/human/(c\d{4})/", pap_path)
        if match:
            clade = match.group(1)
            pap_sklb = f"chara/human/{clade}/skeleton/base/b0001/skl_{clade}b0001.sklb"
            pap_skeletons[clip_name] = pap_sklb
            files.setdefault(pap_sklb, "")
        elif bundle.get("sklb"):
            pap_skeletons[clip_name] = bundle["sklb"]
    bundle["papSkeletons"] = pap_skeletons
    bundle["files"] = files


def _attach_all_props(bundle: dict, attachments: Attachments, all_sklbs: list[str]) -> None:
    for prop in bundle.get("props") or []:
        model_main = prop["modelMain"]
        by_sklb = {}
        for sklb in all_sklbs:
            by_sklb[sklb] = attachments.resolve(model_main, sklb)
        if bundle.get("sklb") and bundle["sklb"] not in by_sklb:
            by_sklb[bundle["sklb"]] = attachments.resolve(model_main, bundle["sklb"])
        prop["attachmentBySkeleton"] = by_sklb
        prop["attachment"] = by_sklb.get(bundle.get("sklb")) or next(iter(by_sklb.values()))


def _neutral_facial_bundle(tmb_info: dict, sklb: str) -> dict:
    """Neutral-pose bundle for #68 (/straightface, cfxf_base).

    In retail SqPack every race's ``resident/face.pap`` keeps a 1-frame neutral
    stub whose Havok owner header still says ``c0101f0003_0:mdl:j_kao``, which
    both ``icexiv-action`` and ``PartialClip::load_face`` reject as a mismatched
    rig. Emitting an empty-clip bundle lets the actor display its neutral face
    expression in head close-up cleanly across all 18 races.
    """
    files = dict(tmb_info.get("files") or {})
    files.setdefault(sklb, "")
    return {
        "action": tmb_info.get("action"),
        "timeline": tmb_info.get("timeline"),
        "entry": tmb_info.get("entry"),
        "phases": tmb_info.get("phases") or [],
        "effects": [],
        "clips": [],
        "props": [],
        "sounds": [],
        "visualCommands": [],
        "files": files,
        "sklb": sklb,
        "papSkeletons": {},
        "papLayers": {},
        "weaponStyle": None,
        "paps": {},
        "unresolvedClips": [],
    }


def export_emote(
    emote_id: int,
    name: str,
    category: int,
    flags: int,
    timelines_raw: list[list],
    tool: Path,
    game: Path,
    attachments: Attachments,
    plt: PapLoadTable,
    actors: dict,
) -> dict:
    actor_races: dict[str, int] = {}
    race_face_sets: dict[int, int] = {}
    all_sklbs: list[str] = []
    for key, actor in sorted(actors.items()):
        sklb = actor["sklb"]
        if sklb not in all_sklbs:
            all_sklbs.append(sklb)
        match = re.search(r"/c(\d{4})/", sklb)
        if match:
            rc = int(match.group(1))
            actor_races[key] = rc
            race_face_sets[rc] = actor_face_set(rc, actor.get("customize"))
    races = sorted(set(actor_races.values()))
    if 101 not in races:
        races.insert(0, 101)
        race_face_sets.setdefault(101, actor_face_set(101, None))

    timelines = pick_timelines(timelines_raw)
    weapon = default_weapon_for_emote(flags, timelines_raw)
    weapon_style = weapon["style"] if weapon else None

    tmb_info, scan_err = _run_icexiv_action(tool, game, timelines)
    if tmb_info is None:
        raise ValueError(f"emote {emote_id} ({name}): TMB scan failed: {scan_err}")

    raw_clips = tmb_info.get("clips") or []
    tmb_keys = _tmb_keys_for_clips(raw_clips)
    has_facial = any(_is_facial_clip(c) for c in raw_clips)
    pure_facial = bool(raw_clips) and all(_is_facial_clip(c) for c in raw_clips)
    entry_key = str(tmb_info.get("entry") or "").removeprefix("chara/action/").removesuffix(".tmb")
    effective_style = (
        weapon_style
        or next((part for part in entry_key.split("/") if part.startswith("bt_")), None)
        or "bt_common"
    )

    programs: list[dict] = []
    by_race: dict[int, int] = {}
    dedup_cache: dict[tuple, int] = {}

    for race in races:
        face_set = race_face_sets.get(race)
        bundle = None

        if pure_facial:
            bundle, err = _run_icexiv_action(
                tool, game, timelines, race=race, face_set=face_set
            )
            if bundle is None and "cfxf_base has unexpected binding" in err:
                sklb = f"chara/human/c{race:04d}/skeleton/base/b0001/skl_c{race:04d}b0001.sklb"
                cache_key = ("neutral-face",)
                if cache_key in dedup_cache:
                    by_race[race] = dedup_cache[cache_key]
                    continue
                bundle = _neutral_facial_bundle(tmb_info, sklb)
                idx = len(programs)
                programs.append({"bundle": bundle, "preview": preview_for(bundle)})
                dedup_cache[cache_key] = idx
                by_race[race] = idx
                continue
            if bundle is None or bundle.get("unresolvedClips"):
                raise ValueError(
                    f"emote {emote_id} ({name}) c{race:04d}: facial export failed: "
                    f"{err or bundle.get('unresolvedClips')}"
                )
            _fixup_bundle_skeletons(bundle)
            _attach_all_props(bundle, attachments, all_sklbs)
            by_race[race] = len(programs)
            programs.append({"bundle": bundle, "preview": preview_for(bundle)})
            continue

        # Body emote (with optional embedded facial clips): resolve each TMB key via paploadtable.plt.
        body_keys = [k for k in tmb_keys if not k.startswith("facial/pose/")]
        resolved_targets = [plt.resolve(race, effective_style, k) for k in body_keys]
        plt_paps: list[str] = []
        for k, (tr, ts, _redir) in zip(body_keys, resolved_targets):
            pap = f"chara/human/c{tr:04d}/animation/a0001/{ts}/{k}.pap"
            if pap not in plt_paps:
                plt_paps.append(pap)

        cache_key = None if has_facial else ("body", tuple(plt_paps), weapon_style)
        if cache_key is not None and cache_key in dedup_cache:
            by_race[race] = dedup_cache[cache_key]
            continue

        # 1. Try explicit PLT-resolved PAP paths first (preserves exact multi-phase PLT redirection).
        if plt_paps and not has_facial:
            candidate, _err = _run_icexiv_action(
                tool,
                game,
                timelines,
                race=race,
                weapon_style=weapon_style,
                face_set=face_set if has_facial else None,
                paps=plt_paps,
            )
            if candidate and not candidate.get("unresolvedClips") and candidate.get("clips"):
                bundle = candidate

        # 2. Fallback: discovery mode on PLT target race(s), then actor race, then c0101.
        if bundle is None:
            fallback_races: list[int] = []
            for tr, _ts, _redir in resolved_targets:
                if tr not in fallback_races:
                    fallback_races.append(tr)
            for cand_race in (race, 101):
                if cand_race not in fallback_races:
                    fallback_races.append(cand_race)
            for cand_race in fallback_races:
                candidate, _err = _run_icexiv_action(
                    tool,
                    game,
                    timelines,
                    race=cand_race,
                    weapon_style=weapon_style,
                    face_set=race_face_sets.get(cand_race) if has_facial else None,
                )
                if candidate and not candidate.get("unresolvedClips") and candidate.get("clips"):
                    bundle = candidate
                    break

        if bundle is None:
            continue

        _fixup_bundle_skeletons(bundle)
        _attach_all_props(bundle, attachments, all_sklbs)

        # Deduplicate by actual resolved (paps, papLayers, weaponStyle) when body-only.
        actual_key = (
            None
            if has_facial
            else (
                "actual",
                tuple(sorted((bundle.get("paps") or {}).items())),
                weapon_style,
            )
        )
        if actual_key is not None and actual_key in dedup_cache:
            idx = dedup_cache[actual_key]
            if cache_key is not None:
                dedup_cache[cache_key] = idx
            by_race[race] = idx
            continue

        idx = len(programs)
        programs.append({"bundle": bundle, "preview": preview_for(bundle)})
        if cache_key is not None:
            dedup_cache[cache_key] = idx
        if actual_key is not None:
            dedup_cache[actual_key] = idx
        by_race[race] = idx

    if not programs:
        raise ValueError(f"emote {emote_id} ({name}): no usable program for any race")

    actor_programs = {key: by_race.get(race, 0) for key, race in actor_races.items()}
    doc: dict = {
        "emote": emote_id,
        "name": name,
        "category": category,
        "recommendedPreset": "head" if category == 3 else "full",
        "actorPrograms": actor_programs,
        "programs": programs,
    }
    if weapon:
        doc["weapon"] = weapon
    return doc


def load_emote_targets(db_path: Path) -> list[tuple[int, str, int, int, list[list]]]:
    """Load all timeline-backed valid emotes and their companion variants from SQLite."""
    connection = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        rows = connection.execute(
            "SELECT id, name, category, flags, timelines_json, variants_json FROM emotes ORDER BY id"
        ).fetchall()
    finally:
        connection.close()

    targets: list[tuple[int, str, int, int, list[list]]] = []
    seen_ids: set[int] = set()
    for eid, name, category, flags, tl_json, var_json in rows:
        tls = json.loads(tl_json) if tl_json else []
        if tls and eid not in seen_ids:
            seen_ids.add(eid)
            targets.append((int(eid), str(name), int(category), int(flags), tls))
        if var_json:
            for variant in json.loads(var_json):
                vid = int(variant["emote"])
                vtls = variant.get("timelines") or []
                if vtls and vid not in seen_ids:
                    seen_ids.add(vid)
                    vname = str(variant.get("name") or name)
                    targets.append((vid, vname, int(category), int(flags), vtls))
    return targets


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", type=Path)
    parser.add_argument("--renderer", type=Path, default=ROOT.parent / "icexiv-renderer")
    parser.add_argument("--tool", type=Path)
    parser.add_argument("--data", type=Path, default=ROOT / "cdn/data")
    parser.add_argument("--assets", type=Path, default=ROOT / "cdn/assets")
    parser.add_argument("--output", type=Path, default=ROOT / "sources/emotes")
    parser.add_argument("--emotes", help="comma-separated emote IDs")
    parser.add_argument("-j", "--jobs", type=int, default=8, help="parallel export workers")
    args = parser.parse_args()

    game = args.game / "game" if (args.game / "game/sqpack").is_dir() else args.game
    tool = args.tool or args.renderer / "tools/action/target/release/icexiv-action"
    if not tool.is_file():
        local_tool = ROOT / "target/action-tool/release/icexiv-action"
        if not args.tool and local_tool.is_file():
            tool = local_tool
        else:
            raise SystemExit(f"missing {tool}; build tools/action/Cargo.toml first")

    requested = {int(value) for value in args.emotes.split(",")} if args.emotes else None
    all_targets = load_emote_targets(args.data / "icexiv.sqlite")
    targets = [t for t in all_targets if requested is None or t[0] in requested]
    if requested and len(targets) != len(requested):
        found = {t[0] for t in targets}
        missing = sorted(requested - found)
        raise SystemExit(f"requested emote IDs not found or have no timeline: {missing}")

    vfs = Vfs(args.assets)
    actors = json.loads(vfs.read("_actors.json"))
    plt = PapLoadTable(vfs.read("chara/xls/animation/paploadtable.plt"))
    # Pre-warm Attachments cache across all 18 clades so worker threads only read dicts.
    attachments = Attachments(vfs)
    for actor in actors.values():
        match = re.search(r"/c(\d{4})/", actor["sklb"])
        if match:
            clade = f"c{match.group(1)}"
            if clade not in attachments.clades:
                attachments.clades[clade] = parse_atch(vfs.read(f"chara/xls/attachoffset/{clade}.atch"))

    args.output.mkdir(parents=True, exist_ok=True)
    written = 0

    def _export_one(item: tuple[int, str, int, int, list[list]]) -> tuple[int, str, int, int]:
        eid, name, category, flags, tls = item
        document = export_emote(eid, name, category, flags, tls, tool, game, attachments, plt, actors)
        path = args.output / f"{eid}.json"
        temporary = path.with_suffix(".tmp")
        encoded = json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n"
        temporary.write_text(encoded, encoding="utf-8")
        temporary.replace(path)
        return eid, name, len(document["programs"]), len(encoded.encode("utf-8"))

    total_bytes = 0
    if args.jobs <= 1 or len(targets) <= 1:
        for item in targets:
            eid, name, n_progs, n_bytes = _export_one(item)
            written += 1
            total_bytes += n_bytes
            print(f"[{written}/{len(targets)}] #{eid} {name}: {n_progs} program(s), {n_bytes} B")
    else:
        with ThreadPoolExecutor(max_workers=args.jobs) as executor:
            futures = {executor.submit(_export_one, item): item for item in targets}
            for future in as_completed(futures):
                eid, name, n_progs, n_bytes = future.result()
                written += 1
                total_bytes += n_bytes
                if written % 25 == 0 or written == len(targets):
                    print(f"[{written}/{len(targets)}] latest: #{eid} {name} ({n_progs} programs)")

    print(f"Done: wrote {written} emote manifests ({total_bytes / (1024 * 1024):.2f} MiB) to {args.output}")


if __name__ == "__main__":
    main()
