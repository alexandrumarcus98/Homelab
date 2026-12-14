"""Docker container and allowlisted systemd unit collector."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from ..config import Config
from ..runner import Runner

_SIZE_RE = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]+)?")
_PORT_BIND_RE = re.compile(r"\b((?:127\.0\.0\.1|10(?:\.\d{1,3}){3}):\d+)(?:->|/|\b)")

_SIZE_UNITS: dict[str, int] = {
    "B": 1,
    "KIB": 1024,
    "MIB": 1024**2,
    "GIB": 1024**3,
    "TIB": 1024**4,
    "KB": 1000,
    "MB": 1000**2,
    "GB": 1000**3,
    "TB": 1000**4,
}


def _parse_pct(raw: str | None) -> float | None:
    if not raw:
        return None
    cleaned = raw.strip().rstrip("%")
    try:
        val = float(cleaned)
    except ValueError:
        return None
    return round(val, 2) if val >= 0 else None


def _parse_mem_bytes(raw: str | None) -> int | None:
    if not raw:
        return None
    used = raw.split("/", 1)[0].strip()
    m = _SIZE_RE.match(used)
    if not m:
        return None
    num = float(m.group(1))
    unit = (m.group(2) or "B").upper()
    mult = _SIZE_UNITS.get(unit)
    if mult is None:
        return None
    return int(round(num * mult))


def _parse_iso_ts(raw: str | None) -> int | None:
    if not raw or raw.startswith("0001-01-01"):
        return None
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    # Truncate nanoseconds to microseconds for Python < 3.11 / strict parsers
    cleaned = re.sub(r"(\.\d{6})\d+", r"\1", cleaned)
    try:
        dt = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp())


def _decode_concatenated_json(raw: str) -> list[Any]:
    decoder = json.JSONDecoder()
    items: list[Any] = []
    idx = 0
    length = len(raw)
    while idx < length:
        while idx < length and raw[idx].isspace():
            idx += 1
        if idx >= length:
            break
        obj, next_idx = decoder.raw_decode(raw, idx)
        items.append(obj)
        idx = next_idx
    return items


def _is_local_ip(host_ip: str) -> bool:
    return host_ip == "127.0.0.1" or host_ip.startswith("10.")


def _extract_bindings_from_inspect(port_bindings: Any) -> list[str]:
    if not isinstance(port_bindings, dict):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for entries in port_bindings.values():
        if not isinstance(entries, list):
            continue
        for binding in entries:
            if not isinstance(binding, dict):
                continue
            host_ip = str(binding.get("HostIp") or "").strip()
            host_port = str(binding.get("HostPort") or "").strip()
            if host_ip and host_port and _is_local_ip(host_ip):
                val = f"{host_ip}:{host_port}"
                if val not in seen:
                    seen.add(val)
                    out.append(val)
    return out


def _extract_bindings_from_ports_str(ports: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for m in _PORT_BIND_RE.finditer(ports or ""):
        val = m.group(1)
        if val not in seen:
            seen.add(val)
            out.append(val)
    return out


def _map_docker_state(raw: str | None) -> str:
    s = (raw or "").strip().lower()
    if s in ("running", "exited", "restarting", "paused"):
        return s
    if s == "dead":
        return "exited"
    return "unknown"


def _map_docker_health(state: str, health_obj: Any, aux: bool) -> str:
    if isinstance(health_obj, dict):
        h_status = str(health_obj.get("Status") or "").strip().lower()
        if h_status == "healthy":
            return "ok"
        if h_status == "unhealthy":
            return "fail"
        if h_status == "starting":
            return "warn"
    if state == "running":
        return "ok"
    if state == "restarting":
        return "warn"
    if aux:
        return "unknown"
    if state == "exited":
        return "fail"
    return "unknown"


def _collect_docker_units(run: Runner, cfg: Config, now: int) -> list[dict[str, Any]]:
    ps_proc = run(["docker", "ps", "-a", "--format", "{{json .}}"], 10)
    if ps_proc.returncode != 0:
        return []

    containers: list[dict[str, Any]] = []
    for line in ps_proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict):
            containers.append(obj)

    if not containers:
        return []

    stats_by_name: dict[str, dict[str, Any]] = {}
    stats_proc = run(["docker", "stats", "--no-stream", "--format", "{{json .}}"], 10)
    if stats_proc.returncode == 0:
        for line in stats_proc.stdout.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, dict):
                name = str(obj.get("Name") or obj.get("Container") or "").lstrip("/").strip()
                if name:
                    stats_by_name[name] = obj

    units: list[dict[str, Any]] = []
    for item in containers:
        name = str(item.get("Names") or "").lstrip("/").strip()
        if not name:
            continue

        state = _map_docker_state(item.get("State"))
        aux = name in cfg.containers_aux
        scope = cfg.scopes.get(f"container.{name}") or cfg.scopes.get(name) or "vps"
        actions = ["container.restart"] if name in cfg.containers_allowed else []

        stat_obj = stats_by_name.get(name, {})
        cpu_pct = _parse_pct(stat_obj.get("CPUPerc"))
        mem_bytes = _parse_mem_bytes(stat_obj.get("MemUsage"))

        uptime_sec: int | None = None
        restarts: int | None = None
        health_obj: Any = None
        bindings: list[str] = []

        insp_proc = run(
            [
                "docker",
                "inspect",
                "--format",
                "{{json .State}}{{json .HostConfig.PortBindings}}",
                name,
            ],
            10,
        )
        if insp_proc.returncode == 0 and insp_proc.stdout.strip():
            try:
                decoded = _decode_concatenated_json(insp_proc.stdout)
            except json.JSONDecodeError:
                decoded = []
            if decoded and isinstance(decoded[0], dict):
                state_obj = decoded[0]
                if "Status" in state_obj:
                    state = _map_docker_state(str(state_obj.get("Status")))
                health_obj = state_obj.get("Health")
                started_ts = _parse_iso_ts(state_obj.get("StartedAt"))
                if state == "running" and started_ts is not None:
                    uptime_sec = max(0, now - started_ts)
                if isinstance(state_obj.get("RestartCount"), int):
                    restarts = max(0, state_obj["RestartCount"])
            if len(decoded) >= 2:
                bindings = _extract_bindings_from_inspect(decoded[1])

        if not bindings:
            bindings = _extract_bindings_from_ports_str(str(item.get("Ports") or ""))

        health = _map_docker_health(state, health_obj, aux)
        image = str(item.get("Image") or "").strip() or None

        units.append(
            {
                "id": f"docker:{name}",
                "name": name,
                "nodeId": cfg.node_id,
                "scope": scope,
                "runtime": "docker",
                "state": state,
                "health": health,
                "cpuPct": cpu_pct,
                "memBytes": mem_bytes,
                "uptimeSec": uptime_sec,
                "restarts": restarts,
                "image": image,
                "bindings": bindings,
                "aux": aux,
                "actions": actions,
            }
        )

    return units


def _collect_systemd_units(run: Runner, cfg: Config) -> list[dict[str, Any]]:
    if not cfg.systemd_units:
        return []

    proc = run(
        [
            "systemctl",
            "list-units",
            "--type=service",
            "--state=running",
            "--output=json",
        ],
        10,
    )
    if proc.returncode != 0:
        return []

    try:
        raw_list = json.loads(proc.stdout or "[]")
    except json.JSONDecodeError:
        return []
    if not isinstance(raw_list, list):
        return []

    by_unit: dict[str, dict[str, Any]] = {}
    for entry in raw_list:
        if isinstance(entry, dict) and isinstance(entry.get("unit"), str):
            by_unit[entry["unit"]] = entry

    out: list[dict[str, Any]] = []
    for configured in cfg.systemd_units:
        unit_full = configured if configured.endswith(".service") else f"{configured}.service"
        short_name = unit_full[:-8] if unit_full.endswith(".service") else unit_full
        entry = by_unit.get(unit_full) or by_unit.get(configured)
        if entry is not None:
            active = str(entry.get("active") or "").lower()
            sub = str(entry.get("sub") or "").lower()
            if active == "active" and sub == "running":
                state = "running"
                health = "ok"
            elif active == "activating":
                state = "restarting"
                health = "warn"
            else:
                state = "exited"
                health = "fail"
        else:
            state = "exited"
            health = "fail"

        scope = (
            cfg.scopes.get(f"systemd.{short_name}")
            or cfg.scopes.get(f"unit.{unit_full}")
            or cfg.scopes.get(unit_full)
            or cfg.scopes.get(short_name)
            or "vps"
        )
        out.append(
            {
                "id": f"systemd:{short_name}",
                "name": short_name,
                "nodeId": cfg.node_id,
                "scope": scope,
                "runtime": "systemd",
                "state": state,
                "health": health,
                "cpuPct": None,
                "memBytes": None,
                "uptimeSec": None,
                "restarts": None,
                "image": None,
                "bindings": [],
                "aux": False,
                "actions": [],
            }
        )
    return out


def collect_units(run: Runner, cfg: Config, now: int) -> list[dict[str, Any]]:
    """Collect Docker containers and allowlisted systemd services."""
    units = _collect_docker_units(run, cfg, now)
    units.extend(_collect_systemd_units(run, cfg))
    return units
