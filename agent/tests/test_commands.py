"""Tests for allowlisted command execution, redaction, booth 404s, and per-target serialization."""

from __future__ import annotations

import subprocess
import sys
import threading
import unittest
from pathlib import Path
from typing import Any

_AGENT_ROOT = str(Path(__file__).resolve().parents[1])
if _AGENT_ROOT not in sys.path:
    sys.path.insert(0, _AGENT_ROOT)

from malex_ops_agent.commands import MAX_OUTPUT_BYTES, CommandLoop, execute  # noqa: E402
from malex_ops_agent.config import Config, JobSpec, Secret  # noqa: E402


def _make_config() -> Config:
    return Config(
        worker_url="https://ops.example.com",
        node_id="vps",
        access_client_id=Secret("cid"),
        access_client_secret=Secret("csec"),
        bearer=Secret("tok"),
        booth_url="http://127.0.0.1:8888",
        ops_token=Secret("ops"),
        containers_allowed=frozenset({"proxy", "booth"}),
        jobs={
            "health-check-all": JobSpec(
                id="health-check-all",
                path="/usr/local/bin/vps-watchdog.sh",
                name="Health check",
            ),
            "db-integrity": JobSpec(
                id="db-integrity",
                path="/usr/local/bin/db-integrity.sh",
                name="DB integrity",
            ),
        },
        scopes={},
        drop_categories=frozenset(),
    )


class _FakeBooth:
    def __init__(self, status: int = 200, body: Any = None) -> None:
        self.status = status
        self.body = body
        self.calls: list[tuple[str, Any]] = []

    def post_json(self, path: str, body: Any, timeout: float = 15.0) -> tuple[int, Any]:
        self.calls.append((path, body))
        return self.status, self.body


