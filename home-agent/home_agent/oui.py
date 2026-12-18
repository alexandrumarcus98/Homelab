"""Vendor names from the local IEEE OUI list (package `ieee-data`), when installed. Fully offline."""

from __future__ import annotations

import re
from pathlib import Path

_PATHS = (Path("/usr/share/ieee-data/oui.txt"), Path("/var/lib/ieee-data/oui.txt"))
_LINE_RE = re.compile(r"\A([0-9A-F]{6})\s+\(base 16\)\s+(.+?)\s*\Z")


def load_oui(paths: tuple[Path, ...] = _PATHS) -> dict[str, str]:
    for path in paths:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        table: dict[str, str] = {}
        for line in text.splitlines():
            m = _LINE_RE.match(line)
            if m:
                table[m.group(1)] = m.group(2)[:40]
        return table
    return {}


def vendor_for(mac: str, table: dict[str, str]) -> str | None:
    return table.get(mac.replace(":", "")[:6].upper())
