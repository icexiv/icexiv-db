"""Canonical FFXIV quest acceptance icon resolver shared across Stage-2 projections.

Maps Quest.EventIconType + Quest.IsRepeatable to static/quest-icons/<key>.png
(extracted from SqPack EventIconType.exd NpcIconAvailable + 1 / + 2):
- msq:            071201_hr1.tex (EventIconType 3)
- feature:        071341_hr1.tex (EventIconType 8/10, repeatable 0)
- feature-repeat: 071342_hr1.tex (EventIconType 8/10, repeatable 1)
- side:           071221_hr1.tex (default, repeatable 0)
- side-repeat:    071222_hr1.tex (default, repeatable 1)
- leve:           071241_hr1.tex (EventIconType 5, ANNOUNCE LEVE)
"""

from __future__ import annotations

import re

QUEST_ICON_KEYS = ("msq", "feature", "feature-repeat", "side", "side-repeat", "leve")
_PUA_RE = re.compile(r"[\ue000-\uf8ff]\s*")


def clean_quest_name(name: str | None) -> str:
    """Strip FFXIV Private Use Area (U+E000-U+F8FF) glyphs and trailing whitespace from quest names."""
    return _PUA_RE.sub("", str(name or "")).strip()


def resolve_quest_icon(event_icon: int | None, repeatable: int | bool | None = 0) -> str:
    """Map Quest.EventIconType + IsRepeatable to static/quest-icons/<key>.png."""
    ev = int(event_icon or 0)
    rep = bool(repeatable)
    if ev == 3:
        return "msq"
    if ev == 5:
        return "leve"
    if ev in (8, 10):
        return "feature-repeat" if rep else "feature"
    if rep:
        return "side-repeat"
    return "side"
