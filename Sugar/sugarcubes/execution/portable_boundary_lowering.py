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
#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
"""Project portable Cube boundaries onto lowered execution endpoints."""

from __future__ import annotations

from ..cube_model.execution_identity import execution_node_id

from collections.abc import Mapping, Sequence

from ..cube_model import CubeDocument
from ..cube_model.boundary_types import BoundaryTypeLookup
from .errors import CubeLoweringError
from .lowering_values import (
    connection,
    input_targets,
    output_endpoint,
)
from .models import BoundaryBinding


def document_boundary_ports(
    document: CubeDocument,
) -> tuple[tuple[dict[str, str], ...], tuple[dict[str, str], ...]]:
    """Project exact stable Cube boundaries into native Comfy socket records."""

    bindings = describe_document_bindings("@socket-contract", document)
    inputs_by_name = {
        binding.binding: binding.value_type or "*"
        for binding in bindings
        if binding.direction == "input"
    }
    outputs_by_name = {
        binding.binding: binding.value_type or "*"
        for binding in bindings
        if binding.direction == "output"
    }
    inputs = tuple(
        {"name": name, "type": inputs_by_name.get(name, "*")}
        for name in document.implementation.inputs
    )
    outputs = tuple(
        {"name": name, "type": outputs_by_name.get(name, "*")}
        for name in document.implementation.outputs
    )
    return inputs, outputs


def describe_document_bindings(
    instance_id: str,
    document: CubeDocument,
    *,
    prompt: Mapping[str, Mapping[str, object]] | None = None,
    resolved_outputs: Mapping[tuple[str, int], object] | None = None,
) -> tuple[BoundaryBinding, ...]:
    """Describe canonical boundaries and concrete active endpoints when available."""

    active = prompt or {}
    outputs = resolved_outputs or {}
    result: list[BoundaryBinding] = []
    implementation = document.implementation
    types = BoundaryTypeLookup(
        implementation.nodes, implementation.definitions, implementation.subgraphs
    )
    for binding, value in document.implementation.inputs.items():
        targets = [
            (execution_node_id(instance_id, symbol), input_name)
            for symbol, input_name in input_targets(value)
        ]
        concrete = [target for target in targets if target[0] in active]
        concrete.extend(_marker_targets(active, binding))
        selected: Sequence[tuple[str, str | None]] = sorted(set(concrete)) or [
            (node_id, input_name if prompt is None else None)
            for node_id, input_name in targets
        ]
        candidates = {types.input_type(*target) for target in input_targets(value)} - {
            ""
        }
        value_type = next(iter(candidates)) if len(candidates) == 1 else ""
        result.extend(
            BoundaryBinding(
                instance_id=instance_id,
                binding=binding,
                direction="input",
                node_id=node_id,
                input_name=input_name,
                value_type=value_type,
            )
            for node_id, input_name in selected
        )
    for binding, value in document.implementation.outputs.items():
        endpoint = output_endpoint(value)
        if endpoint is None:
            raise CubeLoweringError(
                "execution.lowering.invalid_output_binding",
                f"Cube output binding '{binding}' has no valid source endpoint.",
                path=f"$.implementation.outputs.{binding}",
            )
        resolved_connection = connection(outputs.get(endpoint))
        node_id, output_index = (
            resolved_connection
            if resolved_connection is not None
            else (execution_node_id(instance_id, endpoint[0]), endpoint[1])
        )
        result.append(
            BoundaryBinding(
                instance_id=instance_id,
                binding=binding,
                direction="output",
                node_id=node_id,
                output_index=output_index,
                value_type=types.output_type(*endpoint),
            )
        )
    return tuple(result)


def _marker_targets(
    prompt: Mapping[str, Mapping[str, object]], binding: str
) -> list[tuple[str, str]]:
    """Find flattened native inputs that retain one canonical binding marker."""

    marker = ["@binding", binding]
    return [
        (node_id, str(name))
        for node_id, node in prompt.items()
        for inputs in (node.get("inputs"),)
        if isinstance(inputs, Mapping)
        for name, value in inputs.items()
        if value == marker
    ]
