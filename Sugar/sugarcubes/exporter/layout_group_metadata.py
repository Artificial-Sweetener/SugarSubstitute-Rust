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
"""Select the group metadata a Cube layout may export."""

from __future__ import annotations

from copy import deepcopy
from typing import Any, Dict, Mapping

from ..cube_model import build_cube_definition_key

_CUBE_LAYOUT_DEFINITION_METADATA_KEYS = (
    "schema",
    "managed",
    "cube_id",
    "default_alias",
    "target_model",
    "cube_version",
    "cube_revision_ref",
    "cube_definition_key",
    "surface_signature",
    "icon",
)
_CUBE_LAYOUT_TEMPLATE_METADATA_KEYS = ("markers", "nodes", "bounds")


def sanitize_cube_layout_group_metadata(
    metadata: Mapping[str, Any],
    *,
    canonical_cube_id: str,
    canonical_default_alias: str,
    canonical_version: str,
    canonical_name_locked: bool,
) -> Dict[str, Any]:
    """Return definition-safe SugarCubes metadata for persisted cube layout."""

    definition = metadata.get("definition")
    if not isinstance(definition, Mapping):
        definition = {}
    instance = metadata.get("instance")
    if not isinstance(instance, Mapping):
        instance = {}

    cleaned: Dict[str, Any] = {}
    for key in _CUBE_LAYOUT_DEFINITION_METADATA_KEYS:
        value = definition.get(key) if key in definition else metadata.get(key)
        if _is_exportable_metadata_value(value):
            cleaned[key] = deepcopy(value)

    for key in _CUBE_LAYOUT_TEMPLATE_METADATA_KEYS:
        value = instance.get(key) if key in instance else metadata.get(key)
        if _is_exportable_metadata_value(value):
            cleaned[key] = deepcopy(value)

    if (
        canonical_name_locked
        and group_targets_cube(cleaned, canonical_cube_id)
        and canonical_default_alias
    ):
        cleaned["default_alias"] = canonical_default_alias
    if group_targets_cube(cleaned, canonical_cube_id):
        cleaned["cube_id"] = canonical_cube_id
        cleaned["cube_version"] = canonical_version
        cleaned["cube_definition_key"] = build_cube_definition_key(
            canonical_cube_id, canonical_version
        )
    return cleaned


def _is_exportable_metadata_value(value: Any) -> bool:
    """Return whether a metadata value should be retained in cube layout."""

    if value is None or value == "":
        return False
    if isinstance(value, (list, tuple, dict)) and len(value) == 0:
        return False
    return True


def group_targets_cube(group_metadata: Mapping[str, Any], cube_id: str) -> bool:
    """Return whether the persisted group metadata belongs to the target cube."""

    if not cube_id:
        return False
    raw_cube_id = group_metadata.get("cube_id")
    if not isinstance(raw_cube_id, str):
        return False
    return raw_cube_id.strip() == cube_id
