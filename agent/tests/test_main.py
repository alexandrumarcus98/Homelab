"""Tests for Backoff, supervised loops, graceful stop, and thread fault isolation."""

from __future__ import annotations

import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path
from typing import Any

_AGENT_ROOT = str(Path(__file__).resolve().parents[1])
if _AGENT_ROOT not in sys.path:
    sys.path.insert(0, _AGENT_ROOT)

from malex_ops_agent.__main__ import main as cli_main  # noqa: E402
from malex_ops_agent.config import Config, JobSpec, Secret  # noqa: E402
from malex_ops_agent.main import Backoff, _run_snapshot_loop, run_forever  # noqa: E402


def _make_config() -> Config:
    return Config(
        worker_url="https://ops.example.com",
        node_id="vps",
        access_client_id=Secret("cid"),
        access_client_secret=Secret("csec"),
        bearer=Secret("tok"),
        booth_url="",
        ops_token=Secret(""),
        containers_allowed=frozenset({"proxy"}),
        jobs={
            "health-check-all": JobSpec(
                id="health-check-all",
                path="/usr/local/bin/vps-watchdog.sh",
                name="Health check",
            )
        },
        scopes={},
        drop_categories=frozenset(),
        snapshot_interval_sec=60,
        logs_interval_sec=10,
        command_wait_sec=25,
    )


class _FakeClock:
    def __init__(self, start: float = 1_700_000_000.0) -> None:
        self._now = start
        self.sleeps: list[float] = []
        self._lock = threading.Lock()
        self.on_sleep: Any = None

    def now(self) -> float:
        with self._lock:
            return self._now

    def sleep(self, seconds: float, stop: threading.Event | None = None) -> None:
        with self._lock:
            self.sleeps.append(seconds)
            self._now += seconds
        if self.on_sleep is not None:
            self.on_sleep(seconds, stop)


class TestBackoffAndMain(unittest.TestCase):
    def test_backoff_doubles_and_caps_at_300_and_resets(self) -> None:
        b = Backoff(base=5, max=300)
        delays = [b.fail() for _ in range(8)]
        self.assertEqual(delays, [5.0, 10.0, 20.0, 40.0, 80.0, 160.0, 300.0, 300.0])
        b.reset()
        self.assertEqual(b.fail(), 5.0)

    def test_worker_503_thrice_waits_5_10_20_then_success_resets_to_5(self) -> None:
        cfg = _make_config()
        stop = threading.Event()
        clock = _FakeClock()

        responses = [503, 503, 503, 204, 503]
        idx = 0

        class _SequenceWorker:
            def post_json(self, path: str, body: Any, timeout: float = 15.0) -> int:
                nonlocal idx
                code = responses[idx]
                idx += 1
                return code

        def _stop_after_five(_sec: float, _ev: threading.Event | None) -> None:
            if len(clock.sleeps) >= 5:
                stop.set()

        clock.on_sleep = _stop_after_five

        _run_snapshot_loop(
            cfg,
            lambda a, t: subprocess.CompletedProcess(a, 0, "", ""),
            clock,
            stop,
            _SequenceWorker(),
            None,
            lambda c, r, now, b: {"schema_version": 2, "node_id": "vps", "collected_at": now, "sections": {}},
        )
        # Waits: 5, 10, 20 (three 503s), 60 (normal interval after 204), 5 (reset after 204 then 503)
        self.assertEqual(clock.sleeps, [5.0, 10.0, 20.0, 60.0, 5.0])

    def test_stop_event_terminates_all_threads_within_1s(self) -> None:
        cfg = _make_config()
        stop = threading.Event()
        polled = threading.Event()

        class _IdleWorker:
            def post_json(self, path: str, body: Any, timeout: float = 15.0) -> int:
                return 204

            def get_json(self, path: str, timeout: float = 35.0) -> Any:
                polled.set()
                stop.wait(timeout=0.05)
                return []

        class _WaitClock:
            def now(self) -> float:
                return 1_700_000_000.0

            def sleep(self, seconds: float, ev: threading.Event | None = None) -> None:
                if ev is not None:
                    ev.wait(timeout=seconds)

        runner_thread = threading.Thread(
            target=run_forever,
            args=(cfg, lambda a, t: subprocess.CompletedProcess(a, 0, "", ""), _WaitClock(), stop),
            kwargs={
                "worker": _IdleWorker(),
                "snapshot_fn": lambda c, r, now, b: {"schema_version": 2, "node_id": "vps", "collected_at": now, "sections": {}},
                "log_collector_fn": lambda c, r, now, ds: [],
            },
        )
        runner_thread.start()
        self.assertTrue(polled.wait(timeout=1.0))

        t0 = time.monotonic()
        stop.set()
        runner_thread.join(timeout=1.0)
        elapsed = time.monotonic() - t0
        self.assertFalse(runner_thread.is_alive())
        self.assertLess(elapsed, 1.0)

    def test_snapshot_exception_does_not_stop_command_thread(self) -> None:
        cfg = _make_config()
        stop = threading.Event()
        result_posted = threading.Event()
        posted_results: list[tuple[str, dict[str, Any]]] = []
        poll_count = 0

        class _CmdWorker:
            def post_json(self, path: str, body: Any, timeout: float = 15.0) -> int:
                if path.startswith("/api/agent/commands/"):
                    posted_results.append((path, body))
                    result_posted.set()
                    stop.set()
                return 204

            def get_json(self, path: str, timeout: float = 35.0) -> Any:
                nonlocal poll_count
                poll_count += 1
                if poll_count == 1:
                    return [{"id": "cmd-99", "kind": "job.run", "target": "health-check-all", "params": {}}]
                stop.wait(timeout=0.05)
                return []

        def exploding_snapshot(c: Config, r: Any, now: int, b: Any) -> dict[str, Any]:
            raise RuntimeError("boom in snapshot builder")

        def ok_runner(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(argv, 0, stdout="all healthy", stderr="")

        class _FastClock:
            def now(self) -> float:
                return 1_700_000_000.0

            def sleep(self, seconds: float, ev: threading.Event | None = None) -> None:
                if ev is not None:
                    ev.wait(timeout=0.02)

        t = threading.Thread(
            target=run_forever,
            args=(cfg, ok_runner, _FastClock(), stop),
            kwargs={
                "worker": _CmdWorker(),
                "snapshot_fn": exploding_snapshot,
                "log_collector_fn": lambda c, r, now, ds: [],
            },
        )
        t.start()
        self.assertTrue(result_posted.wait(timeout=2.0))
        t.join(timeout=2.0)
        self.assertFalse(t.is_alive())
        self.assertEqual(len(posted_results), 1)
        path, res = posted_results[0]
        self.assertEqual(path, "/api/agent/commands/cmd-99/result")
        self.assertTrue(res["ok"])
        self.assertEqual(res["exit_code"], 0)
        self.assertEqual(res["output"], "all healthy")

    def test_cli_missing_config_returns_exit_code_2(self) -> None:
        code = cli_main(["--config", "/nonexistent/path/agent.toml"])
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
