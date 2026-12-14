"""Tests for journald cursor persistence, docker logs, vault route dropping, and bounded backlog."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from collections import deque
from pathlib import Path
from typing import Any

_AGENT_ROOT = str(Path(__file__).resolve().parents[1])
if _AGENT_ROOT not in sys.path:
    sys.path.insert(0, _AGENT_ROOT)

from malex_ops_agent.logs import (  # noqa: E402
    MAX_BACKLOG_LINES,
    MAX_MSG_CHARS,
    LogShipper,
    follow_docker,
    follow_journald,
    ship_logs,
)


class _RecordingWorker:
    def __init__(self, status: int = 204) -> None:
        self.status = status
        self.batches: list[dict[str, Any]] = []

    def post_json(self, path: str, body: Any, timeout: float = 15.0) -> int:
        assert path == "/api/ingest/logs"
        self.batches.append(body)
        return self.status


class TestLogs(unittest.TestCase):
    def test_journald_cursor_written_and_reused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cursor_path = Path(tmp) / "state" / "cursor"
            recorded_argvs: list[list[str]] = []

            def fake_run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
                recorded_argvs.append(list(argv))
                if len(recorded_argvs) == 1:
                    lines = [
                        json.dumps(
                            {
                                "__CURSOR": "s=cur1;i=10",
                                "__REALTIME_TIMESTAMP": "1700000001000000",
                                "_SYSTEMD_USER_UNIT": "malex-ops-agent.service",
                                "PRIORITY": "6",
                                "MESSAGE": "Agent started for user a.b@c.io",
                            }
                        ),
                        json.dumps(
                            {
                                "__CURSOR": "s=cur2;i=11",
                                "__REALTIME_TIMESTAMP": "1700000002000000",
                                "_SYSTEMD_USER_UNIT": "malex-ops-agent.service",
                                "PRIORITY": "3",
                                "MESSAGE": "Upstream error from 8.8.8.8",
                            }
                        ),
                    ]
                    return subprocess.CompletedProcess(argv, 0, stdout="\n".join(lines) + "\n", stderr="")
                return subprocess.CompletedProcess(argv, 0, stdout="", stderr="")

            first = follow_journald(
                cursor_path,
                ["malex-ops-agent.service"],
                fake_run,
                scopes={"systemd.malex-ops-agent": "vps"},
            )
            self.assertEqual(len(first), 2)
            self.assertIn("-n", recorded_argvs[0])
            self.assertIn("200", recorded_argvs[0])
            self.assertEqual(first[0]["level"], "info")
            self.assertEqual(first[0]["msg"], "Agent started for user [email]")
            self.assertEqual(first[1]["level"], "error")
            self.assertEqual(first[1]["msg"], "Upstream error from [ip]")
            self.assertEqual(cursor_path.read_text(encoding="utf-8").strip(), "s=cur2;i=11")

            follow_journald(cursor_path, ["malex-ops-agent.service"], fake_run)
            self.assertIn("--after-cursor=s=cur2;i=11", recorded_argvs[1])
            self.assertNotIn("-n", recorded_argvs[1])

    def test_vault_and_adult_route_lines_dropped(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cursor_path = Path(tmp) / "cursor"

            def fake_journal(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
                entries = [
                    {
                        "__CURSOR": "c1",
                        "__REALTIME_TIMESTAMP": "1700000001000000",
                        "_SYSTEMD_UNIT": "booth.service",
                        "PRIORITY": "6",
                        "MESSAGE": "POST /api/vault/unlock 200",
                    },
                    {
                        "__CURSOR": "c2",
                        "__REALTIME_TIMESTAMP": "1700000002000000",
                        "_SYSTEMD_UNIT": "booth.service",
                        "PRIORITY": "6",
                        "MESSAGE": "GET /api/adult-preview/123 200",
                    },
                    {
                        "__CURSOR": "c3",
                        "__REALTIME_TIMESTAMP": "1700000003000000",
                        "_SYSTEMD_UNIT": "booth.service",
                        "PRIORITY": "6",
                        "MESSAGE": "GET /preview/img/abc 200",
                    },
                    {
                        "__CURSOR": "c4",
                        "__REALTIME_TIMESTAMP": "1700000004000000",
                        "_SYSTEMD_UNIT": "booth.service",
                        "PRIORITY": "4",
                        "MESSAGE": "GET /api/health 200 WARN slow",
                    },
                ]
                return subprocess.CompletedProcess(
                    argv, 0, stdout="\n".join(json.dumps(e) for e in entries), stderr=""
                )

            lines = follow_journald(cursor_path, ["booth.service"], fake_journal, user=False)
            self.assertEqual(len(lines), 1)
            self.assertIn("/api/health", lines[0]["msg"])
            self.assertEqual(lines[0]["level"], "warn")
            self.assertEqual(cursor_path.read_text(encoding="utf-8").strip(), "c4")

    def test_follow_docker_parses_levels_drops_vault_and_redacts(self) -> None:
        def fake_docker(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            stdout = (
                "2026-12-13T17:00:00.123456789Z INFO GET /api/health ok\n"
                "2026-12-13T17:00:01Z INFO GET /api/vault/status 200\n"
            )
            stderr = "2026-12-13T17:00:02Z ERROR failed Authorization: Bearer secret123\n"
            return subprocess.CompletedProcess(argv, 0, stdout=stdout, stderr=stderr)

        lines = follow_docker("booth", 1_700_000_000, fake_docker, scopes={"container.booth": "media"})
        self.assertEqual(len(lines), 2)
        self.assertEqual(lines[0]["scope"], "media")
        self.assertEqual(lines[0]["level"], "info")
        self.assertEqual(lines[1]["level"], "error")
        self.assertNotIn("secret123", lines[1]["msg"])
        self.assertIn("Bearer [redacted]", lines[1]["msg"])

    def test_backlog_bounded_to_5000_when_worker_down_and_batches_500_when_up(self) -> None:
        backlog: deque[dict[str, Any]] = deque(maxlen=MAX_BACKLOG_LINES)
        down_worker = _RecordingWorker(status=503)

        lines = [
            {"ts": 1_700_000_000 + i, "nodeId": "vps", "scope": "vps", "unit": "app", "level": "info", "msg": f"line-{i}"}
            for i in range(6000)
        ]
        ok = ship_logs(down_worker, lines, node_id="vps", backlog=backlog)
        self.assertFalse(ok)
        self.assertEqual(len(backlog), 5000)
        # Oldest 1,000 lines dropped; first remaining line is line-1000
        self.assertEqual(backlog[0]["msg"], "line-1000")
        self.assertEqual(backlog[-1]["msg"], "line-5999")

        up_worker = _RecordingWorker(status=204)
        ok_now = ship_logs(up_worker, [], node_id="vps", backlog=backlog)
        self.assertTrue(ok_now)
        self.assertEqual(len(backlog), 0)
        self.assertEqual(len(up_worker.batches), 10)
        self.assertTrue(all(len(b["lines"]) == 500 for b in up_worker.batches))

    def test_long_message_truncated_to_2048_chars(self) -> None:
        shipper = LogShipper()
        worker = _RecordingWorker(status=204)
        shipper.enqueue(
            [{"ts": 1_700_000_000, "nodeId": "vps", "scope": "vps", "unit": "app", "level": "info", "msg": "A" * 4096}]
        )
        self.assertTrue(shipper.flush(worker, node_id="vps"))
        self.assertEqual(len(worker.batches[0]["lines"][0]["msg"]), MAX_MSG_CHARS)


if __name__ == "__main__":
    unittest.main()
