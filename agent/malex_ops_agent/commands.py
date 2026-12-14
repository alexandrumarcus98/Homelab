"""Allowlisted command execution and bounded concurrent CommandLoop."""

from __future__ import annotations

import json
import re
import subprocess
import threading
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any

from .config import Config
from .redact import redact
from .runner import Runner

MAX_OUTPUT_BYTES = 8192
DOCKER_RESTART_TIMEOUT_SEC = 120
JOB_RUN_TIMEOUT_SEC = 900
BACKUP_SNAPSHOT_TIMEOUT_SEC = 900

_SLUG_TARGET_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{0,63}$")
_INFOHASH_RE = re.compile(r"^[a-f0-9]{40}(?:[a-f0-9]{24})?$")
_BLACKLIST_TARGET_RE = re.compile(r"^(radarr|sonarr):[0-9]{1,10}$")


def _cap_utf8(text: str, max_bytes: int = MAX_OUTPUT_BYTES) -> str:
    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", errors="ignore")


def _finalize_output(raw: str) -> str:
    return _cap_utf8(redact(raw).strip(), MAX_OUTPUT_BYTES)


def _format_proc_output(proc: subprocess.CompletedProcess[str]) -> str:
    parts = [part for part in (proc.stdout, proc.stderr) if part]
    return _finalize_output("\n".join(parts))


def _format_booth_body(body: Any) -> str:
    if body is None:
        return ""
    if isinstance(body, str):
        return body
    try:
        return json.dumps(body, separators=(",", ":"))
    except TypeError:
        return str(body)


def execute(
    cmd: dict[str, Any],
    cfg: Config,
    run: Runner,
    booth: Any | None = None,
) -> dict[str, Any]:
    """Execute one allowlisted AgentCommand and return an AgentCommandResult dict."""
    kind = str(cmd.get("kind") or "").strip()
    target = str(cmd.get("target") or "").strip()

    try:
        if kind == "container.restart":
            if not _SLUG_TARGET_RE.match(target) or target not in cfg.containers_allowed:
                return {"ok": False, "exit_code": None, "output": "not allowlisted"}
            proc = run(["docker", "restart", "--time", "20", target], DOCKER_RESTART_TIMEOUT_SEC)
            return {
                "ok": proc.returncode == 0,
                "exit_code": int(proc.returncode),
                "output": _format_proc_output(proc),
            }

        if kind == "job.run":
            if not _SLUG_TARGET_RE.match(target) or target not in cfg.jobs or not cfg.jobs[target].path:
                return {"ok": False, "exit_code": None, "output": "not allowlisted"}
            proc = run([cfg.jobs[target].path], JOB_RUN_TIMEOUT_SEC)
            return {
                "ok": proc.returncode == 0,
                "exit_code": int(proc.returncode),
                "output": _format_proc_output(proc),
            }

        if kind == "backup.snapshot":
            if target != "restic-vps":
                return {"ok": False, "exit_code": None, "output": "not allowlisted"}
            proc = run(
                ["sudo", "-n", "/usr/bin/systemctl", "start", "restic-vps-backup.service"],
                BACKUP_SNAPSHOT_TIMEOUT_SEC,
            )
            return {
                "ok": proc.returncode == 0,
                "exit_code": int(proc.returncode),
                "output": _format_proc_output(proc),
            }

        if kind in ("seedbox.pause", "seedbox.resume"):
            if not _INFOHASH_RE.match(target):
                return {"ok": False, "exit_code": None, "output": "not allowlisted"}
            if booth is None:
                return {"ok": False, "exit_code": None, "output": "booth client unavailable"}
            action = "pause" if kind == "seedbox.pause" else "resume"
            status, body = booth.post_json("/queue/action", {"hashes": [target], "action": action})
            if int(status) == 404:
                return {"ok": False, "exit_code": None, "output": "not found"}
            body_text = _format_booth_body(body)
            if 200 <= int(status) < 300:
                return {"ok": True, "exit_code": 0, "output": _finalize_output(body_text or "ok")}
            return {"ok": False, "exit_code": None, "output": _finalize_output(f"HTTP {status}: {body_text}")}

        if kind == "seedbox.blacklist_research":
            if not _BLACKLIST_TARGET_RE.match(target):
                return {"ok": False, "exit_code": None, "output": "not allowlisted"}
            if booth is None:
                return {"ok": False, "exit_code": None, "output": "booth client unavailable"}
            status, body = booth.post_json("/maintenance/blacklist-research", {"target": target})
            if int(status) == 404:
                return {"ok": False, "exit_code": None, "output": "not found"}
            body_text = _format_booth_body(body)
            if 200 <= int(status) < 300:
                return {"ok": True, "exit_code": 0, "output": _finalize_output(body_text or "ok")}
            return {"ok": False, "exit_code": None, "output": _finalize_output(f"HTTP {status}: {body_text}")}

        return {"ok": False, "exit_code": None, "output": "unknown command kind"}
    except subprocess.TimeoutExpired:
        return {"ok": False, "exit_code": 124, "output": "command timed out"}
    except Exception as exc:
        return {"ok": False, "exit_code": None, "output": _finalize_output(str(exc))}


class CommandLoop:
    """Executes claimed commands on a 2-thread worker pool with per-target serialization."""

    def __init__(
        self,
        cfg: Config,
        run: Runner,
        booth: Any | None = None,
        *,
        max_workers: int = 2,
    ) -> None:
        self._cfg = cfg
        self._run = run
        self._booth = booth
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="ops-cmd")
        self._locks_guard = threading.Lock()
        self._target_locks: dict[str, threading.Lock] = {}

    def _lock_for(self, target: str) -> threading.Lock:
        with self._locks_guard:
            lock = self._target_locks.get(target)
            if lock is None:
                lock = threading.Lock()
                self._target_locks[target] = lock
            return lock

    def submit(
        self,
        cmd: dict[str, Any],
        on_result: Callable[[str, dict[str, Any]], None] | None = None,
    ) -> Future[dict[str, Any]]:
        cmd_id = str(cmd.get("id") or "")
        target = str(cmd.get("target") or "")
        target_lock = self._lock_for(target)

        def _worker() -> dict[str, Any]:
            with target_lock:
                result = execute(cmd, self._cfg, self._run, self._booth)
            if on_result is not None:
                on_result(cmd_id, result)
            return result

        return self._executor.submit(_worker)

    def shutdown(self, wait: bool = True) -> None:
        self._executor.shutdown(wait=wait)
