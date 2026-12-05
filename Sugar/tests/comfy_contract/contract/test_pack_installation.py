#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#
#    This program is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU Affero General Public License for more details.
#
#    You should have received a copy of the GNU Affero General Public License
#    along with this program.  If not, see <https://www.gnu.org/licenses/>.
"""Prove historical product installations use the exact harness from the invoking worktree."""

from pathlib import Path
import subprocess

from tools.compatibility.pack_install import install_pack


def test_historical_install_retains_its_files_and_shares_the_current_suite(
    tmp_path: Path,
) -> None:
    active, old = tmp_path / "active", tmp_path / "old"
    for source in (active, old):
        source.mkdir()
        subprocess.run(["git", "init", "--quiet", str(source)], check=True)
        (source / "tests").mkdir()
        (source / "tests" / "fixture.py").write_text(source.name)
        (source / "__init__.py").write_text(source.name)
    current = install_pack(active, tmp_path / "current-pack", active)
    archived = tmp_path / "archived-pack"
    harness = tmp_path / "harness"
    historical = install_pack(old, archived, active, harness)
    assert (archived / "__init__.py").read_text() == "old"
    assert (archived / "tests" / "fixture.py").read_text() == "old"
    assert current["product"] != historical["product"]
    assert historical["suite"] == current["suite"] == current["packaged_suite"]
    assert historical["packaged_suite"] != historical["suite"]
    assert historical["harness_product"] == current["product"]
    (active / "tests" / "fixture.py").write_text("changed assertion")
    assert (harness / "tests" / "fixture.py").read_text() == "active"
    assert (harness / "__init__.py").read_text() == "active"
    updated = install_pack(old, tmp_path / "same-old-pack", active)
    assert updated["suite"] != historical["suite"]
    assert updated["product"] == historical["product"]
    assert updated["packaged_suite"] == historical["packaged_suite"]
