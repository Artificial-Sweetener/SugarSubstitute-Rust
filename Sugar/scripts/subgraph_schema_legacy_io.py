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
"""Rebuild current subgraph boundary entries from the links of a legacy serialized subgraph."""

from __future__ import annotations

from typing import Any, Mapping

from scripts.subgraph_schema_values import (
    coerce_int,
    make_unique_name,
    normalize_slot_type,
    read_string,
)

SUBGRAPH_INPUT_ID = -10
SUBGRAPH_OUTPUT_ID = -20


def build_legacy_subgraph_inputs(
    links: list[dict[str, Any]],
    nodes: list[dict[str, Any]],
    subgraph_id: str,
    *,
    expected_names: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Build current subgraph input entries from legacy boundary links."""

    grouped = _group_links_by_slot(
        [
            link
            for link in links
            if coerce_int(link.get("origin_id"), 0) == SUBGRAPH_INPUT_ID
        ],
        "origin_slot",
    )
    return _build_legacy_subgraph_io(
        grouped,
        nodes,
        subgraph_id,
        kind="input",
        expected_names=expected_names or [],
    )


def build_legacy_subgraph_outputs(
    links: list[dict[str, Any]], nodes: list[dict[str, Any]], subgraph_id: str
) -> list[dict[str, Any]]:
    """Build current subgraph output entries from legacy boundary links."""

    grouped = _group_links_by_slot(
        [
            link
            for link in links
            if coerce_int(link.get("target_id"), 0) == SUBGRAPH_OUTPUT_ID
        ],
        "target_slot",
    )
    return _build_legacy_subgraph_io(grouped, nodes, subgraph_id, kind="output")


def _build_legacy_subgraph_io(
    grouped_links: dict[int, list[dict[str, Any]]],
    nodes: list[dict[str, Any]],
    subgraph_id: str,
    *,
    kind: str,
    expected_names: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Build current subgraph I/O entries from grouped legacy boundary links."""

    node_index = {coerce_int(node.get("id"), -1): node for node in nodes}
    normalized: list[dict[str, Any]] = []
    seen_names: set[str] = set()

    for slot_index in sorted(grouped_links):
        links = grouped_links[slot_index]
        slot = _resolve_legacy_boundary_slot(links[0], node_index, kind=kind)
        name = make_unique_name(
            read_string(
                (expected_names or [])[slot_index]
                if expected_names and slot_index < len(expected_names)
                else ""
            )
            or read_string(slot.get("name") if isinstance(slot, Mapping) else "")
            or f"{kind}_{slot_index + 1}",
            seen_names,
        )
        normalized.append(
            {
                "id": f"{subgraph_id}:{kind}:{slot_index}",
                "type": normalize_slot_type(
                    slot.get("type") if isinstance(slot, Mapping) else None
                ),
                "linkIds": [coerce_int(link.get("id"), 0) for link in links],
                "name": name,
                **(
                    {"localized_name": read_string(slot.get("localized_name"))}
                    if isinstance(slot, Mapping)
                    and read_string(slot.get("localized_name"))
                    else {}
                ),
                **(
                    {"label": read_string(slot.get("label"))}
                    if isinstance(slot, Mapping) and read_string(slot.get("label"))
                    else {}
                ),
                **(
                    {"shape": slot.get("shape")}
                    if isinstance(slot, Mapping) and slot.get("shape") is not None
                    else {}
                ),
                **(
                    {"color_off": slot.get("color_off")}
                    if isinstance(slot, Mapping) and slot.get("color_off") is not None
                    else {}
                ),
                **(
                    {"color_on": slot.get("color_on")}
                    if isinstance(slot, Mapping) and slot.get("color_on") is not None
                    else {}
                ),
                **(
                    {"dir": slot.get("dir")}
                    if isinstance(slot, Mapping) and slot.get("dir") is not None
                    else {}
                ),
                **(
                    {"hasErrors": bool(slot.get("hasErrors"))}
                    if isinstance(slot, Mapping) and slot.get("hasErrors") is not None
                    else {}
                ),
            }
        )
    return normalized


def _resolve_legacy_boundary_slot(
    link: Mapping[str, Any], node_index: dict[int, dict[str, Any]], *, kind: str
) -> Mapping[str, Any] | None:
    """Resolve slot metadata from one legacy boundary link."""

    if kind == "input":
        target = node_index.get(coerce_int(link.get("target_id"), -1))
        inputs = target.get("inputs") if isinstance(target, Mapping) else None
        if isinstance(inputs, list):
            slot_index = coerce_int(link.get("target_slot"), -1)
            if 0 <= slot_index < len(inputs) and isinstance(
                inputs[slot_index], Mapping
            ):
                return dict(inputs[slot_index])
        return None

    origin = node_index.get(coerce_int(link.get("origin_id"), -1))
    outputs = origin.get("outputs") if isinstance(origin, Mapping) else None
    if isinstance(outputs, list):
        slot_index = coerce_int(link.get("origin_slot"), -1)
        if 0 <= slot_index < len(outputs) and isinstance(outputs[slot_index], Mapping):
            return dict(outputs[slot_index])
    return None


def _group_links_by_slot(
    links: list[dict[str, Any]], key: str
) -> dict[int, list[dict[str, Any]]]:
    """Group legacy boundary links by one slot index."""

    grouped: dict[int, list[dict[str, Any]]] = {}
    for link in links:
        slot = coerce_int(link.get(key), -1)
        if slot < 0:
            continue
        grouped.setdefault(slot, []).append(link)
    return grouped
