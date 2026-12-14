"""Jobs collector: allowlisted crontab entries, systemd timers, and redacted log tails."""

from __future__ import annotations

import json
import shlex
from pathlib import Path
from typing import Any

from ..config import Config, JobSpec
from ..redact import redact
from ..runner import Runner

MAX_JOB_OUTPUT_CHARS = 2048
_SPECIAL_SCHEDULES = frozenset({"@reboot", "@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly"})


def _parse_crontab_line(line: str) -> tuple[str, str] | None:
    stripped = line.strip()
    if not stripped or stripped.startswith("#"):
        return None
    # Skip cron environment assignments like PATH=/usr/bin:/bin
    first_token = stripped.split(None, 1)[0]
    if "=" in first_token and not first_token.startswith("@"):
        return None

    if first_token.lower() in _SPECIAL_SCHEDULES:
        parts = stripped.split(None, 1)
        if len(parts) < 2:
            return None
        return parts[0], parts[1].strip()

    parts = stripped.split(None, 5)
    if len(parts) < 6:
        return None
    schedule = " ".join(parts[:5])
    command = parts[5].strip()
    return schedule, command


def _command_matches_path(command: str, job_path: str) -> bool:
    if not job_path:
        return False
    try:
        tokens = shlex.split(command)
    except ValueError:
        tokens = command.split()
    return job_path in tokens


def _match_crontab(run: Runner, jobs: dict[str, JobSpec]) -> dict[str, str]:
    """Return {job_id: cron_schedule} for crontab lines matching configured [jobs.*].path."""
    proc = run(["crontab", "-l"], 10)
    if proc.returncode != 0:
        return {}

    matched: dict[str, str] = {}
    for line in proc.stdout.splitlines():
        parsed = _parse_crontab_line(line)
        if parsed is None:
            continue
        schedule, command = parsed
        for job_id, spec in jobs.items():
            if _command_matches_path(command, spec.path):
                matched[job_id] = schedule
    return matched


def _collect_timers(run: Runner) -> list[dict[str, Any]]:
    proc = run(["systemctl", "list-timers", "--all", "--output=json"], 10)
    if proc.returncode != 0 or not proc.stdout.strip():
        return []
    try:
        parsed = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return []
    return [t for t in parsed if isinstance(t, dict)] if isinstance(parsed, list) else []


def _query_service_exec(run: Runner, service: str) -> tuple[int | None, float | None]:
    proc = run(
        [
            "systemctl",
            "show",
            service,
            "-p",
            "ExecMainStatus,ExecMainStartTimestampMonotonic,ExecMainExitTimestampMonotonic",
        ],
        10,
    )
    if proc.returncode != 0:
        return None, None

    props: dict[str, str] = {}
    for line in proc.stdout.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            props[k.strip()] = v.strip()

    last_exit: int | None = None
    if "ExecMainStatus" in props:
        try:
            last_exit = int(props["ExecMainStatus"])
        except ValueError:
            last_exit = None

    last_duration: float | None = None
    try:
        start_us = int(props.get("ExecMainStartTimestampMonotonic", "0"))
        exit_us = int(props.get("ExecMainExitTimestampMonotonic", "0"))
        if start_us > 0 and exit_us >= start_us:
            last_duration = round((exit_us - start_us) / 1_000_000, 3)
    except ValueError:
        last_duration = None

    return last_exit, last_duration


def _us_to_sec(raw: Any) -> int | None:
    if isinstance(raw, (int, float)) and raw > 0:
        return int(raw // 1_000_000) if raw > 10_000_000_000 else int(raw)
    return None


def _read_log_tail(log_path: str | None) -> str | None:
    if not log_path:
        return None
    p = Path(log_path).expanduser()
    if not p.is_file():
        return None
    try:
        with p.open("rb") as fh:
            fh.seek(0, 2)
            size = fh.tell()
            read_bytes = min(size, MAX_JOB_OUTPUT_CHARS * 4)
            fh.seek(size - read_bytes)
            raw = fh.read(read_bytes).decode("utf-8", errors="replace")
    except OSError:
        return None

    redacted = redact(raw).strip()
    if not redacted:
        return None
    if len(redacted) > MAX_JOB_OUTPUT_CHARS:
        redacted = redacted[-MAX_JOB_OUTPUT_CHARS:]
    return redacted


def collect_jobs(run: Runner, cfg: Config, now: int) -> list[dict[str, Any]]:
    """Collect allowlisted cron jobs and systemd timers; unmatched crons are never emitted."""
    del now
    if not cfg.jobs:
        return []

    cron_schedules = _match_crontab(run, cfg.jobs)
    timers = _collect_timers(run)
    timers_by_unit: dict[str, dict[str, Any]] = {}
    for t in timers:
        unit = str(t.get("unit") or "").strip()
        activates = str(t.get("activates") or "").strip()
        if unit:
            timers_by_unit[unit] = t
        if activates:
            timers_by_unit[activates] = t

    results: list[dict[str, Any]] = []
    for job_id, spec in cfg.jobs.items():
        timer = None
        candidate_units = [
            spec.systemd_unit or "",
            f"{job_id}.timer",
            f"{job_id}.service",
        ]
        for candidate in candidate_units:
            if candidate and candidate in timers_by_unit:
                timer = timers_by_unit[candidate]
                break

        kind = "systemd-timer" if timer is not None else spec.kind
        schedule = cron_schedules.get(job_id) or spec.schedule_hint
        next_run_at = _us_to_sec(timer.get("next")) if timer else None
        last_run_at = _us_to_sec(timer.get("last")) if timer else None

        service_name = None
        if timer and isinstance(timer.get("activates"), str) and timer["activates"].strip():
            service_name = timer["activates"].strip()
        elif spec.systemd_unit and spec.systemd_unit.endswith(".service"):
            service_name = spec.systemd_unit

        last_exit: int | None = None
        last_duration_sec: float | None = None
        if service_name:
            last_exit, last_duration_sec = _query_service_exec(run, service_name)

        last_output = _read_log_tail(spec.log)

        results.append(
            {
                "id": job_id,
                "name": spec.name,
                "nodeId": spec.node,
                "kind": kind,
                "schedule": schedule,
                "nextRunAt": next_run_at,
                "lastRunAt": last_run_at,
                "lastExit": last_exit,
                "lastDurationSec": last_duration_sec,
                "lastOutput": last_output,
                "runnable": bool(spec.path),
            }
        )

    return results
