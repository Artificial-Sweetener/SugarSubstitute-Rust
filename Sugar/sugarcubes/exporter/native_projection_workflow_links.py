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
"""Rewrite a workflow's serialized links when a native Cube projection replaces its nodes."""

from __future__ import annotations

from typing import Any, Mapping, MutableMapping, Sequence


def next_workflow_link_id(links: Sequence[object]) -> int:
    """Return the first positive link id unused by the workflow."""

    maximum = 0
    for value in links:
        if isinstance(value, Mapping):
            link_id = value.get("id")
        elif isinstance(value, Sequence) and not isinstance(value, (str, bytes)):
            link_id = value[0] if value else None
        else:
            link_id = None
        if isinstance(link_id, int) and not isinstance(link_id, bool):
            maximum = max(maximum, link_id)
    return maximum + 1


def find_mutable_workflow_node(
    nodes: Sequence[object], node_id: str
) -> MutableMapping[str, Any]:
    """Return one projected workflow node by id."""

    return next(
        (
            node
            for node in nodes
            if isinstance(node, MutableMapping) and str(node.get("id")) == node_id
        ),
        {},
    )


def set_workflow_input_link(
    node: MutableMapping[str, Any], slot: int, link_id: int
) -> None:
    """Set one target input to the synthetic root-workflow link id."""

    inputs = node.get("inputs")
    if not isinstance(inputs, list) or slot < 0 or slot >= len(inputs):
        return
    entry = inputs[slot]
    if isinstance(entry, MutableMapping):
        entry["link"] = link_id


def clear_definition_local_links(node: MutableMapping[str, Any]) -> None:
    """Remove definition-scoped link ids before root-workflow projection."""

    inputs = node.get("inputs")
    if isinstance(inputs, list):
        for entry in inputs:
            if isinstance(entry, MutableMapping):
                entry["link"] = None
    outputs = node.get("outputs")
    if isinstance(outputs, list):
        for entry in outputs:
            if isinstance(entry, MutableMapping):
                entry["links"] = []


def append_workflow_output_link(
    node: MutableMapping[str, Any], slot: int, link_id: int
) -> None:
    """Append one synthetic root-workflow link id to its output slot."""

    outputs = node.get("outputs")
    if not isinstance(outputs, list) or slot < 0 or slot >= len(outputs):
        return
    entry = outputs[slot]
    if not isinstance(entry, MutableMapping):
        return
    links = entry.get("links")
    if not isinstance(links, list):
        links = []
        entry["links"] = links
    links.append(link_id)
