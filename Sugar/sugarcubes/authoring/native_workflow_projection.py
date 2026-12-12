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
"""Project native authoring plans into executable embedded-Cube workflows."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from copy import deepcopy

from ..serialized_workflow_definitions import workflow_definition_fields
from ..comfy.node_execution_mode import activation_fields
from ..cube_model import CubeDocument
from ..execution.portable_boundary_lowering import document_boundary_ports
from ..workflow.composition_metadata import composition_entry
from ..workflow_node_pack import current_workflow_node_pack
from .native_workflow_models import NativeWorkflowImportPlan
from .workflow_script_state import script_state_metadata
from ..workflow_cube_placement import chain_position_after

_CUBE_WIDTH = 320.0
_CUBE_HEIGHT = 200.0


class NativeWorkflowProjectionError(ValueError):
    """Reject an authoring plan that cannot form one canonical workflow."""


def project_native_workflow_plan(
    plan: NativeWorkflowImportPlan,
) -> dict[str, object]:
    """Build a self-contained workflow using each prepared Cube document."""

    nodes: list[dict[str, object]] = []
    node_pack_properties = current_workflow_node_pack().node_properties()
    definitions: list[dict[str, object]] = []
    unsaved = frozenset(plan.script_state.unsaved_output_instance_ids)
    unpublished = frozenset(plan.script_state.unpublished_output_instance_ids)
    instances: dict[str, tuple[int, list[str], list[str]]] = {}
    left = 0.0
    for index, instance in enumerate(plan.instances, start=1):
        document = _mapping(instance.payload.get("document"), "instance document")
        cube_document = CubeDocument.from_dict(document)
        input_ports, output_ports = document_boundary_ports(cube_document)
        input_names = [item["name"] for item in input_ports]
        output_names = [item["name"] for item in output_ports]
        cube_id = _text(document.get("cube_id"), "cube_id")
        version = _text(document.get("version"), "version")
        definition_id = f"sugarcubes-plan-definition-{index}"
        identity = {
            "cube_id": cube_id,
            "cube_version": version,
            "default_alias": instance.alias,
        }
        nodes.append(
            {
                "id": index,
                "type": definition_id,
                **activation_fields(instance.bypassed),
                "pos": [left, 0.0],
                "size": [_CUBE_WIDTH, _CUBE_HEIGHT],
                "inputs": deepcopy(list(input_ports)),
                "outputs": deepcopy(list(output_ports)),
                "properties": {
                    **node_pack_properties,
                    "sugarcubes_kind": "cube",
                    "sugarcubes_cube": {
                        **identity,
                        "instance_id": instance.instance_id,
                        "instance_alias": instance.alias,
                    },
                    **(
                        {"sugarcubes_publish_outputs": False}
                        if instance.instance_id in unpublished
                        else {}
                    ),
                    **(
                        {"sugarcubes_save_outputs": False}
                        if instance.instance_id in unsaved
                        else {}
                    ),
                },
            }
        )
        left = chain_position_after(left, _CUBE_WIDTH)
        definitions.append(
            {
                "id": definition_id,
                "name": instance.alias,
                "nodes": [],
                "links": [],
                "inputs": deepcopy(list(input_ports)),
                "outputs": deepcopy(list(output_ports)),
                "extra": {
                    "sugarcubes_kind": "cube",
                    "sugarcubes_cube": identity,
                    "sugarcubes_document": deepcopy(document),
                },
            }
        )
        if instance.instance_id in instances:
            raise NativeWorkflowProjectionError(
                f"Duplicate instance id '{instance.instance_id}'"
            )
        instances[instance.instance_id] = (index, input_names, output_names)

    links: list[list[object]] = []
    for link_id, connection in enumerate(plan.connections, start=1):
        source = instances.get(connection.source_instance_id)
        target = instances.get(connection.target_instance_id)
        if source is None or target is None:
            raise NativeWorkflowProjectionError(
                "Connection references an unknown Cube instance"
            )
        source_slot = _unique_slot(source[2], connection.source_binding, "output")
        target_slot = _unique_slot(target[1], connection.target_binding, "input")
        links.append([link_id, source[0], source_slot, target[0], target_slot, "*"])
    return {
        "version": 0.4,
        "nodes": nodes,
        "links": links,
        **workflow_definition_fields(definitions),
        "extra": native_workflow_extra(plan),
    }


def native_workflow_extra(plan: NativeWorkflowImportPlan) -> dict[str, object]:
    """Project the script state shared by interactive imports and serialized workflows."""

    return {
        "sugarcubes_authoring_semantic_hash": plan.semantic_hash,
        **composition_entry(
            {
                "field_annotations": [
                    {
                        "annotation_id": (
                            f"{annotation.namespace}:{annotation.instance_id}:"
                            f"{annotation.node_symbol}:{annotation.input_name}"
                        ),
                        "namespace": annotation.namespace,
                        "endpoint": {
                            "instance_id": annotation.instance_id,
                            "node_symbol": annotation.node_symbol,
                            "input_name": annotation.input_name,
                        },
                        "payload": deepcopy(dict(annotation.payload)),
                    }
                    for annotation in plan.field_annotations
                ],
                **script_state_metadata(plan.script_state),
            }
        ),
    }


def _unique_slot(names: Sequence[str], name: str, direction: str) -> int:
    """Resolve one exact public boundary without suffix or position guessing."""

    matches = [index for index, candidate in enumerate(names) if candidate == name]
    if len(matches) != 1:
        raise NativeWorkflowProjectionError(
            f"Cube exposes no unique {direction} boundary '{name}'"
        )
    return matches[0]


def _mapping(value: object, label: str) -> Mapping[str, object]:
    """Require one string-keyed serialized object."""

    if not isinstance(value, Mapping) or not all(isinstance(key, str) for key in value):
        raise NativeWorkflowProjectionError(f"{label} must be an object")
    return value


def _text(value: object, label: str) -> str:
    """Require one nonempty identity field."""

    if not isinstance(value, str) or not value.strip():
        raise NativeWorkflowProjectionError(f"{label} is required")
    return value.strip()
