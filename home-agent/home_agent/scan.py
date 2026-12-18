"""Find devices on the local network with `ip neigh` and a bounded ping sweep (no root needed)."""

from __future__ import annotations

import ipaddress
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

_NEIGH_RE = re.compile(
    r"\A(?P<ip>\d+\.\d+\.\d+\.\d+)\s+dev\s+\S+(?:\s+lladdr\s+(?P<mac>(?:[0-9a-f]{2}:){5}[0-9a-f]{2}))?\s+(?P<state>[A-Z]+)\s*\Z",
    re.IGNORECASE,
)
_MAX_HOSTS = 1024


@dataclass(frozen=True)
class Neighbor:
    ip: str
    mac: str
    state: str


def parse_neigh(output: str) -> list[Neighbor]:
    """Parse `ip -4 neigh show`; entries without a link-layer address (unanswered) are dropped."""
    found: list[Neighbor] = []
    for line in output.splitlines():
        m = _NEIGH_RE.match(line.strip())
        if m and m.group("mac"):
            found.append(Neighbor(m.group("ip"), m.group("mac").lower(), m.group("state").upper()))
    return found


def is_randomized_mac(mac: str) -> bool:
    """Locally administered bit set: phones use these for privacy, so the vendor and the address are not stable."""
    return bool(int(mac.split(":")[0], 16) & 0x02)


def private_subnet_from_addr(output: str) -> str | None:
    """First private IPv4 network from `ip -4 -o addr show scope global`."""
    for m in re.finditer(r"inet\s+(\d+\.\d+\.\d+\.\d+/\d+)", output):
        iface = ipaddress.ip_interface(m.group(1))
        if iface.ip.is_private and not iface.ip.is_link_local:
            return str(iface.network)
    return None


def default_gateway(output: str) -> str | None:
    m = re.search(r"default via (\d+\.\d+\.\d+\.\d+)", output)
    return m.group(1) if m else None


def _run(argv: list[str], timeout: float = 10.0) -> str:
    try:
        return subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False, shell=False).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def _ping(ip: str) -> bool:
    try:
        return subprocess.run(["ping", "-c", "1", "-W", "1", "-n", "-q", ip], capture_output=True, timeout=4, check=False, shell=False).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def sweep(subnet: str) -> set[str]:
    """Ping every host once (only private ranges, at most 1024 hosts) and return the IPs that answered."""
    net = ipaddress.ip_network(subnet, strict=False)
    if not net.is_private or net.version != 4 or net.num_addresses > _MAX_HOSTS + 2:
        raise ValueError(f"refusing to sweep {subnet}: need a private IPv4 network of at most {_MAX_HOSTS} hosts")
    hosts = [str(h) for h in net.hosts()]
    with ThreadPoolExecutor(max_workers=64) as pool:
        results = list(pool.map(_ping, hosts))
    return {ip for ip, ok in zip(hosts, results, strict=True) if ok}


@dataclass(frozen=True)
class Seen:
    mac: str
    ip: str
    online: bool
    is_gateway: bool


def scan(subnet: str | None = None) -> list[Seen]:
    addr = _run(["ip", "-4", "-o", "addr", "show", "scope", "global"])
    net = subnet or private_subnet_from_addr(addr)
    if not net:
        return []
    answered = sweep(net)
    gateway = default_gateway(_run(["ip", "-4", "route", "show", "default"]))
    seen: list[Seen] = []
    for n in parse_neigh(_run(["ip", "-4", "neigh", "show"])):
        if ipaddress.ip_address(n.ip) not in ipaddress.ip_network(net, strict=False):
            continue
        seen.append(Seen(n.mac, n.ip, n.ip in answered or n.state == "REACHABLE", n.ip == gateway))
    return seen
