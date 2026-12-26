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


class TestOwnRoutineNoise(unittest.TestCase):
    """The agent must not ship the audit lines its own polling creates."""

    AGENT = "malex-ops-agent.service"

    def _collect(self, entries: list[tuple[str, str, str, str]]) -> list[str]:
        stdout = "\n".join(
            json.dumps(
                {
                    "__CURSOR": f"c{i}",
                    "_SYSTEMD_USER_UNIT": unit,
                    "SYSLOG_IDENTIFIER": ident,
                    "PRIORITY": prio,
                    "MESSAGE": msg,
                }
            )
            for i, (unit, ident, prio, msg) in enumerate(entries)
        )

        def run(argv: list[str], timeout: int) -> subprocess.CompletedProcess:
            return subprocess.CompletedProcess(argv, 0, stdout=stdout, stderr="")

        with tempfile.TemporaryDirectory() as tmp:
            lines = follow_journald(Path(tmp) / "cursor", [self.AGENT], run)
        return [line["msg"] for line in lines]

    def test_drops_routine_collector_sudo_and_crontab_lines(self) -> None:
        sudo = "  deploy :  PWD=/srv/agent ; USER=root ; COMMAND="
        noise = [
            (self.AGENT, "sudo", "6", "pam_unix(sudo:session): session opened for user root(uid=0) by deploy(uid=1000)"),
            (self.AGENT, "sudo", "6", "pam_unix(sudo:session): session closed for user root"),
            (self.AGENT, "sudo", "5", sudo + "/usr/bin/wg show wg0 dump"),
            (self.AGENT, "sudo", "5", sudo + "/usr/sbin/ufw status verbose"),
            (self.AGENT, "sudo", "5", sudo + "/usr/bin/fail2ban-client status sshd"),
            (self.AGENT, "crontab", "6", "(deploy) LIST (deploy)"),
        ]
        self.assertEqual(self._collect(noise), [])

    def test_keeps_failures_actions_and_other_units(self) -> None:
        pwd = "PWD=/srv/agent ; USER=root ; COMMAND="
        keep = [
            (self.AGENT, "sudo", "1", "deploy : command not allowed ; " + pwd + "/usr/sbin/ufw status verbose"),
            (self.AGENT, "sudo", "5", "deploy : " + pwd + "/usr/bin/systemctl start restic-vps-backup.service"),
            (self.AGENT, "sudo", "3", "pam_unix(sudo:auth): authentication failure; user=deploy"),
            (self.AGENT, "python3", "6", "snapshot ingest failed with status 500"),
            ("other.service", "sudo", "6", "pam_unix(sudo:session): session closed for user root"),
        ]
        self.assertEqual(len(self._collect(keep)), len(keep))


class TestRoutineAndAdultLines(unittest.TestCase):
    """Successful monitoring requests and adult-library lines are never shipped."""

    def _collect(self, bodies: list[str]) -> list[str]:
        stdout = "\n".join(f"2026-12-13T17:00:00Z {body}" for body in bodies)

        def run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(argv, 0, stdout=stdout, stderr="")

        return [line["msg"] for line in follow_docker("media-search", 1_700_000_000, run)]

    @staticmethod
    def _request(path: str, status: int) -> str:
        return json.dumps({"level": "INFO", "message": f"GET {path} -> {status} (1.2ms)"})

    def test_drops_successful_health_and_agent_requests(self) -> None:
        routine = [self._request("/api/health", 200), self._request("/api/ops/v1/snapshot", 200)]
        self.assertEqual(self._collect(routine), [])

    def test_keeps_failed_and_other_requests(self) -> None:
        keep = [
            self._request("/api/health", 503),
            self._request("/api/ops/v1/snapshot", 401),
            self._request("/api/healthz-report", 200),
            self._request("/api/grab/history", 200),
        ]
        self.assertEqual(len(self._collect(keep)), len(keep))

    def test_drops_lines_mentioning_adult_content(self) -> None:
        adult = [
            "INFO Adult preview image served indexer=example cached=false",
            "WARNING PornoLab search timed out",
            "ERROR Whisparr request failed",
        ]
        self.assertEqual(self._collect(adult), [])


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

    def test_prefers_structured_json_level_over_text_regex(self) -> None:
        warn_line = json.dumps(
            {
                "level": "warn",
                "logger": "http.handlers.reverse_proxy",
                "msg": "aborting with incomplete response",
                "error": "context canceled",
            }
        )
        info_line = json.dumps({"level": "INFO", "message": "Handled ERROR token in payload"})
        stdout = f"2026-12-26T20:50:27Z {warn_line}\n2026-12-26T20:50:28Z {info_line}\n"

        def run(argv: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
            return subprocess.CompletedProcess(argv, 0, stdout=stdout, stderr="")

        collected = follow_docker("caddy-proxy", 1_700_000_000, run)
        self.assertEqual([line["level"] for line in collected], ["warn", "info"])


if __name__ == "__main__":
    unittest.main()
