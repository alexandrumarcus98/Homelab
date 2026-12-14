"""Network collector: WireGuard peers, UFW rules, Fail2ban jails, and TLS certs."""

from __future__ import annotations

import re
import socket
import ssl
from collections.abc import Callable
from typing import Any

from ..config import Config
from ..redact import redact
from ..runner import Runner

CertProbe = Callable[[str, int, float], int | None]

_UFW_DEFAULT_RE = re.compile(r"Default:\s*(deny|allow|reject)\s*\(incoming\)", re.IGNORECASE)
_UFW_RULE_RE = re.compile(
    r"^(?P<to>\S+?)(?:\s+\(v6\))?\s+(?P<action>ALLOW|DENY|REJECT|LIMIT)\s+(?P<dir>IN|OUT|FWD)\s+(?P<rest>.*)$",
    re.IGNORECASE,
)
_F2B_CUR_RE = re.compile(r"Currently banned:\s*(\d+)")
_F2B_TOT_RE = re.compile(r"Total banned:\s*(\d+)")


def default_cert_probe(host: str, port: int = 443, timeout: float = 5.0) -> int | None:
    """Perform a TLS handshake and return certificate expiry as Unix seconds."""
    ctx = ssl.create_default_context()
    with socket.create_connection((host, port), timeout=timeout) as sock:
        with ctx.wrap_socket(sock, server_hostname=host) as ssock:
            cert = ssock.getpeercert()
            if not cert or "notAfter" not in cert:
                return None
            return int(ssl.cert_time_to_seconds(str(cert["notAfter"])))


def _match_wg_peer_name(pubkey: str, peer_map: dict[str, str], index: int) -> str:
    best_prefix = ""
    best_name = ""
    for prefix, name in peer_map.items():
        if pubkey.startswith(prefix) and len(prefix) > len(best_prefix):
            best_prefix = prefix
            best_name = name
    return best_name or f"peer-{index}"


def _collect_wg(run: Runner, cfg: Config, now: int) -> dict[str, Any] | None:
    proc = run(["sudo", "-n", "/usr/bin/wg", "show", cfg.wg_iface, "dump"], 10)
    if proc.returncode != 0:
        return None

    lines = [ln for ln in proc.stdout.splitlines() if ln.strip()]
    if not lines:
        return {"iface": cfg.wg_iface, "peers": []}

    peers: list[dict[str, Any]] = []
    # Line 0 is the interface line (contains private/public key); always skip it.
    for idx, line in enumerate(lines[1:], start=1):
        parts = line.split("\t")
        if len(parts) < 8:
            continue
        pubkey = parts[0].strip()
        allowed_ips = parts[3].strip()
        try:
            handshake_ts = int(parts[4].strip())
            rx_bytes = max(0, int(parts[5].strip()))
            tx_bytes = max(0, int(parts[6].strip()))
        except ValueError:
            continue

        latest_handshake_sec = None if handshake_ts <= 0 else max(0, now - handshake_ts)
        # Strictly omit publicKey, presharedKey, and endpoint (Privacy P4).
        peers.append(
            {
                "name": _match_wg_peer_name(pubkey, cfg.wg_peers, idx),
                "allowedIps": allowed_ips,
                "latestHandshakeSec": latest_handshake_sec,
                "rxBytes": rx_bytes,
                "txBytes": tx_bytes,
            }
        )

    return {"iface": cfg.wg_iface, "peers": peers}


def _collect_firewall(run: Runner) -> dict[str, Any] | None:
    proc = run(["sudo", "-n", "/usr/sbin/ufw", "status", "verbose"], 10)
    if proc.returncode != 0:
        return None

    active = False
    default_incoming = "deny"
    rules: list[dict[str, Any]] = []
    seen_rules: set[tuple[str, str, str]] = set()
    in_rules = False

    for raw_line in proc.stdout.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.lower().startswith("status:"):
            active = "active" in line.lower() and "inactive" not in line.lower()
            continue
        default_match = _UFW_DEFAULT_RE.search(line)
        if default_match:
            default_incoming = default_match.group(1).lower()
            continue
        if line.startswith("--"):
            in_rules = True
            continue
        if not in_rules:
            continue

        match = _UFW_RULE_RE.match(line)
        if not match or match.group("dir").upper() != "IN":
            continue

        to_field = match.group("to")
        if "/" in to_field:
            port, raw_proto = to_field.split("/", 1)
            proto = raw_proto.lower() if raw_proto.lower() in ("tcp", "udp") else "any"
        else:
            port = to_field
            proto = "any"

        raw_action = match.group("action").upper()
        if raw_action == "ALLOW":
            action = "allow"
        elif raw_action == "LIMIT":
            action = "limit"
        else:
            action = "deny"

        rest = match.group("rest")
        comment = ""
        if "#" in rest:
            comment = redact(rest.split("#", 1)[1].strip())

        dedup_key = (port, proto, action)
        if dedup_key in seen_rules:
            continue
        seen_rules.add(dedup_key)
        rules.append(
            {
                "port": port,
                "proto": proto,
                "action": action,
                "comment": comment,
            }
        )

    return {
        "active": active,
        "defaultIncoming": default_incoming,
        "rules": rules,
    }


def _collect_fail2ban(run: Runner, cfg: Config) -> list[dict[str, Any]]:
    jails: list[dict[str, Any]] = []
    for jail in cfg.fail2ban_jails:
        proc = run(["sudo", "-n", "/usr/bin/fail2ban-client", "status", jail], 10)
        if proc.returncode != 0:
            continue
        cur_m = _F2B_CUR_RE.search(proc.stdout)
        tot_m = _F2B_TOT_RE.search(proc.stdout)
        if not cur_m and not tot_m:
            continue
        jails.append(
            {
                "name": jail,
                "banned": int(cur_m.group(1)) if cur_m else 0,
                "totalBanned": int(tot_m.group(1)) if tot_m else 0,
            }
        )
    return jails


def _collect_certs(cfg: Config, cert_probe: CertProbe) -> list[dict[str, Any]]:
    certs: list[dict[str, Any]] = []
    for entry in cfg.cert_hosts:
        host = entry
        port = 443
        if ":" in entry and not entry.startswith("["):
            parts = entry.rsplit(":", 1)
            if parts[1].isdigit():
                host = parts[0]
                port = int(parts[1])
        try:
            expires_at = cert_probe(host, port, 5.0)
        except Exception:
            continue
        if expires_at is not None and expires_at > 0:
            certs.append({"host": host, "expiresAt": int(expires_at)})
    return certs


def collect_network(
    run: Runner,
    cfg: Config,
    now: int,
    *,
    cert_probe: CertProbe | None = None,
) -> dict[str, Any]:
    """Collect WireGuard, UFW, Fail2ban, and TLS certificate metadata."""
    probe = cert_probe or default_cert_probe
    return {
        "wg": _collect_wg(run, cfg, now),
        "firewall": _collect_firewall(run),
        "fail2ban": _collect_fail2ban(run, cfg),
        "certs": _collect_certs(cfg, probe),
    }
