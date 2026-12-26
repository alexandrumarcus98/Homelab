"""Journald and Docker log tailing, vault-route filtering, redaction, and bounded shipping."""

from __future__ import annotations

import json
import os
import re
import time
from collections import deque
from collections.abc import Iterable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import Config
from .redact import redact
from .runner import Runner

MAX_BATCH_LINES = 500
MAX_BACKLOG_LINES = 5000
MAX_MSG_CHARS = 2048

VAULT_DROP_PATTERNS = (
    "/api/vault",
    "/api/adult-preview",
    "/preview/img",
)
# The library stays private even when a line carries no vault route.
ADULT_DROP_PATTERNS = ("adult", "pornolab", "whisparr")
# Successful uptime checks and this agent's own polls of the app; failures stay logged.
_ROUTINE_REQUEST_RE = re.compile(r'"message": ?"GET /api/(?:health|ops/v1/[a-z-]+) -> 200 ')

_DOCKER_TS_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s+(.*)$")
_ERROR_RE = re.compile(r"\b(?:ERROR|ERR|FATAL|CRITICAL)\b", re.IGNORECASE)
_WARN_RE = re.compile(r"\b(?:WARN|WARNING)\b", re.IGNORECASE)
_DEBUG_RE = re.compile(r"\b(?:DEBUG|TRACE)\b", re.IGNORECASE)


def should_drop_log_line(raw_msg: str) -> bool:
    """Return True for vault routes, adult-library mentions and successful routine requests."""
    lowered = raw_msg.lower()
    if any(marker in lowered for marker in VAULT_DROP_PATTERNS + ADULT_DROP_PATTERNS):
        return True
    return bool(_ROUTINE_REQUEST_RE.search(raw_msg))


_OWN_UNIT = "malex-ops-agent.service"
# Only the read-only collector commands: action commands and every sudo failure stay logged.
_ROUTINE_NOISE = {
    "sudo": re.compile(
        r"^\s*pam_unix\(sudo:session\): session (?:opened|closed) for user |"
        r"^\s*\S+ : +(?:TTY=\S+ ; )?PWD=.*; USER=root ; COMMAND="
        r"(?:\S*/wg show \S+ dump|\S*/ufw status verbose|\S*/fail2ban-client status \S+)$"
    ),
    "crontab": re.compile(r"^\(\S+\) LIST \(\S+\)$"),
}


def _is_own_routine_noise(unit: str, identifier: Any, raw_msg: str) -> bool:
    """True for the audit lines the agent's own polling writes to its journal."""
    if unit != _OWN_UNIT:
        return False
    pattern = _ROUTINE_NOISE.get(str(identifier))
    return bool(pattern and pattern.search(raw_msg))


def _priority_to_level(raw: Any) -> str:
    try:
        prio = int(raw)
    except (TypeError, ValueError):
        return "info"
    if prio <= 3:
        return "error"
    if prio == 4:
        return "warn"
    if prio <= 6:
        return "info"
    return "debug"


_JSON_LEVEL_MAP = {
    "trace": "debug",
    "debug": "debug",
    "info": "info",
    "notice": "info",
    "warn": "warn",
    "warning": "warn",
    "error": "error",
    "err": "error",
    "fatal": "error",
    "critical": "error",
    "dpanic": "error",
    "panic": "error",
}


