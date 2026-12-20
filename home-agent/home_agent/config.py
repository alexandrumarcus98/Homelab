"""Configuration: a JSON file for names and settings, environment variables for secrets."""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

_MAC_RE = re.compile(r"\A(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\Z")
KINDS = frozenset({"phone", "tv", "computer", "appliance", "network", "iot", "unknown"})


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Named:
    name: str
    kind: str


@dataclass(frozen=True)
class Config:
    worker_url: str
    access_client_id: str = field(repr=False)
    access_client_secret: str = field(repr=False)
    bearer: str = field(repr=False)
    interval_sec: int = 60
    subnet: str | None = None
    offline_after_sec: int = 300
    forget_after_sec: int = 30 * 86400
    key_file: Path = Path("~/.config/home-agent/id.key").expanduser()
    state_file: Path = Path("~/.local/state/home-agent/known.json").expanduser()
    names: dict[str, Named] = field(default_factory=dict)


def normalize_mac(mac: str) -> str:
    return mac.strip().lower().replace("-", ":")


def load_config(path: Path, env: dict[str, str] | None = None) -> Config:
    env = dict(os.environ) if env is None else env
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ConfigError(f"cannot read config {path}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ConfigError("config must be a JSON object")

    url = str(raw.get("worker_url") or "").rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ConfigError("worker_url must be an https:// URL")

    secrets = {}
    for key in ("CF_ACCESS_CLIENT_ID", "CF_ACCESS_CLIENT_SECRET", "HOME_BEARER_TOKEN"):
        value = env.get(key, "").strip()
        if not value:
            raise ConfigError(f"missing environment variable {key}")
        secrets[key] = value

    names: dict[str, Named] = {}
    for entry in raw.get("devices") or []:
        mac = normalize_mac(str((entry or {}).get("mac") or ""))
        if not _MAC_RE.fullmatch(mac):
            raise ConfigError(f"invalid MAC address in devices: {mac!r}")
        kind = str(entry.get("kind") or "unknown")
        names[mac] = Named(name=str(entry.get("name") or "")[:60] or "Unnamed device", kind=kind if kind in KINDS else "unknown")

    kwargs: dict[str, object] = {}
    if raw.get("interval_sec") is not None:
        kwargs["interval_sec"] = max(30, int(raw["interval_sec"]))
    if raw.get("offline_after_sec") is not None:
        kwargs["offline_after_sec"] = max(60, int(raw["offline_after_sec"]))
    if raw.get("subnet"):
        kwargs["subnet"] = str(raw["subnet"])
    if raw.get("key_file"):
        kwargs["key_file"] = Path(str(raw["key_file"])).expanduser()
    if raw.get("state_file"):
        kwargs["state_file"] = Path(str(raw["state_file"])).expanduser()
    return Config(
        worker_url=url,
        access_client_id=secrets["CF_ACCESS_CLIENT_ID"],
        access_client_secret=secrets["CF_ACCESS_CLIENT_SECRET"],
        bearer=secrets["HOME_BEARER_TOKEN"],
        names=names,
        **kwargs,  # type: ignore[arg-type]
    )
