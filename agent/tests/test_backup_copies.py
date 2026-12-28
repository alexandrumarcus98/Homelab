"""Second-copy status: read from a marker file holding the ISO time of the last good copy."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from malex_ops_agent.collectors.backups import collect_backup_copies  # noqa: E402
from malex_ops_agent.config import BackupCopySpec, ConfigError, parse_backup_copies  # noqa: E402


class BackupCopyTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.marker = Path(self._tmp.name) / "last_success"

    def _collect(self) -> list[dict[str, object]]:
        return collect_backup_copies((BackupCopySpec(name="Object storage", marker=self.marker, max_age_hours=28),))

    def test_reports_time_of_last_good_copy(self) -> None:
        self.marker.write_text("2026-01-02T03:04:05Z\n", encoding="utf-8")
        self.assertEqual(
            self._collect(), [{"name": "Object storage", "lastSuccessAt": 1767323045, "maxAgeHours": 28}]
        )

    def test_missing_or_unreadable_marker_means_never(self) -> None:
        self.assertIsNone(self._collect()[0]["lastSuccessAt"])
        self.marker.write_text("garbage", encoding="utf-8")
        self.assertIsNone(self._collect()[0]["lastSuccessAt"])

    def test_config_table_is_parsed_with_defaults(self) -> None:
        specs = parse_backup_copies({"r2": {"name": "Object storage", "marker": "~/x"}, "b": {"marker": "/y"}})
        self.assertEqual(specs[0], BackupCopySpec("Object storage", Path.home() / "x", 28))
        self.assertEqual(specs[1].name, "b")
        self.assertEqual(parse_backup_copies(None), ())

    def test_config_rejects_missing_marker_and_bad_age(self) -> None:
        for bad in ({"r2": {}}, {"r2": {"marker": "/x", "max_age_hours": 0}}, {"r2": {"marker": "/x", "max_age_hours": "a"}}, []):
            with self.subTest(bad=bad), self.assertRaises(ConfigError):
                parse_backup_copies(bad)


if __name__ == "__main__":
    unittest.main()
