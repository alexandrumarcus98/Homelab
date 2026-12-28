"""Backups collector: Restic snapshots and local database sizes + integrity status."""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..config import BackupCopySpec, Config, ConfigError, parse_env_file
from ..runner import Runner, invoke_runner

_LOG = logging.getLogger(__name__)
_RESTIC_TIMEOUT_SEC = 30
_RESTIC_CACHE_TTL_SEC = 900
_restic_cache: dict[str, tuple[int, list[dict[str, Any]]]] = {}


def _parse_iso_ts(raw: Any) -> int | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    cleaned = re.sub(r"(\.\d{6})\d+", r"\1", cleaned)
    try:
        dt = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp())


def _collect_restic(run: Runner, cfg: Config, now: int) -> list[dict[str, Any]]:
    cache_key = str(cfg.restic_env_file) if cfg.restic_env_file is not None else ""
    cached = _restic_cache.get(cache_key)
    if cached is not None and (now - cached[0]) < _RESTIC_CACHE_TTL_SEC:
        return list(cached[1])

    extra_env: dict[str, str] = {}
    if cfg.restic_env_file is not None:
        if not cfg.restic_env_file.exists():
            return []
        try:
            extra_env = parse_env_file(cfg.restic_env_file, check_mode=False)
        except ConfigError:
            return []

    try:
        proc = invoke_runner(
            run,
            ["restic", "snapshots", "--no-lock", "--json", "--latest", "30"],
            _RESTIC_TIMEOUT_SEC,
            extra_env=extra_env or None,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        _LOG.warning("Restic snapshot listing failed: %s", exc)
        return list(cached[1]) if cached is not None else []

    if proc.returncode != 0 or not proc.stdout.strip():
        return list(cached[1]) if cached is not None else []

    try:
        raw_snaps = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return list(cached[1]) if cached is not None else []
    if not isinstance(raw_snaps, list):
        return list(cached[1]) if cached is not None else []

    snapshots: list[dict[str, Any]] = []
    for item in raw_snaps:
        if not isinstance(item, dict):
            continue
        snap_id = str(item.get("short_id") or str(item.get("id") or "")[:8]).strip()
        ts = _parse_iso_ts(item.get("time"))
        if not snap_id or ts is None:
            continue

        summary = item.get("summary") if isinstance(item.get("summary"), dict) else {}
        size_raw = summary.get("total_bytes_processed", item.get("sizeBytes"))
        size_bytes = int(size_raw) if isinstance(size_raw, (int, float)) and size_raw >= 0 else None

        dur_raw = summary.get("total_duration", item.get("durationSec"))
        duration_sec: float | None = None
        if isinstance(dur_raw, (int, float)) and dur_raw >= 0:
            duration_sec = round(float(dur_raw), 2)
        else:
            start_ts = _parse_iso_ts(summary.get("backup_start"))
            end_ts = _parse_iso_ts(summary.get("backup_end"))
            if start_ts is not None and end_ts is not None and end_ts >= start_ts:
                duration_sec = float(end_ts - start_ts)

        snapshots.append(
            {
                "id": snap_id,
                "time": ts,
                "sizeBytes": size_bytes,
                "durationSec": duration_sec,
            }
        )

    snapshots.sort(key=lambda s: s["time"], reverse=True)
    result = snapshots[:30]
    _restic_cache[cache_key] = (now, result)
    return list(result)


def _load_integrity_state(state_dir: Path) -> dict[str, Any]:
    state_file = state_dir / "db-integrity.json"
    if not state_file.is_file():
        return {}
    try:
        parsed = json.loads(state_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _collect_databases(cfg: Config) -> list[dict[str, Any]]:
    integrity = _load_integrity_state(cfg.state_dir)
    per_db = integrity.get("databases") if isinstance(integrity.get("databases"), dict) else {}

    top_checked = integrity.get("checked_at")
    top_ok = integrity.get("ok")

    stores: list[dict[str, Any]] = []
    for db in cfg.databases:
        size_bytes: int | None = None
        try:
            size_bytes = os.stat(db.path).st_size
        except OSError:
            size_bytes = None

        entry = per_db.get(db.name) if isinstance(per_db.get(db.name), dict) else None
        raw_checked = entry.get("checked_at") if entry is not None else top_checked
        raw_ok = entry.get("ok") if entry is not None else top_ok

        last_check_at = int(raw_checked) if isinstance(raw_checked, (int, float)) and raw_checked > 0 else None
        check_ok = raw_ok if isinstance(raw_ok, bool) else None

        stores.append(
            {
                "name": db.name,
                "nodeId": db.node_id,
                "engine": db.engine,
                "sizeBytes": size_bytes,
                "lastCheckAt": last_check_at,
                "checkOk": check_ok,
            }
        )
    return stores


def collect_backup_copies(specs: tuple[BackupCopySpec, ...]) -> list[dict[str, Any]]:
    """Report when each second copy last finished (None if it never has)."""
    copies: list[dict[str, Any]] = []
    for spec in specs:
        try:
            last_success = _parse_iso_ts(spec.marker.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            last_success = None
        copies.append({"name": spec.name, "lastSuccessAt": last_success, "maxAgeHours": spec.max_age_hours})
    return copies


def collect_backups(run: Runner, cfg: Config, now: int) -> dict[str, Any]:
    """Collect recent Restic snapshots and configured database size/integrity state."""
    return {
        "restic": _collect_restic(run, cfg, now),
        "databases": _collect_databases(cfg),
        "copies": collect_backup_copies(cfg.backup_copies),
    }
