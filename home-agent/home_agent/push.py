"""HTTPS push to the Worker, authenticated like the VPS ops agent (Access service token + dedicated bearer)."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any

from .config import Config

USER_AGENT = "home-agent/1"


class PushError(Exception):
    pass


def push(cfg: Config, payload: dict[str, Any], opener: urllib.request.OpenerDirector | None = None) -> None:
    req = urllib.request.Request(
        f"{cfg.worker_url}/api/ingest/devices",
        data=json.dumps(payload).encode(),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
            "CF-Access-Client-Id": cfg.access_client_id,
            "CF-Access-Client-Secret": cfg.access_client_secret,
            "Authorization": f"Bearer {cfg.bearer}",
        },
    )
    try:
        with (opener or urllib.request.build_opener()).open(req, timeout=15) as resp:
            if resp.status not in (200, 202, 204):
                raise PushError(f"unexpected status {resp.status}")
    except urllib.error.HTTPError as exc:
        raise PushError(f"HTTP {exc.code}") from exc
    except (urllib.error.URLError, OSError) as exc:
        raise PushError(f"network error: {type(exc).__name__}") from exc
