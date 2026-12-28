"""Configuration and secret loading for malex-ops-agent."""

from __future__ import annotations

import hmac
import stat
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse


class ConfigError(Exception):
    """Raised when configuration or secret files are invalid or insecure."""


class Secret:
    """Wrapper for secret strings that prevents accidental exposure via repr/str."""

    __slots__ = ("_value",)

    def __init__(self, value: str) -> None:
        if not isinstance(value, str):
            raise TypeError("Secret value must be a str")
        object.__setattr__(self, "_value", value)

    @property
    def value(self) -> str:
        return self._value

    def get_secret_value(self) -> str:
        return self._value

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("Secret is immutable")

    def __repr__(self) -> str:
        return "Secret('***')"

    def __str__(self) -> str:
        return "***"

    def __bool__(self) -> bool:
        return bool(self._value)

    def __eq__(self, other: object) -> bool:
        if isinstance(other, Secret):
            return hmac.compare_digest(self._value, other._value)
        return NotImplemented

    def __hash__(self) -> int:
        return hash(self._value)


@dataclass(frozen=True)
class JobSpec:
    id: str
    path: str
    name: str
    node: str = "vps"
    schedule_hint: str = ""
    log: str | None = None
    kind: str = "cron"
    systemd_unit: str | None = None


@dataclass(frozen=True)
class DatabaseSpec:
    name: str
    path: str
    node_id: str = "vps"
    engine: str = "sqlite"


@dataclass(frozen=True)
class BackupCopySpec:
    """A second copy of the backups; `marker` holds the ISO time of the last good copy."""

    name: str
    marker: Path
    max_age_hours: int = 28


@dataclass(frozen=True)
class LogSourceSpec:
    kind: str  # "journald-user" | "journald-system"
    units: tuple[str, ...]


@dataclass(frozen=True)
class Config:
    worker_url: str
    node_id: str
    access_client_id: Secret
    access_client_secret: Secret
    bearer: Secret
    booth_url: str
    ops_token: Secret
    containers_allowed: frozenset[str]
    jobs: dict[str, JobSpec]
    scopes: dict[str, str]
    drop_categories: frozenset[str]
    containers_aux: frozenset[str] = frozenset()
    systemd_units: tuple[str, ...] = ()
    wg_iface: str = "wg0"
    wg_peers: dict[str, str] = None  # type: ignore[assignment]
    fail2ban_jails: tuple[str, ...] = ("sshd",)
    cert_hosts: tuple[str, ...] = ()
    restic_env_file: Path | None = None
    databases: tuple[DatabaseSpec, ...] = ()
    backup_copies: tuple[BackupCopySpec, ...] = ()
    host_users: tuple[str, ...] = ()
    log_sources: tuple[LogSourceSpec, ...] = ()
    docker_log_containers: tuple[str, ...] = ()
    state_dir: Path = Path.home() / ".local" / "state" / "malex-ops-agent"
    check_images: bool = False
    snapshot_interval_sec: int = 60
    logs_interval_sec: int = 10
    command_wait_sec: int = 25

    def __post_init__(self) -> None:
        if self.wg_peers is None:
            object.__setattr__(self, "wg_peers", {})


_REQUIRED_ENV_KEYS = (
    "CF_ACCESS_CLIENT_ID",
    "CF_ACCESS_CLIENT_SECRET",
    "AGENT_BEARER_TOKEN",
)

