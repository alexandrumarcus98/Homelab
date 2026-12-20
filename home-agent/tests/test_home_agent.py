import json
import tempfile
import unittest
from pathlib import Path

from home_agent.config import Config, ConfigError, Named, load_config
from home_agent.oui import load_oui, vendor_for
from home_agent.scan import Seen, default_gateway, is_randomized_mac, parse_neigh, private_subnet_from_addr, sweep
from home_agent.snapshot import build_snapshot, device_id, load_key

NEIGH = """\
192.168.1.1 dev wlp2s0 lladdr 10:20:30:40:50:60 REACHABLE
192.168.1.20 dev wlp2s0 lladdr 3a:11:22:33:44:55 STALE
192.168.1.30 dev wlp2s0  FAILED
192.168.1.40 dev wlp2s0 lladdr 00:11:22:33:44:66 DELAY
"""
KEY = b"k" * 32
ENV = {"CF_ACCESS_CLIENT_ID": "SECRET-ID", "CF_ACCESS_CLIENT_SECRET": "SECRET-S", "HOME_BEARER_TOKEN": "SECRET-T"}


def cfg(**over) -> Config:
    base = dict(worker_url="https://ops.example.com", access_client_id="i", access_client_secret="s", bearer="t")
    base.update(over)
    return Config(**base)


class ScanTests(unittest.TestCase):
    def test_parse_neigh_drops_unanswered(self):
        got = parse_neigh(NEIGH)
        self.assertEqual([n.ip for n in got], ["192.168.1.1", "192.168.1.20", "192.168.1.40"])
        self.assertEqual(got[1].mac, "3a:11:22:33:44:55")

    def test_randomized_mac_bit(self):
        self.assertTrue(is_randomized_mac("3a:11:22:33:44:55"))
        self.assertFalse(is_randomized_mac("10:20:30:40:50:60"))

    def test_subnet_and_gateway(self):
        out = "2: wlp2s0 inet 192.168.1.50/24 brd 192.168.1.255 scope global dynamic wlp2s0\n"
        self.assertEqual(private_subnet_from_addr(out), "192.168.1.0/24")
        self.assertIsNone(private_subnet_from_addr("3: eth0 inet 8.8.8.8/24 scope global"))
        self.assertEqual(default_gateway("default via 192.168.1.1 dev wlp2s0 proto dhcp"), "192.168.1.1")

    def test_sweep_refuses_public_or_huge_ranges(self):
        with self.assertRaises(ValueError):
            sweep("8.8.8.0/24")
        with self.assertRaises(ValueError):
            sweep("10.0.0.0/16")


class SnapshotTests(unittest.TestCase):
    def test_payload_has_no_mac_or_ip_and_names_come_from_config(self):
        c = cfg(names={"10:20:30:40:50:60": Named("Router", "network")})
        seen = [Seen("10:20:30:40:50:60", "192.168.1.1", True, True), Seen("3a:11:22:33:44:55", "192.168.1.20", True, False)]
        payload, _ = build_snapshot(c, seen, {}, KEY, {"102030": "TP-Link"}, 1_000)
        text = json.dumps(payload)
        for secret in ("10:20:30", "3a:11:22", "192.168."):
            self.assertNotIn(secret, text)
        by_name = {d["name"]: d for d in payload["devices"]}
        self.assertEqual(by_name["Router"]["kind"], "network")
        self.assertEqual(by_name["Router"]["vendor"], "TP-Link")
        unknown = next(d for d in payload["devices"] if d["name"].startswith("Unknown device"))
        self.assertEqual(unknown["vendor"], "Private address")
        self.assertIs(by_name["Router"]["named"], True)
        self.assertIs(unknown["named"], False)
        self.assertEqual(len(payload["devices"][0]["id"]), 12)

    def test_ids_are_keyed_and_stable(self):
        self.assertEqual(device_id(KEY, "aa:bb:cc:dd:ee:ff"), device_id(KEY, "aa:bb:cc:dd:ee:ff"))
        self.assertNotEqual(device_id(KEY, "aa:bb:cc:dd:ee:ff"), device_id(b"x" * 32, "aa:bb:cc:dd:ee:ff"))

    def test_device_goes_offline_then_is_forgotten(self):
        c = cfg(offline_after_sec=300, forget_after_sec=1000)
        seen = [Seen("00:11:22:33:44:66", "192.168.1.40", True, False)]
        _, known = build_snapshot(c, seen, {}, KEY, {}, 1_000)
        payload, known = build_snapshot(c, [], known, KEY, {}, 1_100)
        self.assertEqual([d["online"] for d in payload["devices"]], [False])
        self.assertEqual(payload["devices"][0]["last_seen"], 1_000)
        payload, known = build_snapshot(c, [], known, KEY, {}, 2_500)
        self.assertEqual(payload["devices"], [])
        self.assertEqual(known, {})

    def test_key_file_is_created_private_and_reused(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "sub" / "id.key"
            first = load_key(path)
            self.assertEqual(oct(path.stat().st_mode & 0o777), "0o600")
            self.assertEqual(load_key(path), first)


class ConfigTests(unittest.TestCase):
    def write(self, d: str, data: dict) -> Path:
        p = Path(d) / "c.json"
        p.write_text(json.dumps(data))
        return p

    def test_loads_names_and_requires_https_and_secrets(self):
        with tempfile.TemporaryDirectory() as d:
            ok = load_config(self.write(d, {"worker_url": "https://x.example/", "devices": [{"mac": "AA-BB-CC-DD-EE-01", "name": "TV", "kind": "tv"}]}), ENV)
            self.assertEqual(ok.names["aa:bb:cc:dd:ee:01"], Named("TV", "tv"))
            self.assertNotIn("SECRET", repr(ok))  # secrets stay out of logs and tracebacks
            with self.assertRaises(ConfigError):
                load_config(self.write(d, {"worker_url": "http://x.example"}), ENV)
            with self.assertRaises(ConfigError):
                load_config(self.write(d, {"worker_url": "https://x.example"}), {})
            with self.assertRaises(ConfigError):
                load_config(self.write(d, {"worker_url": "https://x.example", "devices": [{"mac": "nope"}]}), ENV)


class OuiTests(unittest.TestCase):
    def test_vendor_lookup(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "oui.txt"
            p.write_text("102030     (base 16)\t\tTP-Link Technologies\n")
            table = load_oui((p,))
            self.assertEqual(vendor_for("10:20:30:aa:bb:cc", table), "TP-Link Technologies")
            self.assertIsNone(vendor_for("ff:ff:ff:aa:bb:cc", table))
            self.assertEqual(load_oui((Path(d) / "missing",)), {})


if __name__ == "__main__":
    unittest.main()
