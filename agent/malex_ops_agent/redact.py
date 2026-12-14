"""Text redaction for logs, job outputs, and command outputs (Privacy P5)."""

from __future__ import annotations

import ipaddress
import re

_AUTH_RE = re.compile(r"(?i)\b(Bearer|Basic)\s+\S+")
_SECRET_KV_RE = re.compile(
    r"(?i)\b(token|key|apikey|api_key|password|secret|sig)=([^&\s\"';}]+)"
)
_COOKIE_LINE_RE = re.compile(r"(?im)^(\s*(?:Set-)?Cookie:\s*).*$")
_EMAIL_RE = re.compile(r"(?i)\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b")
_IPV4_RE = re.compile(r"(?<![0-9.])(\d{1,3}(?:\.\d{1,3}){3})(?![0-9.])")
_IPV6_RE = re.compile(r"(?<![0-9a-fA-F:])([0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,7})(?![0-9a-fA-F:])")

_ALLOWED_IPV4_NETS = (
    ipaddress.IPv4Network("127.0.0.0/8"),
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("192.0.2.0/24"),
    ipaddress.IPv4Network("198.51.100.0/24"),
    ipaddress.IPv4Network("203.0.113.0/24"),
)

_DOC_IPV6_NET = ipaddress.IPv6Network("2001:db8::/32")


def _replace_ipv4(match: re.Match[str]) -> str:
    raw = match.group(1)
    try:
        addr = ipaddress.IPv4Address(raw)
    except ValueError:
        return raw
    for net in _ALLOWED_IPV4_NETS:
        if addr in net:
            return raw
    return "[ip]"


def _replace_ipv6(match: re.Match[str]) -> str:
    raw = match.group(1)
    if "::" not in raw and raw.count(":") != 7:
        return raw
    try:
        addr = ipaddress.IPv6Address(raw)
    except ValueError:
        return raw
    if addr in _DOC_IPV6_NET:
        return raw
    if addr.is_loopback or addr.is_link_local or addr.is_private or addr.is_unspecified:
        return raw
    if addr.is_global:
        return "[ip6]"
    return raw


def redact(text: str) -> str:
    """Redact credentials, tokens, cookies, emails, and public IPv4/IPv6 addresses."""
    if not text:
        return ""
    out = _AUTH_RE.sub(lambda m: f"{m.group(1)} [redacted]", text)
    out = _SECRET_KV_RE.sub(r"\1=[redacted]", out)
    out = _COOKIE_LINE_RE.sub(r"\1[redacted]", out)
    out = _EMAIL_RE.sub("[email]", out)
    out = _IPV4_RE.sub(_replace_ipv4, out)
    out = _IPV6_RE.sub(_replace_ipv6, out)
    return out
