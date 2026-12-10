"""Extract FFXIV map metadata and Aetheryte / Aethernet markers from datamining-cn CSVs."""

from __future__ import annotations

from collections import defaultdict
import csv
from pathlib import Path

from .csv_io import as_int, sheet

# MapMarker Data{Type} values for teleport crystals.
MARKER_TYPE_AETHERYTE = 3
MARKER_TYPE_AETHERNET = 4


def _read_csv_raw(path: Path) -> list[list[str]]:
    if not path.is_file():
        return []
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return list(csv.reader(f))


def _row_int(row: list[str], idx: int) -> int:
    if idx < 0 or idx >= len(row):
        return 0
    val = row[idx].strip()
    if not val:
        return 0
    try:
        return int(val)
    except ValueError:
        try:
            return int(float(val))
        except ValueError:
            return 0


def build_maps(
    csv_dir: Path,
    referenced_map_ids: set[int] | None = None,
) -> dict | None:
    """Build normalized ``maps`` rows (with Aetheryte & Aethernet markers) from Map.csv + MapMarker.csv."""
    csv_dir = Path(csv_dir)
    map_path = csv_dir / "Map.csv"
    if not map_path.is_file():
        return None

    map_rows = _read_csv_raw(map_path)
    if len(map_rows) < 4:
        return None

    places: dict[int, str] = {}
    if (csv_dir / "PlaceName.csv").is_file():
        for row in sheet(csv_dir / "PlaceName.csv"):
            pid = as_int(row, "#")
            nm = row.get("Name", "").strip()
            if pid > 0 and nm:
                places[pid] = nm

    # Aetheryte.csv -> PlaceName ID (for Data{Type} == 3 main Aetherytes)
    aetheryte_place: dict[int, int] = {}
    if (csv_dir / "Aetheryte.csv").is_file():
        for row in sheet(csv_dir / "Aetheryte.csv"):
            aid = as_int(row, "#")
            pid = as_int(row, "PlaceName")
            if aid > 0 and pid > 0:
                aetheryte_place[aid] = pid

    # MapMarker.csv grouped by MapMarkerRange (prefix before '.')
    markers_by_range: dict[int, list[tuple[str, str, int, int, int]]] = defaultdict(list)
    mm_rows = _read_csv_raw(csv_dir / "MapMarker.csv")
    if len(mm_rows) >= 4:
        h = mm_rows[1]
        col = {name: i for i, name in enumerate(h) if name}
        x_i = col.get("X", 1)
        y_i = col.get("Y", 2)
        icon_i = col.get("Icon", 3)
        sub_i = col.get("PlaceName{Subtext}", 4)
        dt_i = col.get("Data{Type}", 8)
        dk_i = col.get("Data{Key}", 9)
        for r in mm_rows[3:]:
            if not r or "." not in r[0]:
                continue
            dt = _row_int(r, dt_i)
            if dt not in (MARKER_TYPE_AETHERYTE, MARKER_TYPE_AETHERNET):
                continue
            rng = int(r[0].split(".")[0])
            px = _row_int(r, x_i)
            py = _row_int(r, y_i)
            icon = _row_int(r, icon_i)
            sub_pid = _row_int(r, sub_i)
            dk = _row_int(r, dk_i)
            if dt == MARKER_TYPE_AETHERYTE:
                kind = "aetheryte"
                name = places.get(aetheryte_place.get(dk, 0), "") or places.get(sub_pid, "") or "以太之光"
            else:
                kind = "aethernet"
                name = places.get(dk, "") or places.get(sub_pid, "") or "都市传送网"
            name = name.replace("\r\n", " ").replace("\n", " ").strip()
            markers_by_range[rng].append((kind, name, px, py, icon))

    mh = {name: i for i, name in enumerate(map_rows[1]) if name}
    range_i = mh.get("MapMarkerRange", 6)
    id_i = mh.get("Id", 7)
    sf_i = mh.get("SizeFactor", 8)
    ox_i = mh.get("Offset{X}", 9)
    oy_i = mh.get("Offset{Y}", 10)
    reg_i = mh.get("PlaceName{Region}", 11)
    place_i = mh.get("PlaceName", 12)
    sub_i = mh.get("PlaceName{Sub}", 13)

    maps_out: list[dict] = []
    used_places: dict[str, str] = {}
    ref_ids = referenced_map_ids or set()

    for r in map_rows[3:]:
        mid = _row_int(r, 0)
        sf = _row_int(r, sf_i)
        if mid <= 0 or sf <= 0:
            continue
        tex_id = r[id_i].strip() if id_i < len(r) else ""
        if tex_id == "default/00":
            tex_id = ""
        rng = _row_int(r, range_i)
        raw_markers = markers_by_range.get(rng, []) if rng > 0 else []

        # Keep every map referenced by quests/shops, or any named map that has teleport markers.
        if ref_ids and mid not in ref_ids and not (tex_id and raw_markers):
            continue
        if not ref_ids and not tex_id:
            continue

        pid = _row_int(r, place_i)
        sub_pid = _row_int(r, sub_i)
        reg_pid = _row_int(r, reg_i)
        for p in (pid, sub_pid, reg_pid):
            if p > 0 and p in places:
                used_places[str(p)] = places[p]

        c = float(sf) / 100.0
        markers = []
        seen_marker: set[tuple[str, str, float, float]] = set()
        for kind, name, px, py, icon in raw_markers:
            mx = round((41.0 / c) * (px / 2048.0) + 1.0, 1)
            my = round((41.0 / c) * (py / 2048.0) + 1.0, 1)
            key = (kind, name, mx, my)
            if key in seen_marker:
                continue
            seen_marker.add(key)
            markers.append([kind, name, mx, my, icon])

        maps_out.append({
            "id": mid,
            "texId": tex_id,
            "placeId": pid,
            "subPlaceId": sub_pid,
            "regionId": reg_pid,
            "sizeFactor": sf,
            "offsetX": _row_int(r, ox_i),
            "offsetY": _row_int(r, oy_i),
            "markers": markers,
        })

    return {
        "maps": maps_out,
        "places": used_places,
    }