_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def parse_env_file(env_path: Path, *, check_mode: bool = True) -> dict[str, str]:
    """Read a KEY=VALUE env file after verifying restrictive file permissions."""
    if not env_path.exists():
        raise ConfigError(f"Env file not found: {env_path}")
    if not env_path.is_file():
        raise ConfigError(f"Env path is not a regular file: {env_path}")

    if check_mode:
        mode = stat.S_IMODE(env_path.stat().st_mode)
        if mode & 0o177 != 0:
            raise ConfigError(
                f"Env file {env_path} permissions ({oct(mode)}) are wider than 0o600; run chmod 600"
            )

    parsed: dict[str, str] = {}
    for lineno, raw_line in enumerate(env_path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            raise ConfigError(f"Malformed line {lineno} in env file {env_path}")
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            raise ConfigError(f"Empty key on line {lineno} in env file {env_path}")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        parsed[key] = value
    return parsed


def _validate_worker_url(raw: Any) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ConfigError("Missing required worker_url")
    url = raw.strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ConfigError("worker_url must be a valid https:// URL")
    return url


def _validate_booth_url(raw: Any) -> str:
    if raw is None:
        return ""
    if not isinstance(raw, str):
        raise ConfigError("booth_url must be a string")
    url = raw.strip().rstrip("/")
    if not url:
        return ""
    parsed = urlparse(url)
    if parsed.scheme != "http" or (parsed.hostname or "") not in _LOOPBACK_HOSTS:
        raise ConfigError("booth_url must target loopback over http:// (127.0.0.1, localhost, or ::1)")
    return url


def _as_str_list(raw: Any, field_name: str) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list) or not all(isinstance(x, str) for x in raw):
        raise ConfigError(f"{field_name} must be a list of strings")
    return [x.strip() for x in raw if x.strip()]


def _as_str_dict(raw: Any, field_name: str) -> dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise ConfigError(f"{field_name} must be a table")
    out: dict[str, str] = {}
    for k, v in raw.items():
        if isinstance(v, dict):
            # Support nested TOML tables like [scopes.container] -> "container.<k>"
            for sub_k, sub_v in v.items():
                if not isinstance(sub_v, str):
                    raise ConfigError(f"{field_name}.{k}.{sub_k} must be a string")
                out[f"{k}.{sub_k}"] = sub_v.strip()
        elif isinstance(v, str):
            out[str(k)] = v.strip()
        else:
            raise ConfigError(f"{field_name}.{k} must be a string")
    return out


def _parse_jobs(raw: Any, default_node: str) -> dict[str, JobSpec]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise ConfigError("[jobs] must be a table")
    jobs: dict[str, JobSpec] = {}
    for job_id, entry in raw.items():
        if not isinstance(entry, dict):
            raise ConfigError(f"[jobs.{job_id}] must be a table")
        path = str(entry.get("path", "")).strip()
        if not path:
            raise ConfigError(f"[jobs.{job_id}] missing required 'path'")
        name = str(entry.get("name", job_id)).strip() or job_id
        node = str(entry.get("node", default_node)).strip() or default_node
        schedule_hint = str(entry.get("schedule_hint", "")).strip()
        raw_log = entry.get("log")
        log_path = str(raw_log).strip() if isinstance(raw_log, str) and raw_log.strip() else None
        kind = str(entry.get("kind", "cron")).strip() or "cron"
        if kind not in ("cron", "systemd-timer", "healthcheck"):
            kind = "cron"
        raw_unit = entry.get("systemd_unit")
        systemd_unit = str(raw_unit).strip() if isinstance(raw_unit, str) and raw_unit.strip() else None
        jobs[job_id] = JobSpec(
            id=job_id,
            path=path,
            name=name,
            node=node,
            schedule_hint=schedule_hint,
            log=log_path,
            kind=kind,
            systemd_unit=systemd_unit,
        )
    return jobs


def _parse_databases(raw: Any, default_node: str) -> tuple[DatabaseSpec, ...]:
    if raw is None:
        return ()
    specs: list[DatabaseSpec] = []
    if isinstance(raw, dict):
        for name, value in raw.items():
            if isinstance(value, str):
                specs.append(DatabaseSpec(name=name, path=value.strip(), node_id=default_node))
            elif isinstance(value, dict):
                path = str(value.get("path", "")).strip()
                if not path:
                    raise ConfigError(f"[databases.{name}] missing 'path'")
                engine = str(value.get("engine", "sqlite")).strip() or "sqlite"
                node_id = str(value.get("node", default_node)).strip() or default_node
                specs.append(DatabaseSpec(name=name, path=path, node_id=node_id, engine=engine))
            else:
                raise ConfigError(f"[databases.{name}] must be a path string or table")
    elif isinstance(raw, list):
        for idx, item in enumerate(raw):
            if not isinstance(item, dict):
                raise ConfigError(f"databases[{idx}] must be a table")
            name = str(item.get("name", "")).strip()
            path = str(item.get("path", "")).strip()
            if not name or not path:
                raise ConfigError(f"databases[{idx}] requires 'name' and 'path'")
            engine = str(item.get("engine", "sqlite")).strip() or "sqlite"
            node_id = str(item.get("node", default_node)).strip() or default_node
            specs.append(DatabaseSpec(name=name, path=path, node_id=node_id, engine=engine))
    else:
        raise ConfigError("[databases] must be a table or list of tables")
    return tuple(specs)


