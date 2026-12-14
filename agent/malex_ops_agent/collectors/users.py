"""Host users collector: sudo membership and shortened SSH key fingerprints."""

from __future__ import annotations

import pwd
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..config import Config
from ..runner import Runner

HomeResolver = Callable[[str], Path | None]
_SUDO_GROUPS = frozenset({"sudo", "wheel", "admin"})


def default_home_resolver(username: str) -> Path | None:
    try:
        return Path(pwd.getpwnam(username).pw_dir)
    except KeyError:
        return None


def shorten_fingerprint(raw: str) -> str:
    """Shorten an SSH key fingerprint to `ALGO:abcd...wxyz` (Privacy P4)."""
    cleaned = raw.strip()
    if ":" in cleaned:
        algo, digest = cleaned.split(":", 1)
    else:
        algo, digest = "SHA256", cleaned
    if len(digest) <= 8:
        return f"{algo}:{digest}"
    return f"{algo}:{digest[:4]}...{digest[-4:]}"


def _collect_ssh_fingerprints(run: Runner, home_dir: Path | None) -> list[str]:
    if home_dir is None:
        return []
    auth_keys = home_dir / ".ssh" / "authorized_keys"
    if not auth_keys.is_file():
        return []

    proc = run(["ssh-keygen", "-lf", str(auth_keys)], 10)
    if proc.returncode != 0:
        return []

    fingerprints: list[str] = []
    for line in proc.stdout.splitlines():
        parts = line.strip().split()
        if len(parts) < 2:
            continue
        fingerprints.append(shorten_fingerprint(parts[1]))
    return fingerprints


def collect_host_users(
    run: Runner,
    cfg: Config,
    now: int,
    *,
    home_resolver: HomeResolver | None = None,
) -> list[dict[str, Any]]:
    """Collect configured host users with sudo status and shortened SSH fingerprints."""
    del now
    resolver = home_resolver or default_home_resolver
    users: list[dict[str, Any]] = []

    for username in cfg.host_users:
        id_proc = run(["id", "-nG", username], 10)
        groups = set(id_proc.stdout.split()) if id_proc.returncode == 0 else set()
        is_sudo = username == "root" or bool(groups & _SUDO_GROUPS)
        fingerprints = _collect_ssh_fingerprints(run, resolver(username))
        users.append(
            {
                "name": username,
                "sudo": is_sudo,
                "keyFingerprints": fingerprints,
            }
        )
    return users
