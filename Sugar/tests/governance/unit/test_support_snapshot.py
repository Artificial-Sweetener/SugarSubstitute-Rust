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
"""Prove refreshed compatibility snapshots have the LF bytes their Git attributes declare."""

from __future__ import annotations

import json
from pathlib import Path

from tools.compatibility.browser_surfaces import LOOK_INDEX_NAME, write_look_contracts
from tools.compatibility.scenario_index import (
    BROWSER_INDEX_NAME,
    INDEX_NAME,
    write_browser_scenarios,
    write_scenario_files,
)
from tools.compatibility.support_snapshot import write_snapshot


def test_snapshot_uses_lf_and_a_final_newline(tmp_path: Path) -> None:
    """A Windows refresh must not leave CRLF bytes that Git reports as unchanged."""
    target = tmp_path / "snapshot.json"
    write_snapshot(target, {"b": [1, 2], "a": "x"}, indent=1, sort_keys=True)
    content = target.read_bytes()
    assert b"\r\n" not in content
    assert content.endswith(b"}\n")
    assert content.index(b'"a"') < content.index(b'"b"')
    assert json.loads(content) == {"a": "x", "b": [1, 2]}


def test_scenario_indexes_are_written_as_lf(tmp_path: Path) -> None:
    """The indexes refreshed by the host inventory keep the bytes their attributes declare."""
    write_scenario_files({"contract": ["tests/a.live.ts"]}, tmp_path)
    write_browser_scenarios(["one", "two"], tmp_path)
    write_look_contracts(["look"], tmp_path)
    for name in (INDEX_NAME, BROWSER_INDEX_NAME, LOOK_INDEX_NAME):
        assert b"\r\n" not in (tmp_path / name).read_bytes()
