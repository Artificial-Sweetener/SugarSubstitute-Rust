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
"""Coerce the untyped values a serialized subgraph carries into their current shapes."""

from __future__ import annotations

import json
from typing import Any, Mapping


def normalize_object_list(entries: Any) -> list[dict[str, Any]]:
    """Normalize an array of objects by deep-copying valid mappings."""

    if not isinstance(entries, list):
        return []
    return [
        json.loads(json.dumps(dict(entry)))
        for entry in entries
        if isinstance(entry, Mapping)
    ]


def normalize_mapping(value: Any) -> dict[str, Any]:
    """Normalize a mapping field to a copied dictionary."""

    return json.loads(json.dumps(dict(value))) if isinstance(value, Mapping) else {}


def collect_expected_input_names(nodes: Any) -> dict[str, list[str]]:
    """Collect wrapper input names keyed by subgraph UUID from implementation nodes."""

    if not isinstance(nodes, Mapping):
        return {}

    lookup: dict[str, list[str]] = {}
    for entry in nodes.values():
        if not isinstance(entry, Mapping):
            continue
        class_type = read_string(entry.get("class_type"))
        inputs = entry.get("inputs")
        if not class_type or not isinstance(inputs, Mapping):
            continue
        names = [
            name for name in inputs.keys() if isinstance(name, str) and name.strip()
        ]
        if names:
            lookup[class_type] = names
    return lookup


def normalize_link_id_list(values: Any) -> list[int]:
    """Normalize one subgraph link id list."""

    if not isinstance(values, list):
        return []
    return [coerce_int(value, 0) for value in values]


def normalize_slot_type(value: Any) -> str:
    """Normalize one slot type value into a non-empty string."""

    if isinstance(value, str) and value.strip():
        return value.strip()
    return "*"


def make_unique_name(seed: str, seen_names: set[str]) -> str:
    """Return a unique slot name for one subgraph I/O collection."""

    base = seed.strip() if seed.strip() else "slot"
    candidate = base
    suffix = 2
    while candidate in seen_names:
        candidate = f"{base}_{suffix}"
        suffix += 1
    seen_names.add(candidate)
    return candidate


def read_string(value: Any) -> str:
    """Read one optional trimmed string value."""

    return value.strip() if isinstance(value, str) else ""


def coerce_int(value: Any, fallback: int) -> int:
    """Convert a value into an integer."""

    try:
        number = int(value)
    except (TypeError, ValueError):
        return fallback
    return number


def coerce_float(value: Any, fallback: float) -> float:
    """Convert a value into a float."""

    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    if number == float("inf") or number == float("-inf"):
        return fallback
    return number