def _parse_level_from_text(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("{") and stripped.endswith("}"):
        try:
            payload = json.loads(stripped)
        except ValueError:
            payload = None
        if isinstance(payload, dict):
            raw_level = payload.get("level")
            if isinstance(raw_level, str):
                mapped = _JSON_LEVEL_MAP.get(raw_level.strip().lower())
                if mapped:
                    return mapped
    if _ERROR_RE.search(text):
        return "error"
    if _WARN_RE.search(text):
        return "warn"
    if _DEBUG_RE.search(text):
        return "debug"
    return "info"


def _map_unit_scope(unit: str, scopes: dict[str, str] | None, *, prefix: str = "systemd") -> str:
    if not scopes:
        return "vps"
    base = unit[:-8] if unit.endswith(".service") else unit
    return (
        scopes.get(f"{prefix}.{base}")
        or scopes.get(f"{prefix}.{unit}")
        or scopes.get(f"unit.{unit}")
        or scopes.get(unit)
        or scopes.get(base)
        or "vps"
    )


def _decode_journal_message(raw_msg: Any) -> str:
    if isinstance(raw_msg, str):
        return raw_msg
    if isinstance(raw_msg, list) and all(isinstance(b, int) and 0 <= b <= 255 for b in raw_msg):
        return bytes(raw_msg).decode("utf-8", errors="replace")
    return ""


def _write_cursor_atomic(cursor_path: Path, cursor: str) -> None:
    cursor_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cursor_path.with_name(f".{cursor_path.name}.tmp.{os.getpid()}")
    tmp_path.write_text(cursor + "\n", encoding="utf-8")
    os.chmod(tmp_path, 0o600)
    os.replace(tmp_path, cursor_path)


def follow_journald(
    cursor_path: Path,
    units: list[str],
    run: Runner,
    *,
    user: bool = True,
    node_id: str = "vps",
    scopes: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Read new journald JSON entries since the saved cursor and persist the latest cursor."""
    cursor_path = Path(cursor_path)
    cursor = ""
    if cursor_path.is_file():
        try:
            cursor = cursor_path.read_text(encoding="utf-8").strip()
        except OSError:
            cursor = ""

    argv: list[str] = ["journalctl"]
    if user:
        argv.append("--user")
    for unit in units:
        if unit:
            argv.extend(["-u", unit])
    argv.extend(["-o", "json"])
    if cursor:
        argv.append(f"--after-cursor={cursor}")
    else:
        argv.extend(["-n", "200"])

    proc = run(argv, 10)
    if proc.returncode != 0:
        return []

    lines: list[dict[str, Any]] = []
    last_cursor = ""
    fallback_ts = int(time.time())

    for raw_line in proc.stdout.splitlines():
        raw_line = raw_line.strip()
        if not raw_line:
            continue
        try:
            entry = json.loads(raw_line)
        except json.JSONDecodeError:
            continue
        if not isinstance(entry, dict):
            continue

        cur = entry.get("__CURSOR")
        if isinstance(cur, str) and cur.strip():
            last_cursor = cur.strip()

        raw_msg = _decode_journal_message(entry.get("MESSAGE")).strip()
        if not raw_msg or should_drop_log_line(raw_msg):
            continue

        unit = str(
            entry.get("_SYSTEMD_USER_UNIT")
            or entry.get("_SYSTEMD_UNIT")
            or entry.get("SYSLOG_IDENTIFIER")
            or "system"
        ).strip()
        if not unit:
            unit = "system"
        if _is_own_routine_noise(unit, entry.get("SYSLOG_IDENTIFIER"), raw_msg):
            continue

        raw_ts = entry.get("__REALTIME_TIMESTAMP")
        try:
            ts = int(raw_ts) // 1_000_000 if raw_ts is not None else fallback_ts
        except (TypeError, ValueError):
            ts = fallback_ts

        msg = redact(raw_msg)[:MAX_MSG_CHARS]
        if not msg:
            continue

        lines.append(
            {
                "ts": ts,
                "nodeId": node_id,
                "scope": _map_unit_scope(unit, scopes, prefix="systemd"),
                "unit": unit,
                "level": _priority_to_level(entry.get("PRIORITY")),
                "msg": msg,
            }
        )

    if last_cursor:
        _write_cursor_atomic(cursor_path, last_cursor)

    return lines


def _parse_docker_ts(raw_ts: str, fallback: int) -> int:
    cleaned = raw_ts.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    cleaned = re.sub(r"(\.\d{6})\d+", r"\1", cleaned)
    try:
        dt = datetime.fromisoformat(cleaned)
    except ValueError:
        return fallback
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp())


def follow_docker(
    container: str,
    since: int,
    run: Runner,
    *,
    node_id: str = "vps",
    scopes: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Read Docker container logs since Unix timestamp `since`, redact, and filter vault routes."""
    proc = run(
        ["docker", "logs", "--since", str(max(0, int(since))), "--timestamps", container],
        10,
    )
    if proc.returncode != 0:
        return []

    combined = "\n".join(part for part in (proc.stdout, proc.stderr) if part)
    fallback_ts = int(since) if since > 0 else int(time.time())
    scope = _map_unit_scope(container, scopes, prefix="container")
    lines: list[dict[str, Any]] = []

    for raw_line in combined.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        ts = fallback_ts
        body = line
        m = _DOCKER_TS_RE.match(line)
        if m:
            ts = _parse_docker_ts(m.group(1), fallback_ts)
            body = m.group(2).strip()
        if not body or should_drop_log_line(body):
            continue

        level = _parse_level_from_text(body)
        msg = redact(body)[:MAX_MSG_CHARS]
        if not msg:
            continue
        lines.append(
            {
                "ts": ts,
                "nodeId": node_id,
                "scope": scope,
                "unit": container,
                "level": level,
                "msg": msg,
            }
        )
    return lines


def _sanitize_outgoing_line(line: dict[str, Any]) -> dict[str, Any] | None:
    raw_msg = str(line.get("msg") or "")
    if not raw_msg or should_drop_log_line(raw_msg):
        return None
    sanitized = dict(line)
    sanitized["msg"] = redact(raw_msg)[:MAX_MSG_CHARS]
    return sanitized


class LogShipper:
    """Bounded in-memory log backlog (max 5,000 lines) with batched Worker shipping."""

    def __init__(self, maxlen: int = MAX_BACKLOG_LINES) -> None:
        self.backlog: deque[dict[str, Any]] = deque(maxlen=maxlen)

    def enqueue(self, lines: Iterable[dict[str, Any]]) -> None:
        for line in lines:
            cleaned = _sanitize_outgoing_line(line)
            if cleaned is not None:
                self.backlog.append(cleaned)

    def flush(self, client: Any, node_id: str = "vps") -> bool:
        """Send queued lines in batches of <= 500; return True if all sent cleanly."""
        while self.backlog:
            batch_size = min(MAX_BATCH_LINES, len(self.backlog))
            batch = [self.backlog[i] for i in range(batch_size)]
            try:
                status = client.post_json(
                    "/api/ingest/logs",
                    {"node_id": node_id, "lines": batch},
                )
            except Exception:
                return False
            if not (200 <= int(status) < 300):
                return False
            for _ in range(batch_size):
                self.backlog.popleft()
        return True


def ship_logs(
    client: Any,
    lines: Iterable[dict[str, Any]],
    *,
    node_id: str = "vps",
    backlog: deque[dict[str, Any]] | None = None,
) -> bool:
    """Enqueue lines into a bounded 5,000-line backlog and flush in batches of <= 500."""
    shipper = LogShipper()
    if backlog is not None:
        shipper.backlog = backlog
    shipper.enqueue(lines)
    return shipper.flush(client, node_id=node_id)


def collect_configured_logs(
    cfg: Config,
    run: Runner,
    now: int,
    docker_since: dict[str, int],
) -> list[dict[str, Any]]:
    """Collect logs across all configured journald sources and Docker containers."""
    collected: list[dict[str, Any]] = []
    for idx, src in enumerate(cfg.log_sources):
        cursor_name = "cursor" if idx == 0 else f"cursor-{idx}"
        cursor_path = cfg.state_dir / cursor_name
        collected.extend(
            follow_journald(
                cursor_path,
                list(src.units),
                run,
                user=(src.kind == "journald-user"),
                node_id=cfg.node_id,
                scopes=cfg.scopes,
            )
        )

    for container in cfg.docker_log_containers:
        since = docker_since.get(container, max(0, now - cfg.logs_interval_sec))
        entries = follow_docker(
            container,
            since,
            run,
            node_id=cfg.node_id,
            scopes=cfg.scopes,
        )
        docker_since[container] = now
        collected.extend(entries)

    return collected
