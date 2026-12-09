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

"""Pin how the subgraph schema migration rebuilds a legacy serialized subgraph."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from scripts.migrate_subgraph_schema import normalize_subgraph_entry

_EXPECTED = (
    Path(__file__).resolve().parents[1] / "support" / "legacy_subgraph_migrated.json"
)


def _legacy_entry() -> dict[str, Any]:
    """Return a legacy subgraph whose boundary exists only as links to the IO node ids."""

    return {
        "id": "legacy",
        "revision": "3",
        "name": "",
        "nodes": [
            {
                "id": 1,
                "pos": [100, 40],
                "size": [220, 90],
                "inputs": [
                    {"name": "image", "type": "IMAGE", "label": "Picture", "shape": 7},
                    {"name": "strength", "type": "FLOAT"},
                ],
                "outputs": [
                    {"name": "IMAGE", "type": "IMAGE", "localized_name": "Bild"}
                ],
            },
            {
                "id": 2,
                "pos": [420, "bad"],
                "inputs": [{"name": "image", "type": "IMAGE"}],
                "outputs": [
                    {"name": "out", "type": ["A", "B"], "dir": 4, "hasErrors": 0}
                ],
            },
            "not a node",
        ],
        "links": [
            [10, -10, 0, 1, 0, "IMAGE"],
            [11, -10, 1, 1, 1, "FLOAT"],
            [12, -10, 0, 2, 0, "IMAGE", 5],
            {
                "id": 13,
                "origin_id": 1,
                "origin_slot": 0,
                "target_id": -20,
                "target_slot": 0,
            },
            {
                "id": 14,
                "origin_id": 2,
                "origin_slot": 0,
                "target_id": -20,
                "target_slot": 1,
                "type": None,
            },
            [15, -10, -1, 2, 0],
        ],
        "groups": [{"title": "Group", "bounding": [60, 0, 700, 300]}],
        "config": None,
        "extra": {"ds": {"scale": 1}},
    }


def test_a_legacy_subgraph_gains_current_boundary_entries() -> None:
    """Links to the legacy IO ids become named inputs and outputs with their slot metadata."""

    migrated = normalize_subgraph_entry(
        _legacy_entry(), expected_input_names=["image", ""]
    )

    assert migrated == json.loads(_EXPECTED.read_text(encoding="utf-8"))


def test_a_current_subgraph_keeps_its_boundary_entries() -> None:
    """Migrating an already migrated subgraph changes nothing."""

    migrated = normalize_subgraph_entry(
        _legacy_entry(), expected_input_names=["image", ""]
    )

    assert normalize_subgraph_entry(migrated) == migrated
