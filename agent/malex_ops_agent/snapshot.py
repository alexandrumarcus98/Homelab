"""Top-level AgentSnapshotV2 builder with per-collector isolation."""

from __future__ import annotations

import logging
from typing import Any

from .collectors.backups import collect_backups
from .collectors.jobs import collect_jobs
from .collectors.network import CertProbe, collect_network
from .collectors.seedbox import collect_seedbox_bundle
from .collectors.units import collect_units
from .collectors.updates import collect_updates
from .collectors.users import HomeResolver, collect_host_users
from .config import Config
from .http import BoothClient
from .runner import Runner

logger = logging.getLogger(__name__)


def build_snapshot(
    cfg: Config,
    run: Runner,
    now: int,
    *,
    booth: BoothClient | None = None,
    cert_probe: CertProbe | None = None,
    home_resolver: HomeResolver | None = None,
) -> dict[str, Any]:
    """Build an AgentSnapshotV2 dict; one failing collector omits only its section."""
    sections: dict[str, Any] = {}

    collectors: list[tuple[str, Any]] = [
        ("units", lambda: collect_units(run, cfg, now)),
        ("network", lambda: collect_network(run, cfg, now, cert_probe=cert_probe)),
        ("backups", lambda: collect_backups(run, cfg, now)),
        ("jobs", lambda: collect_jobs(run, cfg, now)),
        ("updates", lambda: collect_updates(run, cfg, now)),
        ("host_users", lambda: collect_host_users(run, cfg, now, home_resolver=home_resolver)),
    ]

    for name, fn in collectors:
        try:
            result = fn()
        except Exception as exc:
            logger.warning("Collector '%s' failed: %s", name, exc)
            continue
        if result is not None:
            sections[name] = result

    effective_booth = booth if booth is not None else BoothClient.from_config(cfg)
    if effective_booth is not None:
        try:
            bundle = collect_seedbox_bundle(effective_booth, cfg, now)
        except Exception as exc:
            logger.warning("Collector 'seedbox' failed: %s", exc)
        else:
            if bundle is not None:
                seedbox_data, booth_users_data = bundle
                sections["seedbox"] = seedbox_data
                sections["booth_users"] = booth_users_data

    return {
        "schema_version": 2,
        "node_id": cfg.node_id,
        "collected_at": int(now),
        "sections": sections,
    }
