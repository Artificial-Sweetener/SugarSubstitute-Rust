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
"""Prove that a host run records the same form for a module exactly when it took the same path."""

from __future__ import annotations

import json
from pathlib import Path

from tools.compatibility.host_forms import module_forms, record_host_forms

ADAPTER = "frontend/comfyui/ui/surface/ComfyNodeStateStore.ts"
BACKEND = "sugarcubes/backend/routes.py"


def paths(scenario: str, skipped: list[str]) -> dict[str, object]:
    """One scenario's browser path through the adapter, skipping the given blocks."""
    return {
        "scenario": scenario,
        "browser": "chromium",
        "runtime": "javascript-paths",
        "observed": {ADAPTER: {"10-90": skipped}},
    }


def python(scenario: str, lines: list[int]) -> dict[str, object]:
    """One scenario's Python lines in the backend module."""
    return {
        "scenario": scenario,
        "browser": "chromium",
        "runtime": "python",
        "observed": {BACKEND: lines},
    }


def test_a_block_any_scenario_ran_is_part_of_the_hosts_path() -> None:
    store_form = module_forms([paths("a", ["20-40"]), paths("b", ["20-40", "50-70"])])
    same = module_forms([paths("c", ["20-40"])])
    legacy = module_forms([paths("a", ["50-70"])])
    assert store_form[ADAPTER] == same[ADAPTER]
    assert store_form[ADAPTER] != legacy[ADAPTER]


def test_python_lines_and_unreached_modules_distinguish_forms() -> None:
    one = module_forms([python("a", [1, 2]), python("b", [3])])
    assert one == module_forms([python("c", [3, 2, 1])])
    assert one != module_forms([python("a", [1, 2])])
    assert ADAPTER not in one


def test_a_run_writes_its_forms_beside_its_evidence(tmp_path: Path) -> None:
    coverage = tmp_path / "source-coverage"
    coverage.mkdir()
    for index, sample in enumerate(
        (paths("a", ["20-40"]), python("a", [1]), paths("b", []))
    ):
        (coverage / f"{index}.json").write_text(json.dumps(sample), encoding="utf-8")
    forms = record_host_forms(tmp_path)
    assert forms["scenarios"] == 2
    assert set(forms["modules"]) == {ADAPTER, BACKEND}
    assert json.loads((tmp_path / "host-forms.json").read_bytes()) == forms
