"""Safe subprocess execution helpers (argv-only, shell=False, sanitized env)."""

from __future__ import annotations

import inspect
import subprocess
from collections.abc import Callable
from typing import Mapping

SAFE_BASE_ENV: dict[str, str] = {
    "PATH": "/usr/bin:/bin",
    "LANG": "C.UTF-8",
}

Runner = Callable[[list[str], int], subprocess.CompletedProcess[str]]


def default_run(
    argv: list[str],
    timeout: int = 10,
    extra_env: Mapping[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    """Execute an argv list directly without a shell and with a minimal environment."""
    if not isinstance(argv, list) or not argv or not all(isinstance(a, str) and a for a in argv):
        raise ValueError("argv must be a non-empty list of non-empty strings")

    env = dict(SAFE_BASE_ENV)
    if extra_env:
        for key, value in extra_env.items():
            if isinstance(key, str) and isinstance(value, str):
                env[key] = value

    return subprocess.run(
        argv,
        shell=False,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
        check=False,
    )


def invoke_runner(
    run: Runner,
    argv: list[str],
    timeout: int,
    extra_env: Mapping[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    """Invoke an injected runner, passing extra_env when the runner accepts a 3rd argument."""
    if extra_env:
        try:
            sig = inspect.signature(run)
            positional = [
                p
                for p in sig.parameters.values()
                if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
            ]
            has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in sig.parameters.values())
            if len(positional) >= 3 or has_varargs:
                return run(argv, timeout, extra_env)  # type: ignore[call-arg]
        except (TypeError, ValueError):
            pass
    return run(argv, timeout)
