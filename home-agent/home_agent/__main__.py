"""Entry point: `python3 -m home_agent --config ~/.config/home-agent/config.json [--once] [--print]`."""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from pathlib import Path

from .config import ConfigError, load_config
from .oui import load_oui
from .push import PushError, push
from .scan import scan
from .snapshot import build_snapshot, load_key, load_known, save_known

logger = logging.getLogger("home_agent")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="home_agent")
    ap.add_argument("--config", type=Path, default=Path("~/.config/home-agent/config.json").expanduser())
    ap.add_argument("--once", action="store_true", help="scan and push one time, then exit")
    ap.add_argument("--print", dest="dry", action="store_true", help="scan and print the payload without sending")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    try:
        cfg = load_config(args.config)
    except ConfigError as exc:
        logger.error("%s", exc)
        return 2

    key = load_key(cfg.key_file)
    oui = load_oui()
    failures = 0
    while True:
        started = time.monotonic()
        try:
            known = load_known(cfg.state_file)
            payload, known = build_snapshot(cfg, scan(cfg.subnet), known, key, oui, int(time.time()))
            if args.dry:
                print(json.dumps(payload, indent=2))
                return 0
            push(cfg, payload)
            save_known(cfg.state_file, known)
            failures = 0
            logger.info("pushed %d devices", len(payload["devices"]))
        except (PushError, ValueError, OSError) as exc:
            failures += 1
            logger.warning("cycle failed (%d): %s", failures, exc)
        if args.once:
            return 0 if failures == 0 else 1
        delay = max(5.0, cfg.interval_sec - (time.monotonic() - started)) * min(failures + 1, 5)
        time.sleep(delay)


if __name__ == "__main__":
    sys.exit(main())