def _parse_log_sources(raw: Any) -> tuple[LogSourceSpec, ...]:
    if raw is None:
        return ()
    if not isinstance(raw, list):
        raise ConfigError("[logs].sources must be a list")
    out: list[LogSourceSpec] = []
    for idx, entry in enumerate(raw):
        if isinstance(entry, dict):
            kind = str(entry.get("kind", "journald-user")).strip()
            units = tuple(_as_str_list(entry.get("units", []), f"logs.sources[{idx}].units"))
            if kind not in ("journald-user", "journald-system"):
                raise ConfigError(f"Unsupported log source kind: {kind}")
            out.append(LogSourceSpec(kind=kind, units=units))
        else:
            raise ConfigError(f"logs.sources[{idx}] must be a table")
    return tuple(out)


def _expand_path(raw: Any) -> Path | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    return Path(raw.strip()).expanduser()


def parse_backup_copies(raw: Any) -> tuple[BackupCopySpec, ...]:
    if raw is None:
        return ()
    if not isinstance(raw, dict):
        raise ConfigError("[backup_copies] must be a table")
    specs: list[BackupCopySpec] = []
    for key, value in raw.items():
        marker = _expand_path(value.get("marker")) if isinstance(value, dict) else None
        if marker is None:
            raise ConfigError(f"[backup_copies.{key}] missing 'marker'")
        max_age = value.get("max_age_hours", 28)
        if not isinstance(max_age, int) or isinstance(max_age, bool) or max_age <= 0:
            raise ConfigError(f"[backup_copies.{key}] 'max_age_hours' must be a positive whole number")
        name = str(value.get("name", key)).strip() or key
        specs.append(BackupCopySpec(name=name, marker=marker, max_age_hours=max_age))
    return tuple(specs)


