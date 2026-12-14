"""Pending package and optional container image updates collector."""

from __future__ import annotations

import json
import re
from typing import Any

from ..config import Config
from ..runner import Runner

_APT_LINE_RE = re.compile(
    r"^([^/\s]+)/(\S+)\s+(\S+)\s+\S+\s+\[upgradable from:\s+([^\]]+)\]"
)


def _collect_apt_updates(run: Runner, cfg: Config) -> list[dict[str, Any]]:
    proc = run(
        ["apt", "list", "--upgradable", "-o", "Apt::Cmd::Disable-Script-Warning=1"],
        10,
    )
    if proc.returncode != 0:
        return []

    updates: list[dict[str, Any]] = []
    for line in proc.stdout.splitlines():
        match = _APT_LINE_RE.match(line.strip())
        if not match:
            continue
        name, origin, to_ver, from_ver = match.groups()
        kind = "security" if "-security" in origin.lower() else "package"
        updates.append(
            {
                "name": name,
                "nodeId": cfg.node_id,
                "from": from_ver.strip(),
                "to": to_ver.strip(),
                "kind": kind,
            }
        )
    return updates


def _collect_image_updates(run: Runner, cfg: Config) -> list[dict[str, Any]]:
    """Optional Docker image digest comparison (only when check_images = true)."""
    ps_proc = run(["docker", "ps", "--format", "{{.Image}}"], 10)
    if ps_proc.returncode != 0:
        return []

    seen: set[str] = set()
    images: list[str] = []
    for line in ps_proc.stdout.splitlines():
        img = line.strip()
        if img and img not in seen:
            seen.add(img)
            images.append(img)

    updates: list[dict[str, Any]] = []
    for image in images:
        insp_proc = run(["docker", "image", "inspect", "--format", "{{json .RepoDigests}}", image], 10)
        if insp_proc.returncode != 0 or not insp_proc.stdout.strip():
            continue
        try:
            digests = json.loads(insp_proc.stdout)
        except json.JSONDecodeError:
            continue
        if not isinstance(digests, list) or not digests:
            continue
        local_digest = str(digests[0]).split("@", 1)[-1]

        manifest_proc = run(["docker", "manifest", "inspect", image], 10)
        if manifest_proc.returncode != 0 or not manifest_proc.stdout.strip():
            continue
        try:
            manifest = json.loads(manifest_proc.stdout)
        except json.JSONDecodeError:
            continue
        remote_digest = ""
        if isinstance(manifest, dict):
            cfg_obj = manifest.get("config")
            if isinstance(cfg_obj, dict) and isinstance(cfg_obj.get("digest"), str):
                remote_digest = cfg_obj["digest"]
        if remote_digest and remote_digest != local_digest:
            updates.append(
                {
                    "name": image,
                    "nodeId": cfg.node_id,
                    "from": local_digest[:19],
                    "to": remote_digest[:19],
                    "kind": "container",
                }
            )
    return updates


def collect_updates(run: Runner, cfg: Config, now: int) -> list[dict[str, Any]]:
    """Collect upgradable apt packages and (if opted in) Docker image updates."""
    del now
    updates = _collect_apt_updates(run, cfg)
    if cfg.check_images:
        updates.extend(_collect_image_updates(run, cfg))
    return updates
