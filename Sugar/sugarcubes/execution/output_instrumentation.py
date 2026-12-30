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
"""Inject stable prompt-only sinks for every exported Cube output."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from copy import deepcopy
from dataclasses import dataclass

from ..comfy.node_execution_mode import INACTIVE_MODES
from ..workflow import CanonicalWorkflow
from ..workflow.cube_outputs import CubeOutputChoices
from .errors import CubeInstrumentationError
from .models import (
    ApiPrompt,
    BoundaryBinding,
    CubeOutputIdentity,
    CubeTopology,
    ExecutionNodeOwner,
)

_EXECUTION_PREFIX = "__sugarcubes_cube_output__"


def is_instrumented_cube_output(node_id: str) -> bool:
    """Identify the prompt-only public-output namespace separately from authored legacy markers."""
    return node_id.startswith(f"{_EXECUTION_PREFIX}:")


def instrumented_cube_output_position(node_id: str) -> tuple[str, int] | None:
    """Read the authored path and port index carried by a generated output identity."""
    if not is_instrumented_cube_output(node_id):
        return None
    path, separator, slot = node_id[len(_EXECUTION_PREFIX) + 1 :].rpartition(":")
    if (
        not separator
        or not path
        or len(slot) > 16
        or not slot.isascii()
        or not slot.isdigit()
    ):
        return None
    return path, int(slot)


@dataclass(frozen=True)
class InstrumentedPrompt:
    """Carry a prompt, complete ownership, and stable output identities."""

    prompt: ApiPrompt
    node_owners: Mapping[str, ExecutionNodeOwner]
    output_identities: tuple[CubeOutputIdentity, ...]


class CubeOutputInstrumenter:
    """Own output sink construction independently of presentation code."""

    def instrument(
        self,
        prompt: ApiPrompt,
        *,
        node_owners: Mapping[str, ExecutionNodeOwner],
        boundary_bindings: tuple[BoundaryBinding, ...],
        workflow: CanonicalWorkflow,
        topology: CubeTopology,
    ) -> InstrumentedPrompt:
        """Add one non-persisted sink for each active public Cube output."""

        result = deepcopy(prompt)
        owners = dict(node_owners)
        output_bindings = {
            (binding.instance_id, binding.binding): binding
            for binding in boundary_bindings
            if binding.direction == "output"
        }
        definitions = workflow.definition_index()
        identities: list[CubeOutputIdentity] = []
        for instance_id in topology.topological_order:
            instance = topology.instances[instance_id]
            choices = CubeOutputChoices.from_node(instance.payload)
            if instance.execution_mode in INACTIVE_MODES or not choices.publish:
                # Removing only the sink lets Comfy demand decodes still used by graph links.
                continue
            embedded = definitions[instance.definition_id]
            output_names = _document_output_names(
                embedded.document
            ) or _native_output_names(instance.payload)
            for output_slot, binding_name in enumerate(output_names):
                binding = output_bindings.get((instance_id, binding_name))
                if binding is None:
                    raise CubeInstrumentationError(
                        "execution.instrumentation.missing_output_binding",
                        f"Cube '{instance_id}' output '{binding_name}' has no lowered source.",
                        instance_id=instance_id,
                    )
                if binding.passed_input is not None:
                    # Like a bypassed Cube, it made nothing of its own to show.
                    continue
                if binding.output_index is not None and binding.node_id not in result:
                    raise CubeInstrumentationError(
                        "execution.instrumentation.missing_output_node",
                        f"Cube '{instance_id}' output source '{binding.node_id}' is absent.",
                        instance_id=instance_id,
                    )
                execution_id = f"{_EXECUTION_PREFIX}:{instance.node_id}:{output_slot}"
                if execution_id in result:
                    raise CubeInstrumentationError(
                        "execution.instrumentation.identity_collision",
                        f"Cube output execution id '{execution_id}' collides with a prompt node.",
                        instance_id=instance_id,
                    )
                result[execution_id] = {
                    "class_type": "SugarCubes.CubeOutput",
                    "inputs": {
                        # ComfyUI names a Cube whose output nothing inside it feeds.
                        **(
                            {"value": [binding.node_id, binding.output_index]}
                            if binding.output_index is not None
                            else {}
                        ),
                        "cube_id": instance.cube_id,
                        "default_alias": embedded.default_alias,
                        "instance_alias": instance.instance_alias,
                        "instance_id": instance.instance_id,
                        "save_outputs": choices.save,
                    },
                    "_meta": {"title": binding_name},
                }
                owners[execution_id] = ExecutionNodeOwner(instance_id)
                identities.append(
                    CubeOutputIdentity(
                        execution_id=execution_id,
                        instance_id=instance_id,
                        instance_alias=instance.instance_alias,
                        binding=binding_name,
                        root_node_id=instance.node_id,
                        output_slot=output_slot,
                    )
                )
        return InstrumentedPrompt(result, owners, tuple(identities))


def _document_output_names(document: Mapping[str, object] | None) -> tuple[str, ...]:
    """Read author-declared output order from the portable Cube document."""

    if document is None:
        return ()
    implementation = document.get("implementation")
    if not isinstance(implementation, Mapping):
        return ()
    outputs = implementation.get("outputs")
    if not isinstance(outputs, Mapping):
        return ()
    return tuple(str(name) for name in outputs)


def _native_output_names(instance: Mapping[str, object]) -> tuple[str, ...]:
    """Recover saved host output order when no portable document is present."""

    outputs = instance.get("outputs")
    if not isinstance(outputs, Sequence) or isinstance(
        outputs, (str, bytes, bytearray)
    ):
        return ()
    names: list[str] = []
    for entry in outputs:
        if not isinstance(entry, Mapping):
            return ()
        name = entry.get("name")
        if not isinstance(name, str) or not name.strip():
            return ()
        names.append(name.strip())
    return tuple(names)
