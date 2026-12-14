"""Supervised agent loops (snapshots, logs, command long-poll) with exponential backoff."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from typing import Any

from .commands import CommandLoop
from .config import Config
from .http import BoothClient, WorkerClient
from .logs import LogShipper, collect_configured_logs
from .runner import Runner
from .snapshot import build_snapshot

logger = logging.getLogger(__name__)


class Backoff:
    """Exponential backoff starting at `base` seconds and capping at `max` seconds."""

    def __init__(self, base: float = 5.0, max: float = 300.0) -> None:  # noqa: A002
        if base <= 0:
            raise ValueError("base must be positive")
        if max < base:
            raise ValueError("max must be >= base")
        self._base = float(base)
        self._max = float(max)
        self._current = float(base)

    @property
    def current(self) -> float:
        return self._current

    def fail(self) -> float:
        """Return the delay for this failure and double the next delay up to `max`."""
        delay = self._current
        self._current = min(self._max, self._current * 2.0)
        return delay

    def reset(self) -> None:
        """Reset delay back to `base` after a successful operation."""
        self._current = self._base


class RealClock:
    """Production wall clock using time.time and interruptible Event.wait."""

    def now(self) -> float:
        return time.time()

    def sleep(self, seconds: float, stop: threading.Event | None = None) -> None:
        if seconds <= 0:
            return
        if stop is not None:
            stop.wait(seconds)
        else:
            time.sleep(seconds)


def _clock_now(clock: Any) -> int:
    if hasattr(clock, "now") and callable(clock.now):
        return int(clock.now())
    if callable(clock):
        return int(clock())
    return int(time.time())


def _clock_sleep(clock: Any, seconds: float, stop: threading.Event) -> None:
    if stop.is_set() or seconds <= 0:
        return
    if hasattr(clock, "sleep") and callable(clock.sleep):
        try:
            clock.sleep(seconds, stop)
            return
        except TypeError:
            clock.sleep(seconds)
            return
    stop.wait(seconds)


def _run_snapshot_loop(
    cfg: Config,
    run: Runner,
    clock: Any,
    stop: threading.Event,
    worker: Any,
    booth: Any | None,
    snapshot_fn: Callable[[Config, Runner, int, Any | None], dict[str, Any]],
) -> None:
    backoff = Backoff(base=5, max=300)
    while not stop.is_set():
        ok = False
        try:
            now = _clock_now(clock)
            snap = snapshot_fn(cfg, run, now, booth)
            status = worker.post_json("/api/ingest/v2", snap)
            if 200 <= int(status) < 300:
                ok = True
            else:
                logger.warning("Snapshot ingest returned HTTP %s", status)
        except Exception as exc:
            logger.warning("Snapshot loop error: %s", exc)

        if ok:
            backoff.reset()
            _clock_sleep(clock, cfg.snapshot_interval_sec, stop)
        else:
            delay = backoff.fail()
            _clock_sleep(clock, delay, stop)


def _run_logs_loop(
    cfg: Config,
    run: Runner,
    clock: Any,
    stop: threading.Event,
    worker: Any,
    log_collector_fn: Callable[[Config, Runner, int, dict[str, int]], list[dict[str, Any]]],
) -> None:
    backoff = Backoff(base=5, max=300)
    shipper = LogShipper()
    docker_since: dict[str, int] = {}

    while not stop.is_set():
        ok = False
        try:
            now = _clock_now(clock)
            new_lines = log_collector_fn(cfg, run, now, docker_since)
            if new_lines:
                shipper.enqueue(new_lines)
            ok = shipper.flush(worker, node_id=cfg.node_id)
            if not ok:
                logger.warning("Log ingest flush failed; backlog=%d", len(shipper.backlog))
        except Exception as exc:
            logger.warning("Logs loop error: %s", exc)

        if ok:
            backoff.reset()
            _clock_sleep(clock, cfg.logs_interval_sec, stop)
        else:
            delay = backoff.fail()
            _clock_sleep(clock, delay, stop)


def _run_commands_loop(
    cfg: Config,
    run: Runner,
    clock: Any,
    stop: threading.Event,
    worker: Any,
    booth: Any | None,
) -> None:
    backoff = Backoff(base=5, max=300)
    cmd_loop = CommandLoop(cfg, run, booth, max_workers=2)
    poll_timeout = float(cfg.command_wait_sec + 15)

    def _report_result(cmd_id: str, result: dict[str, Any]) -> None:
        if not cmd_id:
            return
        try:
            status = worker.post_json(f"/api/agent/commands/{cmd_id}/result", result)
            if not (200 <= int(status) < 300):
                logger.warning("Command result POST for %s returned HTTP %s", cmd_id, status)
        except Exception as exc:
            logger.warning("Failed to POST command result for %s: %s", cmd_id, exc)

    try:
        while not stop.is_set():
            try:
                cmds = worker.get_json(f"/api/agent/commands?wait={cfg.command_wait_sec}", timeout=poll_timeout)
            except Exception as exc:
                logger.warning("Command poll failed: %s", exc)
                delay = backoff.fail()
                _clock_sleep(clock, delay, stop)
                continue

            backoff.reset()
            if isinstance(cmds, list):
                for cmd in cmds:
                    if isinstance(cmd, dict):
                        cmd_loop.submit(cmd, on_result=_report_result)
    finally:
        cmd_loop.shutdown(wait=True)


def run_forever(
    cfg: Config,
    run: Runner,
    clock: Any,
    stop: threading.Event,
    *,
    worker: Any | None = None,
    booth: Any | None = None,
    snapshot_fn: Callable[[Config, Runner, int, Any | None], dict[str, Any]] | None = None,
    log_collector_fn: Callable[[Config, Runner, int, dict[str, int]], list[dict[str, Any]]] | None = None,
) -> None:
    """Run the 3 supervised loops (snapshot, logs, commands) until `stop` is set."""
    worker_client = worker if worker is not None else WorkerClient.from_config(cfg)
    booth_client = booth if booth is not None else BoothClient.from_config(cfg)

    snap_builder = snapshot_fn or (lambda c, r, now, b: build_snapshot(c, r, now, booth=b))
    log_collector = log_collector_fn or collect_configured_logs

    threads = [
        threading.Thread(
            target=_run_snapshot_loop,
            args=(cfg, run, clock, stop, worker_client, booth_client, snap_builder),
            name="ops-snapshot",
            daemon=False,
        ),
        threading.Thread(
            target=_run_logs_loop,
            args=(cfg, run, clock, stop, worker_client, log_collector),
            name="ops-logs",
            daemon=False,
        ),
        threading.Thread(
            target=_run_commands_loop,
            args=(cfg, run, clock, stop, worker_client, booth_client),
            name="ops-commands",
            daemon=False,
        ),
    ]

    for t in threads:
        t.start()

    for t in threads:
        t.join()
