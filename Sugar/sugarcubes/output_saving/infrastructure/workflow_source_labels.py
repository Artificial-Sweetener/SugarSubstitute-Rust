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
"""Read the saved source facts used by canvas and managed filename policy."""

from __future__ import annotations

from collections.abc import Mapping

from ...serialized_workflow_definitions import copy_workflow_subgraph_index
from ..domain.source_preferences import SourceSavingPreference


class WorkflowSourceLabels:
    """Resolve exact instance paths while indexing each saved graph only once."""

    def __init__(self, workflow: object) -> None:
        self._root = _record(workflow)
        self._definitions = copy_workflow_subgraph_index(self._root)
        self._nodes: dict[int, dict[str, Mapping[str, object]]] = {}

    def ordinary(
        self,
        path: str,
        preference: SourceSavingPreference | None,
        queued_title: object,
        class_type: str,
    ) -> tuple[str, bool]:
        """Project a managed source from stored choices and the node that authored it."""
        node, nested = self._source(path)
        properties = _record(node.get("properties"))
        enabled = (
            preference.enabled
            if preference is not None
            else properties.get("sugarcubes_save_outputs") is not False
        )
        label = (
            preference.label
            if preference is not None
            else _caption(properties.get("sugarcubes_output_label"))
        )
        return (
            label
            or _caption(node.get("title") if node else queued_title)
            or _caption(nested.get("name"))
            or _caption(node.get("type"))
            or _caption(class_type)
            or "Output",
            enabled,
        )

    def cube(
        self, path: str, slot: int, label: str, output_count: int, queued_port: object
    ) -> str:
        """Caption the public port while keeping the filename template's Cube alias distinct."""
        node, nested = self._source(path)
        title = (
            _caption(node.get("title"))
            or _caption(nested.get("name"))
            or _caption(node.get("type"))
            or label
            or "Output"
        )
        metadata = _record(_record(node.get("properties")).get("sugarcubes_cube"))
        model = _caption(metadata.get("target_model"))
        prefix = model + "/"
        if (
            model
            and len(title) > len(prefix)
            and title[: len(prefix)].lower() == prefix.lower()
        ):
            title = title[len(prefix) :].strip()
        outputs = nested.get("outputs")
        if isinstance(outputs, list) and slot < len(outputs):
            port = _caption(_record(outputs[slot]).get("name"))
            output_count = len(outputs)
        else:
            port = _caption(queued_port)
        return (
            f"{title} · {port or f'Output {slot + 1}'}" if output_count > 1 else title
        )

    def _source(self, path: str) -> tuple[Mapping[str, object], Mapping[str, object]]:
        """Walk by qualified node path and stop at a missing or cyclic definition."""
        segments = path.split(":")
        if len(segments) > 33:
            return {}, {}
        graph = self._root
        ancestors: set[int] = set()
        for position, segment in enumerate(segments):
            if id(graph) in ancestors:
                break
            ancestors.add(id(graph))
            graph_id = id(graph)
            if graph_id not in self._nodes:
                self._nodes[graph_id] = _nodes(graph.get("nodes"))
            node = self._nodes[graph_id].get(segment)
            if node is None:
                break
            nested = node.get("subgraph")
            kind = node.get("type")
            graph = (
                _record(nested)
                if isinstance(nested, Mapping)
                else self._definitions.get(kind, {}) if isinstance(kind, str) else {}
            )
            if position == len(segments) - 1:
                return node, graph
        return {}, {}


def _record(value: object) -> Mapping[str, object]:
    """Accept a saved object without borrowing any mutable runtime node handles."""
    return value if isinstance(value, Mapping) else {}


def _nodes(value: object) -> dict[str, Mapping[str, object]]:
    """Index the same local IDs as the page's serialized workflow source projection."""
    result: dict[str, Mapping[str, object]] = {}
    if isinstance(value, list):
        for item in value:
            node = _record(item)
            identity = node.get("id")
            if (
                isinstance(identity, int)
                and not isinstance(identity, bool)
                and 0 <= identity <= 2**53 - 1
            ):
                result.setdefault(str(identity), node)
            elif (
                isinstance(identity, str)
                and 0 < len(identity) <= 4096
                and ":" not in identity
            ):
                result.setdefault(identity, node)
    return result


def _caption(value: object) -> str:
    """Use bounded literal host text in projected labels."""
    return value.strip()[:4096] if isinstance(value, str) else ""
