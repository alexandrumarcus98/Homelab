"""Tests for config loading, secret masking, and HTTP client headers."""

from __future__ import annotations

import io
import json
import os
import shutil
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

_AGENT_ROOT = str(Path(__file__).resolve().parents[1])
if _AGENT_ROOT not in sys.path:
    sys.path.insert(0, _AGENT_ROOT)

from malex_ops_agent.config import ConfigError, Secret, load_config  # noqa: E402
from malex_ops_agent.http import USER_AGENT, BoothClient, HttpError, WorkerClient  # noqa: E402

_EXAMPLE_TOML = Path(__file__).resolve().parents[1] / "agent.example.toml"
_EXAMPLE_ENV = Path(__file__).resolve().parents[1] / "agent.example.env"


class _FakeResponse:
    def __init__(self, status: int, body: bytes = b"") -> None:
        self.status = status
        self._body = body

    def read(self, amt: int | None = None) -> bytes:
        return self._body if amt is None else self._body[:amt]

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, *args: object) -> None:
        return None


class _RecordingOpener:
    def __init__(self, response: _FakeResponse | Exception) -> None:
        self.requests: list[tuple[urllib.request.Request, float | None]] = []
        self._response = response

    def open(self, req: urllib.request.Request, timeout: float | None = None) -> _FakeResponse:
        self.requests.append((req, timeout))
        if isinstance(self._response, Exception):
            raise self._response
        return self._response


