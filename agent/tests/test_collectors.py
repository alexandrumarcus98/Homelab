"""Fixture replay unit tests for all snapshot collectors and build_snapshot."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any, Mapping
from unittest import mock

_AGENT_ROOT = str(Path(__file__).resolve().parents[1])
if _AGENT_ROOT not in sys.path:
    sys.path.insert(0, _AGENT_ROOT)

from malex_ops_agent.collectors.backups import collect_backups  # noqa: E402
from malex_ops_agent.collectors.jobs import collect_jobs  # noqa: E402
from malex_ops_agent.collectors.network import collect_network  # noqa: E402
from malex_ops_agent.collectors.seedbox import collect_seedbox_bundle  # noqa: E402
from malex_ops_agent.collectors.units import collect_units  # noqa: E402
from malex_ops_agent.collectors.updates import collect_updates  # noqa: E402
from malex_ops_agent.collectors.users import collect_host_users  # noqa: E402
from malex_ops_agent.config import Config, DatabaseSpec, JobSpec, Secret  # noqa: E402
from malex_ops_agent.snapshot import build_snapshot  # noqa: E402

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_NOW = 1_700_000_100


def _read_fixture(name: str) -> str:
    return (_FIXTURES / name).read_text(encoding="utf-8")


def _ok(argv: list[str], stdout: str = "", stderr: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(argv, 0, stdout=stdout, stderr=stderr)


def _fail(argv: list[str], code: int = 1, stderr: str = "error") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(argv, code, stdout="", stderr=stderr)


class _FakeBoothClient:
    def __init__(self, payload: dict[str, Any]) -> None:
        self._payload = payload

    def get_json(self, path: str, timeout: float = 10.0) -> Any:
        assert path == "/snapshot"
        return self._payload


class _FixtureRunner:
    def __init__(self) -> None:
        self.calls: list[tuple[list[str], int, Mapping[str, str] | None]] = []

    def __call__(
        self,
        argv: list[str],
        timeout: int,
        extra_env: Mapping[str, str] | None = None,
    ) -> subprocess.CompletedProcess[str]:
        self.calls.append((list(argv), timeout, extra_env))
        if argv[:3] == ["docker", "ps", "-a"]:
            return _ok(argv, _read_fixture("docker_ps.jsonl"))
        if argv[:2] == ["docker", "stats"]:
            return _ok(argv, _read_fixture("docker_stats.jsonl"))
        if argv[:2] == ["docker", "inspect"]:
            name = argv[-1]
            if name == "proxy":
                return _ok(
                    argv,
                    (
                        '{"Status":"running","Running":true,"RestartCount":1,'
                        '"StartedAt":"2023-11-14T21:15:00Z","Health":{"Status":"healthy"}}'
                        '{"443/tcp":[{"HostIp":"0.0.0.0","HostPort":"443"}],'
                        '"8080/tcp":[{"HostIp":"127.0.0.1","HostPort":"8080"}]}'
                    ),
                )
            if name == "booth":
                return _ok(
                    argv,
                    (
                        '{"Status":"running","Running":true,"RestartCount":0,'
                        '"StartedAt":"2023-11-14T22:00:00Z"}'
                        '{"8888/tcp":[{"HostIp":"127.0.0.1","HostPort":"8888"}],'
                        '"9000/tcp":[{"HostIp":"10.10.0.1","HostPort":"9000"}]}'
                    ),
                )
            if name == "worker-aux":
                return _ok(
                    argv,
                    '{"Status":"exited","Running":false,"RestartCount":0,"StartedAt":"0001-01-01T00:00:00Z"}{}',
                )
            return _fail(argv)
        if argv[:2] == ["systemctl", "list-units"]:
            return _ok(argv, _read_fixture("systemctl_units.json"))
        if argv[:4] == ["sudo", "-n", "/usr/bin/wg", "show"]:
            return _ok(argv, _read_fixture("wg_dump.txt"))
        if argv[:3] == ["sudo", "-n", "/usr/sbin/ufw"]:
            return _ok(argv, _read_fixture("ufw_status.txt"))
        if argv[:3] == ["sudo", "-n", "/usr/bin/fail2ban-client"]:
            return _ok(argv, _read_fixture("fail2ban_sshd.txt"))
        if argv[:2] == ["restic", "snapshots"]:
            return _ok(argv, _read_fixture("restic_snapshots.json"))
        if argv == ["crontab", "-l"]:
            return _ok(argv, _read_fixture("crontab.txt"))
        if argv[:2] == ["systemctl", "list-timers"]:
            return _ok(argv, _read_fixture("systemctl_timers.json"))
        if argv[:2] == ["systemctl", "show"]:
            return _ok(
                argv,
                "ExecMainStatus=0\nExecMainStartTimestampMonotonic=10000000\nExecMainExitTimestampMonotonic=12500000\n",
            )
        if argv[:2] == ["apt", "list"]:
            return _ok(argv, _read_fixture("apt_upgradable.txt"))
        if argv[:2] == ["id", "-nG"]:
            return _ok(argv, "deploy sudo docker\n")
        if argv[:2] == ["ssh-keygen", "-lf"]:
            return _ok(argv, _read_fixture("ssh_keygen.txt"))
        return _fail(argv, stderr=f"unexpected argv: {argv}")


def _make_config(tmp_dir: Path) -> Config:
    restic_env = tmp_dir / "restic.env"
    restic_env.write_text("RESTIC_REPOSITORY=/srv/restic\nRESTIC_PASSWORD=fixture-restic-pass\n", encoding="utf-8")

    db_file = tmp_dir / "booth.db"
    db_file.write_bytes(b"x" * 4096)

    state_dir = tmp_dir / "state"
    state_dir.mkdir()
    (state_dir / "db-integrity.json").write_text(
        json.dumps({"checked_at": _NOW - 300, "ok": True}),
        encoding="utf-8",
    )

    watchdog_log = tmp_dir / "watchdog.log"
    watchdog_log.write_text(
        "2026-12-13T10:00:00Z Authorization: Bearer secret_log_tok from 8.8.8.8 user leak@example.com OK\n",
        encoding="utf-8",
    )

    return Config(
        worker_url="https://ops.example.com",
        node_id="vps",
        access_client_id=Secret("cid"),
        access_client_secret=Secret("csec"),
        bearer=Secret("tok"),
        booth_url="http://127.0.0.1:8888",
        ops_token=Secret("ops"),
        containers_allowed=frozenset({"proxy", "booth"}),
        containers_aux=frozenset({"worker-aux"}),
        systemd_units=("caddy.service", "ssh.service"),
        jobs={
            "health-check-all": JobSpec(
                id="health-check-all",
                path="/usr/local/bin/vps-watchdog.sh",
                name="Host health check",
                node="vps",
                schedule_hint="*/5 * * * *",
                log=str(watchdog_log),
            ),
            "db-integrity": JobSpec(
                id="db-integrity",
                path="/usr/local/bin/db-integrity.sh",
                name="DB integrity",
                node="vps",
                kind="systemd-timer",
                systemd_unit="db-integrity.timer",
            ),
        },
        scopes={
            "container.proxy": "site",
            "container.booth": "media",
            "systemd.caddy": "site",
        },
        drop_categories=frozenset({"private", "restricted"}),
        wg_iface="wg0",
        wg_peers={
            "AAAA1111": "workstation",
            "BBBB2222": "seedbox-01",
            "CCCC3333": "laptop",
        },
        fail2ban_jails=("sshd",),
        cert_hosts=("example.com", "media.example.com"),
        restic_env_file=restic_env,
        databases=(DatabaseSpec(name="booth", path=str(db_file), node_id="vps", engine="sqlite"),),
        host_users=("deploy",),
        state_dir=state_dir,
        check_images=False,
    )


class TestCollectors(unittest.TestCase):
    def test_units_aux_stopped_and_local_bindings_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))
            runner = _FixtureRunner()
            units = collect_units(runner, cfg, _NOW)

            by_id = {u["id"]: u for u in units}
            self.assertIn("docker:proxy", by_id)
            self.assertIn("docker:booth", by_id)
            self.assertIn("docker:worker-aux", by_id)
            self.assertIn("systemd:caddy", by_id)
            self.assertIn("systemd:ssh", by_id)
            self.assertNotIn("systemd:unlisted", by_id)

            proxy = by_id["docker:proxy"]
            self.assertEqual(proxy["scope"], "site")
            self.assertEqual(proxy["actions"], ["container.restart"])
            self.assertEqual(proxy["bindings"], ["127.0.0.1:8080"])
            self.assertEqual(proxy["cpuPct"], 1.25)
            self.assertEqual(proxy["memBytes"], 64 * 1024 * 1024)
            self.assertFalse(proxy["aux"])

            booth = by_id["docker:booth"]
            self.assertEqual(booth["bindings"], ["127.0.0.1:8888", "10.10.0.1:9000"])

            aux = by_id["docker:worker-aux"]
            self.assertTrue(aux["aux"])
            self.assertEqual(aux["state"], "exited")
            self.assertEqual(aux["actions"], [])
            self.assertNotEqual(aux["health"], "fail")

    def test_network_strips_wg_keys_and_endpoints_and_handles_zero_handshake(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))
            runner = _FixtureRunner()
            net = collect_network(
                runner,
                cfg,
                _NOW,
                cert_probe=lambda host, port, timeout: _NOW + 86_400 * 30,
            )

            wg = net["wg"]
            self.assertIsNotNone(wg)
            self.assertEqual(wg["iface"], "wg0")
            self.assertEqual(len(wg["peers"]), 3)
            self.assertEqual([p["name"] for p in wg["peers"]], ["workstation", "seedbox-01", "laptop"])
            self.assertEqual(wg["peers"][0]["latestHandshakeSec"], 60)
            self.assertIsNone(wg["peers"][1]["latestHandshakeSec"])
            for peer in wg["peers"]:
                self.assertNotIn("publicKey", peer)
                self.assertNotIn("endpoint", peer)
                self.assertEqual(
                    set(peer.keys()),
                    {"name", "allowedIps", "latestHandshakeSec", "rxBytes", "txBytes"},
                )

            fw = net["firewall"]
            self.assertTrue(fw["active"])
            self.assertEqual(fw["defaultIncoming"], "deny")
            ports = {(r["port"], r["proto"], r["action"]) for r in fw["rules"]}
            self.assertIn(("22", "tcp", "limit"), ports)
            self.assertIn(("443", "tcp", "allow"), ports)
            self.assertIn(("51820", "udp", "allow"), ports)
            # Email in UFW comment must be redacted
            ssh_rule = next(r for r in fw["rules"] if r["port"] == "22")
            self.assertNotIn("ops@example.com", ssh_rule["comment"])

            self.assertEqual(net["fail2ban"], [{"name": "sshd", "banned": 2, "totalBanned": 41}])
            self.assertEqual(len(net["certs"]), 2)

    def test_backups_sorts_restic_newest_first_and_reads_db_integrity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))
            runner = _FixtureRunner()
            backups = collect_backups(runner, cfg, _NOW)

            restic_snaps = backups["restic"]
            self.assertEqual([s["id"] for s in restic_snaps], ["bbbb4444", "aaaa1111"])
            self.assertEqual(restic_snaps[0]["sizeBytes"], 120_000_000)
            self.assertEqual(restic_snaps[0]["durationSec"], 21.25)

            # Verify restic password was passed via extra_env, never on argv
            restic_call = next(c for c in runner.calls if c[0][:2] == ["restic", "snapshots"])
            self.assertNotIn("fixture-restic-pass", " ".join(restic_call[0]))
            self.assertEqual((restic_call[2] or {}).get("RESTIC_PASSWORD"), "fixture-restic-pass")

            dbs = backups["databases"]
            self.assertEqual(len(dbs), 1)
            self.assertEqual(dbs[0]["sizeBytes"], 4096)
            self.assertTrue(dbs[0]["checkOk"])
            self.assertEqual(dbs[0]["lastCheckAt"], _NOW - 300)

            # Second call within TTL reuses cached Restic snapshots without invoking restic again
            backups_cached = collect_backups(runner, cfg, _NOW + 60)
            self.assertEqual([s["id"] for s in backups_cached["restic"]], ["bbbb4444", "aaaa1111"])
            restic_calls = [c for c in runner.calls if c[0][:2] == ["restic", "snapshots"]]
            self.assertEqual(len(restic_calls), 1)
            self.assertIn("--no-lock", restic_calls[0][0])

    def test_backups_keeps_databases_when_restic_times_out(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))

            def timeout_runner(argv: list[str], timeout: int, extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
                del extra_env
                raise subprocess.TimeoutExpired(argv, timeout)

            backups = collect_backups(timeout_runner, cfg, _NOW)
            self.assertEqual(backups["restic"], [])
            self.assertEqual(len(backups["databases"]), 1)
            self.assertTrue(backups["databases"][0]["checkOk"])

    def test_jobs_skips_unmatched_crontab_lines_and_redacts_log_tail(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))
            runner = _FixtureRunner()
            jobs = collect_jobs(runner, cfg, _NOW)

            ids = [j["id"] for j in jobs]
            self.assertEqual(ids, ["health-check-all", "db-integrity"])
            rendered = json.dumps(jobs)
            self.assertNotIn("private-secret-sync", rendered)
            self.assertNotIn("topsecret", rendered)

            hc = next(j for j in jobs if j["id"] == "health-check-all")
            self.assertEqual(hc["schedule"], "*/5 * * * *")
            self.assertTrue(hc["runnable"])
            self.assertIsNotNone(hc["lastOutput"])
            self.assertNotIn("secret_log_tok", hc["lastOutput"])
            self.assertNotIn("8.8.8.8", hc["lastOutput"])
            self.assertNotIn("leak@example.com", hc["lastOutput"])
            self.assertIn("[redacted]", hc["lastOutput"])

            dbi = next(j for j in jobs if j["id"] == "db-integrity")
            self.assertEqual(dbi["kind"], "systemd-timer")
            self.assertEqual(dbi["lastExit"], 0)
            self.assertEqual(dbi["lastDurationSec"], 2.5)
            self.assertEqual(dbi["nextRunAt"], 1_700_010_000)

    def test_updates_marks_security_origin_and_skips_images_by_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))
            runner = _FixtureRunner()
            updates = collect_updates(runner, cfg, _NOW)

            by_name = {u["name"]: u for u in updates}
            self.assertEqual(by_name["openssl"]["kind"], "security")
            self.assertEqual(by_name["curl"]["kind"], "security")
            self.assertEqual(by_name["git"]["kind"], "package")
            self.assertEqual(by_name["openssl"]["from"], "3.0.13-0ubuntu3.4")
            self.assertEqual(by_name["openssl"]["to"], "3.0.13-0ubuntu3.5")
            self.assertFalse(any(c[0][:2] == ["docker", "manifest"] for c in runner.calls))

    def test_host_users_shortens_ssh_fingerprints(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = _make_config(tmp_dir)
            fake_home = tmp_dir / "home_deploy"
            (fake_home / ".ssh").mkdir(parents=True)
            (fake_home / ".ssh" / "authorized_keys").write_text("ssh-ed25519 AAAA... test\n", encoding="utf-8")

            runner = _FixtureRunner()
            users = collect_host_users(runner, cfg, _NOW, home_resolver=lambda _u: fake_home)
            self.assertEqual(len(users), 1)
            self.assertTrue(users[0]["sudo"])
            self.assertEqual(
                users[0]["keyFingerprints"],
                ["SHA256:AbCd...BcDe", "SHA256:9876...6543"],
            )
            rendered = json.dumps(users)
            self.assertNotIn("private-user@example.com", rendered)
            self.assertNotIn("AbCdEfGhIjKlMnOpQrStUvWxYz", rendered)

    def test_seedbox_maps_camel_case_eta_null_and_drops_private_categories(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cfg = _make_config(Path(tmp))
            booth = _FakeBoothClient(json.loads(_read_fixture("booth_snapshot.json")))
            bundle = collect_seedbox_bundle(booth, cfg, _NOW)  # type: ignore[arg-type]
            self.assertIsNotNone(bundle)
            seedbox, booth_users = bundle  # type: ignore[misc]

            self.assertEqual(seedbox["downBps"], 12_500_000)
            self.assertEqual(seedbox["upBps"], 3_200_000)
            self.assertEqual(seedbox["freeBytes"], 540_000_000_000)
            self.assertEqual(seedbox["activeTorrents"], 2)
            self.assertEqual(len(seedbox["queue"]), 2)
            self.assertEqual(seedbox["queue"][0]["id"], "a" * 40)
            self.assertEqual(seedbox["queue"][0]["downBps"], 12_500_000)
            self.assertEqual(seedbox["queue"][0]["etaSec"], 320)
            self.assertEqual(seedbox["queue"][0]["seeds"], 45)
            self.assertEqual(seedbox["queue"][0]["peers"], 12)
            self.assertIsNone(seedbox["queue"][1]["etaSec"])
            self.assertEqual(seedbox["maintenance"]["arrWarnings"], 1)

            self.assertEqual(
                booth_users,
                [{"username": "alex", "role": "admin", "emailMasked": "a***@e***.com", "passkeys": 2, "active": True}],
            )

    def test_build_snapshot_isolates_failing_collector_and_contains_no_fixture_secrets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = _make_config(tmp_dir)
            fake_home = tmp_dir / "home_deploy"
            (fake_home / ".ssh").mkdir(parents=True)
            (fake_home / ".ssh" / "authorized_keys").write_text("ssh-ed25519 AAAA... test\n", encoding="utf-8")

            runner = _FixtureRunner()
            booth = _FakeBoothClient(json.loads(_read_fixture("booth_snapshot.json")))

            snap = build_snapshot(
                cfg,
                runner,
                _NOW,
                booth=booth,  # type: ignore[arg-type]
                cert_probe=lambda h, p, t: _NOW + 86_400,
                home_resolver=lambda _u: fake_home,
            )
            self.assertEqual(snap["schema_version"], 2)
            self.assertEqual(snap["node_id"], "vps")
            self.assertEqual(
                set(snap["sections"].keys()),
                {"units", "network", "backups", "jobs", "updates", "host_users", "seedbox", "booth_users"},
            )

            dumped = json.dumps(snap)
            deny_list = [
                "PRIVKEY_SECRET_NEVER_LEAK",
                "HOSTPUB_SECRET_NEVER_LEAK",
                "AAAA1111PEERKEY_NEVER_LEAK",
                "BBBB2222PEERKEY_NEVER_LEAK",
                "198.51.100.10",
                "203.0.113.20",
                "192.0.2.30",
                "ops@example.com",
                "8.8.4.4",
                "9.9.9.9",
                "private-secret-sync",
                "secret_log_tok",
                "leak@example.com",
                "8.8.8.8",
                "private-user@example.com",
                "backup-key@example.net",
                "Restricted Drop Item",
                "fixture-restic-pass",
            ]
            for forbidden in deny_list:
                self.assertNotIn(forbidden, dumped, f"Leaked forbidden string: {forbidden}")

            # Verify a raising collector only omits its own section
            with mock.patch("malex_ops_agent.snapshot.collect_updates", side_effect=RuntimeError("apt crashed")):
                partial = build_snapshot(
                    cfg,
                    runner,
                    _NOW,
                    booth=booth,  # type: ignore[arg-type]
                    cert_probe=lambda h, p, t: _NOW + 86_400,
                    home_resolver=lambda _u: fake_home,
                )
            self.assertNotIn("updates", partial["sections"])
            self.assertIn("units", partial["sections"])
            self.assertIn("network", partial["sections"])
            self.assertIn("seedbox", partial["sections"])


if __name__ == "__main__":
    unittest.main()
