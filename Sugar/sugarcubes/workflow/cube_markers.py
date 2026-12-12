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
"""Recognize Cube and draft markers before interpreting node metadata."""

from __future__ import annotations

from collections.abc import Mapping


def is_cube_kind(kind: object) -> bool:
    """Admit only the persisted native kinds, including unsaved drafts."""

    return kind in ("cube", "cube_draft")


def is_cube_node(node: Mapping[str, object]) -> bool:
    """Check the explicit kind even if the marked identity is malformed."""

    properties = node.get("properties")
    return isinstance(properties, Mapping) and is_cube_kind(
        properties.get("sugarcubes_kind")
    )


def cube_metadata(
    node: Mapping[str, object], *, history: bool = False
) -> Mapping[str, object] | None:
    """Allow omitted markers only on historical queue snapshots."""

    properties = node.get("properties")
    if not isinstance(properties, Mapping):
        return None
    if not is_cube_node(node) and not (history and "sugarcubes_kind" not in properties):
        return None
    metadata = properties.get("sugarcubes_cube")
    return metadata if isinstance(metadata, Mapping) else None


def instance_id(node: Mapping[str, object], *, history: bool = False) -> str | None:
    """Normalize a durable identifier without falling back to the graph id."""

    metadata = cube_metadata(node, history=history)
    value = metadata.get("instance_id") if metadata else None
    return value.strip() if isinstance(value, str) and value.strip() else None


def saved_symbol(node: Mapping[str, object], fallback: str = "") -> str:
    """Resolve a stable authored symbol before falling back to the local node id."""

    properties = node.get("properties")
    value = (
        properties.get("sugarcubes_symbol") if isinstance(properties, Mapping) else None
    )
    return value.strip() if isinstance(value, str) and value.strip() else fallback
