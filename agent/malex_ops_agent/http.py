"""Outbound HTTP clients for the Cloudflare Worker and local loopback Booth Ops API."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlparse

from .config import Config, Secret

USER_AGENT = "malex-ops-agent/1"
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


class HttpError(Exception):
    """HTTP error raised on unexpected non-2xx responses."""

    def __init__(self, status: int, message: str = "") -> None:
        self.status = status
        self.message = message
        super().__init__(f"HTTP {status}: {message}" if message else f"HTTP {status}")


class WorkerClient:
    """HTTPS client for the homelab Cloudflare Worker agent endpoints."""

    def __init__(
        self,
        base_url: str,
        access_client_id: Secret,
        access_client_secret: Secret,
        bearer: Secret,
        opener: urllib.request.OpenerDirector | None = None,
    ) -> None:
        parsed = urlparse(base_url.rstrip("/"))
        if parsed.scheme != "https" or not parsed.netloc:
            raise ValueError("WorkerClient requires an https:// base_url")
        self._base_url = base_url.rstrip("/")
        self._access_client_id = access_client_id
        self._access_client_secret = access_client_secret
        self._bearer = bearer
        self._opener = opener or urllib.request.build_opener()

    @classmethod
    def from_config(
        cls,
        cfg: Config,
        opener: urllib.request.OpenerDirector | None = None,
    ) -> WorkerClient:
        return cls(
            base_url=cfg.worker_url,
            access_client_id=cfg.access_client_id,
            access_client_secret=cfg.access_client_secret,
            bearer=cfg.bearer,
            opener=opener,
        )

    def _headers(self, *, has_body: bool) -> dict[str, str]:
        headers = {
            "CF-Access-Client-Id": self._access_client_id.value,
            "CF-Access-Client-Secret": self._access_client_secret.value,
            "Authorization": f"Bearer {self._bearer.value}",
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        }
        if has_body:
            headers["Content-Type"] = "application/json"
        return headers

    def _build_url(self, path: str) -> str:
        if not path.startswith("/"):
            path = f"/{path}"
        return f"{self._base_url}{path}"

    def post_json(self, path: str, body: Any, timeout: float = 15.0) -> int:
        """POST a JSON payload to the Worker and return the HTTP status code."""
        payload = json.dumps(body, separators=(",", ":")).encode("utf-8")
        req = urllib.request.Request(
            self._build_url(path),
            data=payload,
            headers=self._headers(has_body=True),
            method="POST",
        )
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                return int(resp.status)
        except urllib.error.HTTPError as err:
            code = int(err.code)
            err.close()
            return code

    def get_json(self, path: str, timeout: float = 35.0) -> Any:
        """GET JSON from the Worker; raises HttpError on non-2xx responses."""
        req = urllib.request.Request(
            self._build_url(path),
            headers=self._headers(has_body=False),
            method="GET",
        )
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                if not raw:
                    return None
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as err:
            detail = ""
            try:
                detail = err.read(512).decode("utf-8", errors="replace").strip()
            except Exception:
                pass
            code = int(err.code)
            err.close()
            raise HttpError(code, detail) from err


class BoothClient:
    """Loopback HTTP client for booth /api/ops/v1/* endpoints."""

    def __init__(
        self,
        base_url: str,
        ops_token: Secret,
        opener: urllib.request.OpenerDirector | None = None,
    ) -> None:
        cleaned = base_url.rstrip("/")
        parsed = urlparse(cleaned)
        if parsed.scheme != "http" or (parsed.hostname or "") not in _LOOPBACK_HOSTS:
            raise ValueError("BoothClient only permits loopback http:// URLs")
        self._base_url = cleaned
        self._ops_token = ops_token
        self._opener = opener or urllib.request.build_opener()

    @classmethod
    def from_config(
        cls,
        cfg: Config,
        opener: urllib.request.OpenerDirector | None = None,
    ) -> BoothClient | None:
        if not cfg.booth_url:
            return None
        return cls(base_url=cfg.booth_url, ops_token=cfg.ops_token, opener=opener)

    def _headers(self, *, has_body: bool) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {self._ops_token.value}",
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        }
        if has_body:
            headers["Content-Type"] = "application/json"
        return headers

    def _build_url(self, path: str) -> str:
        if not path.startswith("/"):
            path = f"/{path}"
        if not path.startswith("/api/ops/v1"):
            path = f"/api/ops/v1{path}"
        return f"{self._base_url}{path}"

    def get_json(self, path: str, timeout: float = 10.0) -> Any:
        req = urllib.request.Request(
            self._build_url(path),
            headers=self._headers(has_body=False),
            method="GET",
        )
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                if not raw:
                    return None
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as err:
            detail = ""
            try:
                detail = err.read(512).decode("utf-8", errors="replace").strip()
            except Exception:
                pass
            code = int(err.code)
            err.close()
            raise HttpError(code, detail) from err

    def post_json(self, path: str, body: Any, timeout: float = 15.0) -> tuple[int, Any]:
        """POST JSON to booth and return (status_code, parsed_json_or_text)."""
        payload = json.dumps(body, separators=(",", ":")).encode("utf-8")
        req = urllib.request.Request(
            self._build_url(path),
            data=payload,
            headers=self._headers(has_body=True),
            method="POST",
        )
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                raw = resp.read()
                return int(resp.status), _try_parse_json(raw)
        except urllib.error.HTTPError as err:
            raw = b""
            try:
                raw = err.read(2048)
            except Exception:
                pass
            code = int(err.code)
            err.close()
            return code, _try_parse_json(raw)


def _try_parse_json(raw: bytes) -> Any:
    if not raw:
        return None
    text = raw.decode("utf-8", errors="replace")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return text