class TestConfig(unittest.TestCase):
    def _write_env(self, directory: Path, content: str, mode: int = 0o600) -> Path:
        env_path = directory / "agent.env"
        env_path.write_text(content, encoding="utf-8")
        os.chmod(env_path, mode)
        return env_path

    def test_env_file_mode_0644_raises_config_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            env_path = self._write_env(
                tmp_dir,
                "CF_ACCESS_CLIENT_ID=id\nCF_ACCESS_CLIENT_SECRET=sec\nAGENT_BEARER_TOKEN=tok\n",
                mode=0o644,
            )
            with self.assertRaises(ConfigError):
                load_config(_EXAMPLE_TOML, env_path)

    def test_http_worker_url_raises_config_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            toml_path = tmp_dir / "agent.toml"
            toml_path.write_text(
                '[agent]\nworker_url = "http://ops.example.com"\nnode_id = "vps"\n',
                encoding="utf-8",
            )
            env_path = self._write_env(
                tmp_dir,
                "CF_ACCESS_CLIENT_ID=id\nCF_ACCESS_CLIENT_SECRET=sec\nAGENT_BEARER_TOKEN=tok\n",
                mode=0o600,
            )
            with self.assertRaises(ConfigError):
                load_config(toml_path, env_path)

    def test_missing_required_env_key_raises_config_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            env_path = self._write_env(
                tmp_dir,
                "CF_ACCESS_CLIENT_ID=id\nCF_ACCESS_CLIENT_SECRET=sec\n",
                mode=0o600,
            )
            with self.assertRaises(ConfigError):
                load_config(_EXAMPLE_TOML, env_path)

    def test_example_config_loads_with_example_env_chmod_600(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            env_copy = tmp_dir / "agent.env"
            shutil.copyfile(_EXAMPLE_ENV, env_copy)
            os.chmod(env_copy, 0o600)

            cfg = load_config(_EXAMPLE_TOML, env_copy)
            self.assertEqual(cfg.worker_url, "https://ops.example.com")
            self.assertEqual(cfg.node_id, "vps")
            self.assertEqual(cfg.booth_url, "http://127.0.0.1:8888")
            self.assertIn("proxy", cfg.containers_allowed)
            self.assertIn("worker-aux", cfg.containers_aux)
            self.assertIn("health-check-all", cfg.jobs)
            self.assertIn("db-integrity", cfg.jobs)
            self.assertEqual(cfg.scopes.get("container.proxy"), "site")
            self.assertIn("private", cfg.drop_categories)

    def test_repr_config_masks_all_secrets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            secret_vals = [
                "cf-client-id-super-secret",
                "cf-client-secret-top-secret",
                "agent-bearer-token-999999",
                "booth-ops-token-888888",
            ]
            env_path = self._write_env(
                tmp_dir,
                (
                    f"CF_ACCESS_CLIENT_ID={secret_vals[0]}\n"
                    f"CF_ACCESS_CLIENT_SECRET={secret_vals[1]}\n"
                    f"AGENT_BEARER_TOKEN={secret_vals[2]}\n"
                    f"OPS_API_TOKEN={secret_vals[3]}\n"
                ),
                mode=0o600,
            )
            cfg = load_config(_EXAMPLE_TOML, env_path)
            rendered = repr(cfg) + "\n" + str(cfg)
            for secret in secret_vals:
                self.assertNotIn(secret, rendered)
            self.assertEqual(cfg.bearer.value, secret_vals[2])
            self.assertEqual(repr(Secret("hidden")), "Secret('***')")
            self.assertEqual(str(Secret("hidden")), "***")

    def test_non_loopback_booth_url_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            toml_path = tmp_dir / "agent.toml"
            toml_path.write_text(
                '[agent]\nworker_url = "https://ops.example.com"\nnode_id = "vps"\nbooth_url = "http://203.0.113.5:8888"\n',
                encoding="utf-8",
            )
            env_path = self._write_env(
                tmp_dir,
                "CF_ACCESS_CLIENT_ID=id\nCF_ACCESS_CLIENT_SECRET=sec\nAGENT_BEARER_TOKEN=tok\n",
                mode=0o600,
            )
            with self.assertRaises(ConfigError):
                load_config(toml_path, env_path)


class TestHttpClients(unittest.TestCase):
    def test_worker_client_sets_required_headers_and_returns_status(self) -> None:
        opener = _RecordingOpener(_FakeResponse(204))
        client = WorkerClient(
            "https://ops.example.com",
            Secret("cid-1"),
            Secret("csec-2"),
            Secret("bearer-3"),
            opener=opener,  # type: ignore[arg-type]
        )
        status = client.post_json("/api/ingest/v2", {"schema_version": 2})
        self.assertEqual(status, 204)
        self.assertEqual(len(opener.requests), 1)
        req, _ = opener.requests[0]
        self.assertEqual(req.full_url, "https://ops.example.com/api/ingest/v2")
        self.assertEqual(req.get_header("Cf-access-client-id"), "cid-1")
        self.assertEqual(req.get_header("Cf-access-client-secret"), "csec-2")
        self.assertEqual(req.get_header("Authorization"), "Bearer bearer-3")
        self.assertEqual(req.get_header("User-agent"), USER_AGENT)
        self.assertEqual(req.get_header("Content-type"), "application/json")

    def test_worker_client_post_returns_http_error_status(self) -> None:
        err = urllib.error.HTTPError(
            "https://ops.example.com/api/ingest/v2",
            503,
            "Service Unavailable",
            hdrs={},  # type: ignore[arg-type]
            fp=io.BytesIO(b"unavailable"),
        )
        opener = _RecordingOpener(err)
        client = WorkerClient(
            "https://ops.example.com",
            Secret("cid"),
            Secret("csec"),
            Secret("tok"),
            opener=opener,  # type: ignore[arg-type]
        )
        self.assertEqual(client.post_json("/api/ingest/v2", {}), 503)

    def test_worker_client_get_json_parses_response_and_raises_on_error(self) -> None:
        payload = [{"id": "cmd-1", "kind": "job.run", "target": "health-check-all", "params": {}}]
        opener = _RecordingOpener(_FakeResponse(200, json.dumps(payload).encode("utf-8")))
        client = WorkerClient(
            "https://ops.example.com",
            Secret("cid"),
            Secret("csec"),
            Secret("tok"),
            opener=opener,  # type: ignore[arg-type]
        )
        self.assertEqual(client.get_json("/api/agent/commands?wait=25", timeout=40), payload)

        err = urllib.error.HTTPError(
            "https://ops.example.com/api/agent/commands",
            502,
            "Bad Gateway",
            hdrs={},  # type: ignore[arg-type]
            fp=io.BytesIO(b"bad gateway"),
        )
        err_client = WorkerClient(
            "https://ops.example.com",
            Secret("cid"),
            Secret("csec"),
            Secret("tok"),
            opener=_RecordingOpener(err),  # type: ignore[arg-type]
        )
        with self.assertRaises(HttpError) as ctx:
            err_client.get_json("/api/agent/commands?wait=25", timeout=35)
        self.assertEqual(ctx.exception.status, 502)

    def test_booth_client_loopback_and_headers(self) -> None:
        with self.assertRaises(ValueError):
            BoothClient("https://media.example.com", Secret("tok"))

        opener = _RecordingOpener(_FakeResponse(200, b'{"success":true}'))
        booth = BoothClient(
            "http://127.0.0.1:8888",
            Secret("ops-secret"),
            opener=opener,  # type: ignore[arg-type]
        )
        status, data = booth.post_json("/queue/action", {"hashes": ["a" * 40], "action": "pause"})
        self.assertEqual(status, 200)
        self.assertEqual(data, {"success": True})
        req, _ = opener.requests[0]
        self.assertEqual(req.full_url, "http://127.0.0.1:8888/api/ops/v1/queue/action")
        self.assertEqual(req.get_header("Authorization"), "Bearer ops-secret")
        self.assertIsNone(req.get_header("X-forwarded-for"))


if __name__ == "__main__":
    unittest.main()
