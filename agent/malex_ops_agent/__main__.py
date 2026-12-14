"""CLI entrypoint for `python3 -m malex_ops_agent`."""

from __future__ import annotations

import argparse
import logging
import signal
import sys
import threading
from pathlib import Path

from .config import ConfigError, load_config
from .main import RealClock, run_forever
from .runner import default_run


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="malex-ops-agent",
        description="Outbound-only VPS telemetry collector and allowlisted command runner.",
    )
    parser.add_argument(
        "--config",
        type=Path,
        required=True,
        help="Path to agent.toml configuration file.",
    )
    parser.add_argument(
        "--env",
        type=Path,
        default=None,
        help="Optional path to mode-0600 agent.env file (defaults to env_file in config or sibling agent.env).",
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        choices=("DEBUG", "INFO", "WARNING", "ERROR"),
        help="Logging verbosity (default: INFO).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(
        level=getattr(logging, args.log_level),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    try:
        cfg = load_config(args.config, args.env)
    except ConfigError as exc:
        logging.error("Configuration error: %s", exc)
        return 2

    stop = threading.Event()

    def _handle_signal(signum: int, _frame: object) -> None:
        logging.info("Received signal %d; shutting down gracefully", signum)
        stop.set()

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    run_forever(cfg, default_run, RealClock(), stop)
    return 0


if __name__ == "__main__":
    sys.exit(main())
