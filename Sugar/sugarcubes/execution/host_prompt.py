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
"""Read the prompt ComfyUI built for the page that queues a run.

ComfyUI alone knows what the nodes outside every Cube execute: which of them exist only on the
page, what a bypassed or muted node passes on, what a subgraph contains and which inputs stay
open. A run from the page therefore takes those nodes, and what they feed into its Cubes, from
ComfyUI's own prompt. The Cubes themselves are lowered from the workflow, following ComfyUI past
the nodes in them that exist only on the page.
"""

from __future__ import annotations

from collections.abc import Mapping, MutableMapping, Sequence
from copy import deepcopy
from dataclasses import replace

from ..cube_model.execution_identity import execution_node_id
from ..workflow import CanonicalWorkflow
from ..workflow.cube_markers import saved_symbol
from .boundary_lowering import boundary_marker_names
from .errors import CubeLoweringError
from .lowering_values import connection, identifier
from .models import ApiPrompt, NodeOwner
from .prepared_input_values import PreparedInputAsset

NodeIndex = Mapping[str, Mapping[str, object]]


class HostPrompt:
    """Name one page's prompt in the execution ids its Cubes are lowered to."""

    def __init__(
        self,
        nodes: Mapping[str, Mapping[str, object]],
        workflow: CanonicalWorkflow,
    ) -> None:
        """Bind ComfyUI's nodes to the Cubes of the same workflow."""

        self._nodes = nodes
        definitions = workflow.definition_index()
        self._cubes = {
            instance.node_id: _CubePaths(
                instance.instance_id,
                definitions[instance.definition_id].payload,
                definitions[instance.definition_id].native_subgraphs,
            )
            for instance in workflow.instances
        }
        self._cube_paths = {
            self._execution_id(path): path
            for path in nodes
            if self._cube(path) is not None
        }

    def runs(self, node_id: str) -> bool:
        """Return whether ComfyUI runs an active Cube node, which else exists only on the page."""

        return node_id in self._cube_paths

    def passed(self, node_id: str, name: str) -> object:
        """Return what ComfyUI passes to one input of a Cube node it runs."""

        return self._value(_inputs(self._nodes[self._cube_paths[node_id]]).get(name))

    def add_loose_nodes(
        self,
        prompt: MutableMapping[str, dict[str, object]],
        owners: MutableMapping[str, NodeOwner],
        definitions: MutableMapping[str, Mapping[str, object]],
    ) -> None:
        """Take every node outside the Cubes exactly as ComfyUI would run it."""

        for path, node in self._nodes.items():
            if self._cube(path) is not None:
                continue
            loose = deepcopy(dict(node))
            loose["inputs"] = {
                name: self._value(value) for name, value in _inputs(node).items()
            }
            prompt[path] = loose
            owners[path] = NodeOwner(None)
            definitions[path] = {}

    def connect_cubes(self, prompt: ApiPrompt) -> None:
        """Give each public Cube input still open the value ComfyUI passes to it."""

        for node_id, path in self._cube_paths.items():
            lowered = prompt.get(node_id)
            inputs = lowered.get("inputs") if lowered is not None else None
            if not isinstance(inputs, MutableMapping):
                continue
            passed = _inputs(self._nodes[path])
            for name in boundary_marker_names(inputs):
                if name in passed:
                    inputs[name] = self._value(passed[name])

    def name_loaders(
        self, assets: tuple[PreparedInputAsset, ...]
    ) -> tuple[PreparedInputAsset, ...]:
        """Address each captured loader as the run does, so two Cubes can load the same file."""

        return tuple(
            replace(asset, node_path=self._execution_id(asset.node_path))
            for asset in assets
        )

    def node_paths(self) -> dict[str, str]:
        """Index ComfyUI's own path of every Cube node by its execution id."""

        return dict(self._cube_paths)

    def _value(self, value: object) -> object:
        """Copy one input, naming a linked Cube node as the lowered Cube does."""

        source = connection(value)
        if source is None:
            return deepcopy(value)
        return [self._execution_id(source[0]), source[1]]

    def _execution_id(self, path: str) -> str:
        """Return the execution id of a node by the path ComfyUI gives it."""

        cube = self._cube(path)
        return path if cube is None else cube.execution_id(path)

    def _cube(self, path: str) -> _CubePaths | None:
        """Return the Cube a path runs through, if any."""

        return self._cubes.get(path.split(":", 1)[0])


class _CubePaths:
    """Translate ComfyUI's paths below one Cube into its execution ids."""

    def __init__(
        self,
        instance_id: str,
        definition: Mapping[str, object],
        subgraphs: Sequence[Mapping[str, object]],
    ) -> None:
        self._instance_id = instance_id
        self._nodes = _node_index(definition)
        self._subgraphs = {
            str(subgraph.get("id")): _node_index(subgraph) for subgraph in subgraphs
        }

    def execution_id(self, path: str) -> str:
        """Follow the saved nodes along a path and append each one's symbol."""

        result = self._instance_id
        nodes: NodeIndex = self._nodes
        for node_id in path.split(":")[1:]:
            node = nodes.get(node_id)
            if node is None:
                raise CubeLoweringError(
                    "execution.lowering.unknown_host_node",
                    f"ComfyUI's prompt names node '{path}', which its Cube does not hold.",
                )
            result = execution_node_id(result, saved_symbol(node, node_id))
            nodes = self._subgraphs.get(str(node.get("type")), {})
        return result


def _node_index(graph: Mapping[str, object]) -> dict[str, Mapping[str, object]]:
    """Index a saved graph's nodes by the id ComfyUI writes into its paths."""

    values = graph.get("nodes")
    if not isinstance(values, Sequence) or isinstance(values, (str, bytes, bytearray)):
        return {}
    return {
        node_id: node
        for node in values
        if isinstance(node, Mapping)
        if (node_id := identifier(node.get("id"))) is not None
    }


def _inputs(node: Mapping[str, object]) -> dict[str, object]:
    """Return one prompt node's named inputs."""

    values = node.get("inputs")
    return (
        {str(name): value for name, value in values.items()}
        if isinstance(values, Mapping)
        else {}
    )


__all__ = ["HostPrompt"]