def load_config(toml_path: Path, env_path: Path | None = None) -> Config:
    """Load and validate Config from a TOML config file and a mode-0600 env file."""
    toml_path = Path(toml_path)
    if not toml_path.exists() or not toml_path.is_file():
        raise ConfigError(f"Config file not found: {toml_path}")

    try:
        raw = tomllib.loads(toml_path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"Invalid TOML in {toml_path}: {exc}") from exc

    agent_sec = raw.get("agent", {})
    if not isinstance(agent_sec, dict):
        raise ConfigError("[agent] section must be a table")

    worker_url = _validate_worker_url(agent_sec.get("worker_url", raw.get("worker_url")))
    raw_node = agent_sec.get("node_id", raw.get("node_id"))
    if not isinstance(raw_node, str) or not raw_node.strip():
        raise ConfigError("Missing required node_id")
    node_id = raw_node.strip()

    booth_url = _validate_booth_url(agent_sec.get("booth_url", raw.get("booth_url", "")))

    resolved_env_path = env_path
    if resolved_env_path is None:
        raw_env_file = agent_sec.get("env_file", raw.get("env_file"))
        if isinstance(raw_env_file, str) and raw_env_file.strip():
            resolved_env_path = Path(raw_env_file.strip()).expanduser()
        else:
            resolved_env_path = toml_path.parent / "agent.env"
    else:
        resolved_env_path = Path(resolved_env_path)

    env_vars = parse_env_file(resolved_env_path, check_mode=True)
    for required_key in _REQUIRED_ENV_KEYS:
        if required_key not in env_vars:
            raise ConfigError(f"Missing required key '{required_key}' in {resolved_env_path}")

    containers_sec = raw.get("containers", {})
    if not isinstance(containers_sec, dict):
        raise ConfigError("[containers] must be a table")
    containers_allowed = frozenset(_as_str_list(containers_sec.get("allowed", []), "containers.allowed"))
    containers_aux = frozenset(_as_str_list(containers_sec.get("aux", []), "containers.aux"))

    units_sec = raw.get("units", {})
    if not isinstance(units_sec, dict):
        raise ConfigError("[units] must be a table")
    systemd_units = tuple(_as_str_list(units_sec.get("systemd", []), "units.systemd"))

    jobs = _parse_jobs(raw.get("jobs"), node_id)
    scopes = _as_str_dict(raw.get("scopes"), "scopes")

    privacy_sec = raw.get("privacy", {})
    if not isinstance(privacy_sec, dict):
        raise ConfigError("[privacy] must be a table")
    drop_categories = frozenset(
        c.lower() for c in _as_str_list(privacy_sec.get("drop_categories", []), "privacy.drop_categories")
    )

    wg_sec = raw.get("wg", {})
    if not isinstance(wg_sec, dict):
        raise ConfigError("[wg] must be a table")
    wg_iface = str(wg_sec.get("iface", "wg0")).strip() or "wg0"
    wg_peers = _as_str_dict(wg_sec.get("peers"), "wg.peers")

    fail2ban_sec = raw.get("fail2ban", {})
    if not isinstance(fail2ban_sec, dict):
        raise ConfigError("[fail2ban] must be a table")
    fail2ban_jails = tuple(_as_str_list(fail2ban_sec.get("jails", ["sshd"]), "fail2ban.jails"))

    certs_sec = raw.get("certs", {})
    if not isinstance(certs_sec, dict):
        raise ConfigError("[certs] must be a table")
    cert_hosts = tuple(_as_str_list(certs_sec.get("hosts", []), "certs.hosts"))

    restic_sec = raw.get("restic", {})
    if not isinstance(restic_sec, dict):
        raise ConfigError("[restic] must be a table")
    restic_env_file = _expand_path(restic_sec.get("env_file"))

    databases = _parse_databases(raw.get("databases"), node_id)
    backup_copies = parse_backup_copies(raw.get("backup_copies"))

    host_sec = raw.get("host", {})
    if not isinstance(host_sec, dict):
        raise ConfigError("[host] must be a table")
    host_users = tuple(_as_str_list(host_sec.get("users", []), "host.users"))

    logs_sec = raw.get("logs", {})
    if not isinstance(logs_sec, dict):
        raise ConfigError("[logs] must be a table")
    log_sources = _parse_log_sources(logs_sec.get("sources"))
    docker_log_containers = tuple(_as_str_list(logs_sec.get("docker", []), "logs.docker"))

    updates_sec = raw.get("updates", {})
    if not isinstance(updates_sec, dict):
        raise ConfigError("[updates] must be a table")
    check_images = bool(updates_sec.get("check_images", False))

    state_dir = _expand_path(agent_sec.get("state_dir")) or (Path.home() / ".local" / "state" / "malex-ops-agent")

    snapshot_interval_sec = max(5, int(agent_sec.get("snapshot_interval_sec", 60)))
    logs_interval_sec = max(2, int(agent_sec.get("logs_interval_sec", 10)))
    command_wait_sec = min(25, max(1, int(agent_sec.get("command_wait_sec", 25))))

    return Config(
        worker_url=worker_url,
        node_id=node_id,
        access_client_id=Secret(env_vars["CF_ACCESS_CLIENT_ID"]),
        access_client_secret=Secret(env_vars["CF_ACCESS_CLIENT_SECRET"]),
        bearer=Secret(env_vars["AGENT_BEARER_TOKEN"]),
        booth_url=booth_url,
        ops_token=Secret(env_vars.get("OPS_API_TOKEN", "")),
        containers_allowed=containers_allowed,
        containers_aux=containers_aux,
        systemd_units=systemd_units,
        jobs=jobs,
        scopes=scopes,
        drop_categories=drop_categories,
        wg_iface=wg_iface,
        wg_peers=wg_peers,
        fail2ban_jails=fail2ban_jails,
        cert_hosts=cert_hosts,
        restic_env_file=restic_env_file,
        databases=databases,
        backup_copies=backup_copies,
        host_users=host_users,
        log_sources=log_sources,
        docker_log_containers=docker_log_containers,
        state_dir=state_dir,
        check_images=check_images,
        snapshot_interval_sec=snapshot_interval_sec,
        logs_interval_sec=logs_interval_sec,
        command_wait_sec=command_wait_sec,
    )
