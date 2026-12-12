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
"""Prefer each executable nested socket, using saved schemas for undeclared slots."""

from __future__ import annotations

from collections.abc import Mapping, Sequence


class BoundaryTypeLookup:
    """Resolve declarations from persisted node schemas and nested subgraphs."""

    def __init__(
        self,
        nodes: Mapping[str, object],
        definitions: Mapping[str, object],
        subgraphs: Sequence[Mapping[str, object]],
    ) -> None:
        """Index executable nested classes once per portable document."""

        self._nodes = nodes
        self._definitions = definitions
        self._subgraphs = {
            subgraph_id: entry
            for entry in subgraphs
            if (subgraph_id := _read_string(entry.get("id")))
        }

    def input_type(self, symbol: str, input_name: str) -> str:
        """Return one declared input type for an internal endpoint."""

        node = self._nodes.get(symbol)
        class_type = _read_node_class_type(node)
        if not class_type:
            return ""
        subgraph = self._subgraphs.get(class_type)
        if subgraph is not None:
            declared = _read_named_io_type(subgraph.get("inputs"), input_name)
            if declared:
                return declared
        return _read_definition_input_type(
            self._definitions.get(class_type), input_name
        )

    def output_type(self, symbol: str, slot: int) -> str:
        """Return one declared output type for an internal endpoint."""

        node = self._nodes.get(symbol)
        class_type = _read_node_class_type(node)
        if not class_type:
            return ""
        subgraph = self._subgraphs.get(class_type)
        if subgraph is not None:
            declared = _read_indexed_io_type(subgraph.get("outputs"), slot)
            if declared:
                return declared
        return _read_definition_output_type(self._definitions.get(class_type), slot)


def _read_named_io_type(entries: object, name: str) -> str:
    """Read a named nested-subgraph boundary type."""

    if not isinstance(entries, Sequence) or isinstance(entries, (str, bytes)):
        return ""
    for entry in entries:
        if isinstance(entry, Mapping) and _read_string(entry.get("name")) == name:
            return _read_type(entry.get("type"))
    return ""


def _read_indexed_io_type(entries: object, slot: int) -> str:
    """Read an indexed nested-subgraph boundary type."""

    if not isinstance(entries, Sequence) or isinstance(entries, (str, bytes)):
        return ""
    if slot < 0 or slot >= len(entries):
        return ""
    entry = entries[slot]
    return _read_type(entry.get("type")) if isinstance(entry, Mapping) else ""


def _read_definition_input_type(definition: object, input_name: str) -> str:
    """Read one Comfy node input type from its saved object-info definition."""

    if not isinstance(definition, Mapping):
        return ""
    input_groups = definition.get("input")
    if not isinstance(input_groups, Mapping):
        return ""
    for group in input_groups.values():
        if not isinstance(group, Mapping):
            continue
        entry = group.get(input_name)
        if isinstance(entry, str):
            return _read_type(entry)
        if (
            isinstance(entry, Sequence)
            and not isinstance(entry, (str, bytes))
            and entry
        ):
            return _read_type(entry[0])
    return ""


def _read_definition_output_type(definition: object, slot: int) -> str:
    """Read one Comfy node output type from its saved object-info definition."""

    if not isinstance(definition, Mapping):
        return ""
    outputs = definition.get("output")
    if not isinstance(outputs, Sequence) or isinstance(outputs, (str, bytes)):
        return ""
    if slot < 0 or slot >= len(outputs):
        return ""
    return _read_type(outputs[slot])


def _read_type(value: object) -> str:
    """Return a concrete serialized port type or an empty value."""

    value_string = _read_string(value)
    return value_string if value_string and value_string != "*" else ""


def _read_node_class_type(node: object) -> str:
    """Read an internal class type from a parsed node or serialized record."""

    if isinstance(node, Mapping):
        return _read_string(node.get("class_type"))
    return _read_string(getattr(node, "class_type", ""))


def _read_string(value: object) -> str:
    """Normalize one dynamic persisted string."""

    return value.strip() if isinstance(value, str) else ""
