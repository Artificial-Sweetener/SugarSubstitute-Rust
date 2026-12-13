# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Artificial Sweetener and contributors
"""The update package must carry the pack verified before desktop publication."""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = (
    Path(__file__).resolve().parents[3]
    / "Substitute/installer/release/bundled_sugarcubes.py"
)


class BundledSugarCubesTest(unittest.TestCase):
    def resolve(self, pinned: str, planned: str) -> subprocess.CompletedProcess[str]:
        with tempfile.TemporaryDirectory() as folder:
            manifest = Path(folder) / "pyproject.toml"
            manifest.write_text(f'[project]\nversion = "{pinned}"\n', encoding="utf-8")
            return subprocess.run(
                [sys.executable, str(SCRIPT), str(manifest), planned],
                text=True,
                capture_output=True,
            )

    def test_joint_and_desktop_only_plans_use_the_verified_version(self):
        for planned in ("1.2.3", ""):
            result = self.resolve("1.2.3", planned)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), "1.2.3")

    def test_rejects_an_outdated_checkout_before_tagging_or_packaging(self):
        result = self.resolve("1.2.2", "1.2.3")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Expected SugarCubes 1.2.3", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_rejects_non_release_versions(self):
        self.assertNotEqual(self.resolve("1.2.3-dev", "").returncode, 0)
