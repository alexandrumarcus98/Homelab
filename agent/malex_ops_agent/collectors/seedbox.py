"""Seedbox and Booth users collector via local loopback /api/ops/v1/snapshot."""

from __future__ import annotations

from typing import Any

from ..config import Config
from ..http import BoothClient

_QB_UNKNOWN_ETA = 8_640_000
_VALID_QUEUE_STATES = frozenset(
    {"downloading", "seeding", "completed", "paused", "stalled", "queued", "error"}
)


def _map_eta(raw: Any) -> int | None:
    if not isinstance(raw, (int, float)):
        return None
    val = int(raw)
    if val < 0 or val >= _QB_UNKNOWN_ETA:
        return None
    return val


def map_ops_snapshot(raw: dict[str, Any], cfg: Config) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Map booth snake_case OpsSnapshotResponse to camelCase SeedboxSnapshot + BoothUser[]."""
    transfer = raw.get("transfer") if isinstance(raw.get("transfer"), dict) else {}
    down_bps = max(0, int(transfer.get("down_bps") or 0))
    up_bps = max(0, int(transfer.get("up_bps") or 0))

    raw_free = raw.get("free_disk_bytes")
    free_bytes = max(0, int(raw_free)) if isinstance(raw_free, (int, float)) else None
    active_torrents = max(0, int(raw.get("active_torrents") or 0))

    queue: list[dict[str, Any]] = []
    for item in raw.get("queue") or []:
        if not isinstance(item, dict):
            continue
        category = str(item.get("category") or "").strip()
        if category.lower() in cfg.drop_categories:
            continue
        item_id = str(item.get("hash") or "").strip()
        name = str(item.get("name") or "").strip()
        if not item_id or not name:
            continue
        raw_state = str(item.get("state") or "queued").strip().lower()
        state = raw_state if raw_state in _VALID_QUEUE_STATES else "queued"
        queue.append(
            {
                "id": item_id,
                "name": name,
                "category": category or "default",
                "state": state,
                "progress": round(float(item.get("progress") or 0.0), 2),
                "sizeBytes": max(0, int(item.get("size") or 0)),
                "downBps": max(0, int(item.get("dlspeed") or 0)),
                "upBps": max(0, int(item.get("upspeed") or 0)),
                "ratio": round(float(item.get("ratio") or 0.0), 3),
                "etaSec": _map_eta(item.get("eta")),
                "seeds": max(0, int(item.get("num_seeds") or 0)),
                "peers": max(0, int(item.get("num_leechs") or 0)),
            }
        )

    services: list[dict[str, Any]] = []
    for svc in raw.get("services") or []:
        if not isinstance(svc, dict):
            continue
        name = str(svc.get("name") or "").strip()
        if not name:
            continue
        raw_lat = svc.get("latency_ms")
        latency_ms = round(float(raw_lat), 2) if isinstance(raw_lat, (int, float)) and raw_lat >= 0 else None
        raw_ver = svc.get("version")
        version = str(raw_ver).strip() if isinstance(raw_ver, str) and raw_ver.strip() else None
        services.append(
            {
                "name": name,
                "ok": bool(svc.get("connected")),
                "latencyMs": latency_ms,
                "version": version,
            }
        )

    raw_maint = raw.get("maintenance") if isinstance(raw.get("maintenance"), dict) else {}
    maint_items: list[dict[str, Any]] = []
    for m in (raw_maint.get("items") or [])[:20]:
        if not isinstance(m, dict):
            continue
        mid = str(m.get("id") or "").strip()
        title = str(m.get("title") or "").strip()
        if not mid or not title:
            continue
        maint_items.append(
            {
                "id": mid,
                "title": title,
                "source": str(m.get("source") or "").strip(),
                "message": str(m.get("message") or "").strip(),
            }
        )

    seedbox = {
        "downBps": down_bps,
        "upBps": up_bps,
        "freeBytes": free_bytes,
        "activeTorrents": active_torrents,
        "queue": queue[:100],
        "services": services[:32],
        "maintenance": {
            "stalled": max(0, int(raw_maint.get("stalled") or 0)),
            "arrWarnings": max(0, int(raw_maint.get("arr_warnings") or 0)),
            "duplicates": max(0, int(raw_maint.get("duplicates") or 0)),
            "items": maint_items,
        },
    }

    booth_users: list[dict[str, Any]] = []
    for u in (raw.get("users") or [])[:50]:
        if not isinstance(u, dict):
            continue
        username = str(u.get("username") or "").strip()
        if not username:
            continue
        role = "admin" if str(u.get("role") or "").strip().lower() == "admin" else "user"
        booth_users.append(
            {
                "username": username,
                "role": role,
                "emailMasked": str(u.get("email_masked") or "").strip(),
                "passkeys": max(0, int(u.get("passkeys") or 0)),
                "active": bool(u.get("active", True)),
            }
        )

    return seedbox, booth_users


def collect_seedbox_bundle(
    booth: BoothClient | None,
    cfg: Config,
    now: int,
) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
    """Fetch booth /api/ops/v1/snapshot once and return (seedbox, booth_users)."""
    del now
    if booth is None:
        return None
    raw = booth.get_json("/snapshot", timeout=10.0)
    if not isinstance(raw, dict):
        return None
    return map_ops_snapshot(raw, cfg)


def collect_seedbox(booth: BoothClient | None, cfg: Config, now: int) -> dict[str, Any] | None:
    bundle = collect_seedbox_bundle(booth, cfg, now)
    return bundle[0] if bundle is not None else None


def collect_booth_users(booth: BoothClient | None, cfg: Config, now: int) -> list[dict[str, Any]] | None:
    bundle = collect_seedbox_bundle(booth, cfg, now)
    return bundle[1] if bundle is not None else None