class TestCommands(unittest.TestCase):
    def test_shell_metacharacters_not_allowlisted_and_runner_never_called(self) -> None:
        cfg = _make_config()
        called: list[list[str]] = []

        def fake_run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            called.append(argv)
            return subprocess.CompletedProcess(argv, 0, stdout="", stderr="")

        res = execute(
            {"id": "c1", "kind": "container.restart", "target": "media; rm -rf /", "params": {}},
            cfg,
            fake_run,
        )
        self.assertFalse(res["ok"])
        self.assertEqual(res["output"], "not allowlisted")
        self.assertEqual(called, [])

    def test_allowlisted_container_restart_calls_exact_argv(self) -> None:
        cfg = _make_config()
        recorded: list[tuple[list[str], int]] = []

        def fake_run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            recorded.append((list(argv), timeout))
            return subprocess.CompletedProcess(argv, 0, stdout="proxy\n", stderr="")

        res = execute(
            {"id": "c2", "kind": "container.restart", "target": "proxy", "params": {}},
            cfg,
            fake_run,
        )
        self.assertTrue(res["ok"])
        self.assertEqual(res["exit_code"], 0)
        self.assertEqual(recorded, [(["docker", "restart", "--time", "20", "proxy"], 120)])

    def test_backup_snapshot_allowlist(self) -> None:
        cfg = _make_config()
        recorded: list[list[str]] = []

        def fake_run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            recorded.append(list(argv))
            return subprocess.CompletedProcess(argv, 0, stdout="started", stderr="")

        bad = execute({"id": "b1", "kind": "backup.snapshot", "target": "other"}, cfg, fake_run)
        self.assertFalse(bad["ok"])
        self.assertEqual(bad["output"], "not allowlisted")
        self.assertEqual(recorded, [])

        good = execute({"id": "b2", "kind": "backup.snapshot", "target": "restic-vps"}, cfg, fake_run)
        self.assertTrue(good["ok"])
        self.assertEqual(
            recorded,
            [["sudo", "-n", "/usr/bin/systemctl", "start", "restic-vps-backup.service"]],
        )

    def test_unknown_kind_returns_ok_false(self) -> None:
        cfg = _make_config()

        def fail_if_called(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            raise AssertionError("runner must not be called")

        res = execute({"id": "u1", "kind": "host.reboot", "target": "vps"}, cfg, fail_if_called)
        self.assertFalse(res["ok"])
        self.assertIsNone(res["exit_code"])

    def test_booth_404_returns_not_found_and_valid_seedbox_actions_forward(self) -> None:
        cfg = _make_config()
        infohash = "a" * 40
        booth_404 = _FakeBooth(status=404, body={"detail": "Not Found"})

        res = execute(
            {"id": "s1", "kind": "seedbox.pause", "target": infohash},
            cfg,
            lambda a, t: subprocess.CompletedProcess(a, 0, "", ""),
            booth_404,
        )
        self.assertFalse(res["ok"])
        self.assertEqual(res["output"], "not found")
        self.assertEqual(booth_404.calls, [("/queue/action", {"hashes": [infohash], "action": "pause"})])

        booth_ok = _FakeBooth(status=200, body={"success": True, "action": "resume", "count": 1})
        res_ok = execute(
            {"id": "s2", "kind": "seedbox.resume", "target": infohash},
            cfg,
            lambda a, t: subprocess.CompletedProcess(a, 0, "", ""),
            booth_ok,
        )
        self.assertTrue(res_ok["ok"])
        self.assertEqual(booth_ok.calls, [("/queue/action", {"hashes": [infohash], "action": "resume"})])

        booth_bl = _FakeBooth(status=200, body={"success": True})
        res_bl = execute(
            {"id": "s3", "kind": "seedbox.blacklist_research", "target": "radarr:42"},
            cfg,
            lambda a, t: subprocess.CompletedProcess(a, 0, "", ""),
            booth_bl,
        )
        self.assertTrue(res_bl["ok"])
        self.assertEqual(booth_bl.calls, [("/maintenance/blacklist-research", {"target": "radarr:42"})])

        # Non-allowlisted blacklist target (e.g. adult service) must never reach booth
        booth_unused = _FakeBooth(status=200)
        res_bad = execute(
            {"id": "s4", "kind": "seedbox.blacklist_research", "target": "whisparr:7"},
            cfg,
            lambda a, t: subprocess.CompletedProcess(a, 0, "", ""),
            booth_unused,
        )
        self.assertFalse(res_bad["ok"])
        self.assertEqual(res_bad["output"], "not allowlisted")
        self.assertEqual(booth_unused.calls, [])

    def test_output_is_redacted_and_capped_at_8kib(self) -> None:
        cfg = _make_config()

        def leaky_run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(
                argv,
                0,
                stdout="Authorization: Bearer topsecret.jwt user a.b@c.io from 8.8.8.8 " + ("Z" * 12000),
                stderr="",
            )

        res = execute({"id": "r1", "kind": "job.run", "target": "health-check-all"}, cfg, leaky_run)
        self.assertTrue(res["ok"])
        self.assertNotIn("topsecret.jwt", res["output"])
        self.assertNotIn("a.b@c.io", res["output"])
        self.assertNotIn("8.8.8.8", res["output"])
        self.assertIn("Bearer [redacted]", res["output"])
        self.assertLessEqual(len(res["output"].encode("utf-8")), MAX_OUTPUT_BYTES)

    def test_command_loop_serializes_same_target(self) -> None:
        cfg = _make_config()
        first_started = threading.Event()
        release_first = threading.Event()
        events: list[str] = []
        call_count = 0
        count_lock = threading.Lock()

        def blocking_run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            nonlocal call_count
            with count_lock:
                call_count += 1
                idx = call_count
            events.append(f"start-{idx}")
            if idx == 1:
                first_started.set()
                release_first.wait(timeout=5.0)
            events.append(f"end-{idx}")
            return subprocess.CompletedProcess(argv, 0, stdout=f"done-{idx}", stderr="")

        loop = CommandLoop(cfg, blocking_run, max_workers=2)
        try:
            f1 = loop.submit({"id": "j1", "kind": "job.run", "target": "health-check-all"})
            self.assertTrue(first_started.wait(timeout=2.0))
            f2 = loop.submit({"id": "j2", "kind": "job.run", "target": "health-check-all"})

            # Give second task a brief moment to prove it stays blocked behind the target lock
            self.assertFalse(f2.done())
            self.assertEqual(events, ["start-1"])

            release_first.set()
            r1 = f1.result(timeout=5.0)
            r2 = f2.result(timeout=5.0)
            self.assertTrue(r1["ok"])
            self.assertTrue(r2["ok"])
            self.assertEqual(events, ["start-1", "end-1", "start-2", "end-2"])
        finally:
            loop.shutdown(wait=True)


if __name__ == "__main__":
    unittest.main()
