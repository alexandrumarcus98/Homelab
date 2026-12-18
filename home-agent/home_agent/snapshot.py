"""Turn scan results into the payload sent to the Worker. MAC and IP addresses never leave this machine."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path
from typing import Any

from .config import Config
from .oui import vendor_for
from .scan import Seen, is_randomized_mac

MAX_DEVICES = 200


def load_key(path: Path) -> bytes:
    """Local secret that keys the device ids, so ids cannot be reversed or compared across installs."""
    try:
        return bytes.fromhex(path.read_text().strip())
    except (OSError, ValueError):
        key = secrets.token_bytes(32)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as fh:
            fh.write(key.hex())
        return key


def device_id(key: bytes, mac: str) -> str:
    return hmac.new(key, mac.encode(), hashlib.sha256).hexdigest()[:12]


def load_known(path: Path) -> dict[str, dict[str, Any]]:
    try:
        data = json.loads(path.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_known(path: Path, known: dict[str, dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(known))
    tmp.replace(path)


def build_snapshot(
    cfg: Config,
    seen: list[Seen],
    known: dict[str, dict[str, Any]],
    key: bytes,
    oui: dict[str, str],
    now: int,
) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """Merge this scan into the remembered devices. Returns (payload, updated memory)."""
    updated = {k: dict(v) for k, v in known.items()}
    for s in seen:
        did = device_id(key, s.mac)
        named = cfg.names.get(s.mac)
        random_addr = is_randomized_mac(s.mac)
        vendor = None if random_addr else vendor_for(s.mac, oui)
        entry = updated.get(did, {})
        entry["name"] = named.name if named else f"Unknown device {did[:4]}"
        entry["named"] = named is not None
        entry["kind"] = named.kind if named else ("network" if s.is_gateway else "unknown")
        entry["vendor"] = vendor or ("Private address" if random_addr else None)
        if s.online:
            entry["last_seen"] = now
        entry.setdefault("last_seen", now)
        entry["online"] = s.online
        updated[did] = entry

    seen_ids = {device_id(key, s.mac) for s in seen}
    devices: list[dict[str, Any]] = []
    for did, entry in list(updated.items()):
        last = int(entry.get("last_seen") or 0)
        if now - last > cfg.forget_after_sec:
            del updated[did]
            continue
        online = bool(entry.get("online")) and did in seen_ids and now - last <= cfg.offline_after_sec
        entry["online"] = online
        devices.append(
            {
                "id": did,
                "name": entry.get("name") or "Unnamed device",
                "kind": entry.get("kind") or "unknown",
                "vendor": entry.get("vendor"),
                "online": online,
                "last_seen": last or None,
                "via": "arp",
                "named": bool(entry.get("named")),
            }
        )
    devices.sort(key=lambda d: (not d["online"], d["name"].lower()))
    return {"schema_version": 1, "collected_at": now, "devices": devices[:MAX_DEVICES]}, updated
