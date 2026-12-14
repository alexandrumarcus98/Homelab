"""Table-driven tests for redact() covering credentials, emails, IPv4, and IPv6."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

_AGENT_ROOT = str(Path(__file__).resolve().parents[1])
if _AGENT_ROOT not in sys.path:
    sys.path.insert(0, _AGENT_ROOT)

from malex_ops_agent.redact import redact  # noqa: E402


class TestRedact(unittest.TestCase):
    def test_table_cases(self) -> None:
        cases: list[tuple[str, str, list[str], list[str]]] = [
            (
                "bearer header",
                "Authorization: Bearer abc.def",
                ["Bearer [redacted]"],
                ["abc.def"],
            ),
            (
                "basic header",
                "Authorization: Basic dXNlcjpwYXNz",
                ["Basic [redacted]"],
                ["dXNlcjpwYXNz"],
            ),
            (
                "query token param",
                "GET /x?token=s3cr3t&y=1",
                ["token=[redacted]&y=1"],
                ["s3cr3t"],
            ),
            (
                "password and api_key params",
                "login password=hunter2&api_key=xyz987&sig=deadbeef ok",
                ["password=[redacted]", "api_key=[redacted]", "sig=[redacted]"],
                ["hunter2", "xyz987", "deadbeef"],
            ),
            (
                "cookie header line",
                "Cookie: session=abc123; theme=dark\nNext line ok",
                ["Cookie: [redacted]", "Next line ok"],
                ["abc123", "theme=dark"],
            ),
            (
                "email address",
                "user a.b@c.io logged in",
                ["user [email] logged in"],
                ["a.b@c.io"],
            ),
            (
                "TEST-NET-3 IPv4 kept",
                "from 203.0.113.9",
                ["from 203.0.113.9"],
                ["[ip]"],
            ),
            (
                "TEST-NET-1 and 2 and RFC1918-10 kept",
                "peers 192.0.2.1 198.51.100.4 10.8.0.2",
                ["192.0.2.1", "198.51.100.4", "10.8.0.2"],
                ["[ip]"],
            ),
            (
                "public IPv4 redacted",
                "from 8.8.8.8",
                ["from [ip]"],
                ["8.8.8.8"],
            ),
            (
                "loopback with port kept",
                "listening on 127.0.0.1:8096",
                ["127.0.0.1:8096"],
                ["[ip]"],
            ),
            (
                "documentation IPv6 kept",
                "peer 2001:db8::1 connected",
                ["2001:db8::1"],
                ["[ip6]"],
            ),
            (
                "global IPv6 redacted",
                "from 2a01:4f8::1 rejected",
                ["from [ip6] rejected"],
                ["2a01:4f8::1"],
            ),
            (
                "loopback and link-local IPv6 kept",
                "local ::1 and fe80::1",
                ["::1", "fe80::1"],
                ["[ip6]"],
            ),
            (
                "timestamps preserved",
                "2026-12-13T17:27:53Z 12:34:56 INFO service healthy",
                ["2026-12-13T17:27:53Z", "12:34:56", "INFO service healthy"],
                ["[ip]", "[ip6]"],
            ),
        ]

        for label, raw, must_contain, must_not_contain in cases:
            with self.subTest(label=label):
                out = redact(raw)
                for expected in must_contain:
                    self.assertIn(expected, out)
                for forbidden in must_not_contain:
                    self.assertNotIn(forbidden, out)


if __name__ == "__main__":
    unittest.main()
