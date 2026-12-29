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
"""Normalize saved Cube state while preserving native workflow-only drafts."""

from __future__ import annotations

from ..workflow.cube_markers import saved_symbol

from ..workflow.cube_markers import is_cube_node

from collections.abc import Mapping, Sequence
from copy import deepcopy
from typing import Protocol

from ..serialized_workflow_definitions import workflow_subgraphs
from ..cube_model import CubeDocument
from ..cube_model.merge import materialize_nodes
from ..cube_model.native_subgraph_defaults import (
    NativeSubgraphDefaultError,
    native_surface_widget_defaults,
)
from ..cube_model.picker_fields import widget_input_names
from ..cube_model.widget_values import (
    WORKFLOW_WIDGET_VALUES_KEY,
    serialized_widget_names,
)
from ..execution.portable_boundary_lowering import document_boundary_ports
from ..workflow import (
    CanonicalWorkflow,
    EmbeddedCubeDefinition,
    ComposedValueMaterializer,
    read_canonical_workflow,
)
from .legacy_workflow_values import (
    LegacyWorkflowImportError,
    reconcile_saved_node_values,
    surface_widget_names,
)


class ExactCubeDocumentResolver(Protocol):
    """Resolve legacy definitions that do not embed their exact document."""

    def resolve(self, cube_id: str, version_pin: str | None) -> CubeDocument:
        """Return the exact requested Cube document or raise a value error."""


class NativeWorkflowNormalizationError(ValueError):
    """Reject native Cube state that cannot be normalized without guessing."""


class NativeWorkflowNormalizer:
    """Attach name-addressed values while preserving workflow definition truth."""

    def __init__(self, resolver: ExactCubeDocumentResolver | None) -> None:
        """Bind catalog fallback for legacy definitions without embedded content."""

        self._resolver = resolver

    def normalize(self, workflow_value: object) -> dict[str, object]:
        """Return a complete detached graph preserving all original graph data."""

        workflow = read_canonical_workflow(workflow_value)
        normalized = deepcopy(dict(workflow.payload))
        definitions = _definition_index(normalized)
        documents_by_definition: dict[str, CubeDocument] = {}
        for definition in workflow.definitions:
            if definition.is_draft:
                continue
            target = definitions.get(definition.definition_id)
            if target is None:
                continue
            if definition.document is None and self._resolver is None:
                continue
            document = self._exact_document(definition)
            reconciled = _reconcile_definition(
                target,
                document,
                embedded=definition.document is not None,
                native_subgraphs=definitions,
            )
            extra = target.setdefault("extra", {})
            if not isinstance(extra, dict):
                raise NativeWorkflowNormalizationError(
                    f"Cube definition '{definition.definition_id}' has invalid extra data."
                )
            extra["sugarcubes_document"] = reconciled.to_dict()
            definition_id = definition.definition_id
            documents_by_definition[definition_id] = reconciled
            inputs, outputs = document_boundary_ports(reconciled)
            target["inputs"] = deepcopy(list(inputs))
            target["outputs"] = deepcopy(list(outputs))
        _reconcile_instance_boundaries(normalized, documents_by_definition)
        return normalized

    def _exact_document(self, definition: EmbeddedCubeDefinition) -> CubeDocument:
        """Use embedded authority, falling back only for legacy references."""

        embedded = definition.document
        if isinstance(embedded, Mapping):
            return CubeDocument.from_dict(embedded)
        assert self._resolver is not None
        cube_id = definition.cube_id
        cube_version = definition.cube_version
        try:
            return self._resolver.resolve(cube_id, cube_version)
        except ValueError as error:
            raise NativeWorkflowNormalizationError(
                f"Cube '{cube_id}' version '{cube_version}' cannot be normalized: {error}"
            ) from error


def _reconcile_definition(
    native_definition: dict[str, object],
    exact_document: CubeDocument,
    *,
    embedded: bool,
    native_subgraphs: Mapping[str, Mapping[str, object]],
) -> CubeDocument:
    """Reconcile saved native nodes into exact portable and name-addressed state."""

    payload = exact_document.to_dict()
    implementation = payload.get("implementation")
    if not isinstance(implementation, dict):
        raise NativeWorkflowNormalizationError("Exact Cube implementation is invalid.")
    # Embedded nodes already carry instance edits and opaque host metadata.
    # Only a catalog template still needs its authored flavor applied.
    runtime_nodes = (
        deepcopy(exact_document.implementation.nodes)
        if embedded
        else materialize_nodes(exact_document)
    )
    definitions = exact_document.implementation.definitions
    exact_subgraphs = _record_index(implementation.get("subgraphs"))
    widget_names = surface_widget_names(payload)
    for saved_node in _records(native_definition.get("nodes")):
        symbol = saved_symbol(saved_node)
        if not symbol:
            continue
        target = runtime_nodes.get(symbol)
        if not isinstance(target, dict):
            raise NativeWorkflowNormalizationError(
                f"Exact Cube has no node symbol '{symbol}'."
            )
        versioned_names = widget_names.get(symbol)
        if versioned_names is None:
            target_class_type = target.get("class_type")
            target_definition = (
                definitions.get(target_class_type)
                if isinstance(target_class_type, str)
                else None
            )
            versioned_names = (
                widget_input_names(target_definition)
                if isinstance(target_definition, Mapping)
                else None
            )
        try:
            values = reconcile_saved_node_values(
                saved_node,
                target,
                definitions,
                native_subgraphs,
                exact_subgraphs,
                versioned_names,
            )
        except LegacyWorkflowImportError as error:
            raise NativeWorkflowNormalizationError(str(error)) from error
        if isinstance(saved_node, dict):
            saved_node[WORKFLOW_WIDGET_VALUES_KEY] = deepcopy(values)
        inputs = target.setdefault("inputs", {})
        if not isinstance(inputs, dict):
            raise NativeWorkflowNormalizationError(
                f"Exact Cube node '{symbol}' has invalid inputs."
            )
        inputs.update(deepcopy(values))
    implementation["nodes"] = runtime_nodes
    return CubeDocument.from_dict(payload)


def read_library_workflow(value: object) -> CanonicalWorkflow:
    """Hash and publish the same detached live values without consulting installed Cubes."""

    normalized = NativeWorkflowNormalizer(None).normalize(value)
    return read_canonical_workflow(ComposedValueMaterializer().materialize(normalized))


def _definition_index(
    workflow: Mapping[str, object],
) -> dict[str, dict[str, object]]:
    """Index mutable native subgraph definitions by stable identifier."""

    values = workflow_subgraphs(workflow)
    return {
        str(value["id"]): value
        for value in _records(values)
        if isinstance(value, dict)
        and isinstance(value.get("id"), str | int)
        and not isinstance(value.get("id"), bool)
    }


def _reconcile_instance_boundaries(
    workflow: dict[str, object],
    documents_by_definition: Mapping[str, CubeDocument],
) -> None:
    """Restore exact public sockets, and name the Cube nodes' own field values by them."""

    for node in _records(workflow.get("nodes")):
        if not isinstance(node, dict):
            continue
        if not is_cube_node(node):
            continue
        definition_id = node.get("type")
        document = (
            documents_by_definition.get(str(definition_id))
            if isinstance(definition_id, str | int)
            and not isinstance(definition_id, bool)
            else None
        )
        if document is None:
            continue
        inputs, outputs = document_boundary_ports(document)
        fields = _own_field_values(node)
        if fields:
            node[WORKFLOW_WIDGET_VALUES_KEY] = {
                port["name"]: fields[slot]
                for slot, port in enumerate(inputs)
                if slot in fields
            }
        node["inputs"] = deepcopy(list(inputs))
        node["outputs"] = deepcopy(list(outputs))


def _own_field_values(node: Mapping[str, object]) -> dict[int, object]:
    """Index the saved values of a Cube node's own fields by input slot."""

    inputs = _records(node.get("inputs"))
    try:
        values = native_surface_widget_defaults(
            node,
            {
                "input": {
                    "required": {
                        str(entry.get("name")): [entry.get("type")] for entry in inputs
                    }
                }
            },
            serialized_widget_names(node),
        )
    except NativeSubgraphDefaultError:
        # An unnamed value list of another Cube version says nothing about these fields.
        return {}
    return {
        slot: values[name]
        for slot, entry in enumerate(inputs)
        for name in serialized_widget_names({"inputs": [entry]})
        if name in values
    }


def _record_index(value: object) -> dict[str, Mapping[str, object]]:
    """Index immutable records by graph identifier."""

    return {
        str(item["id"]): item
        for item in _records(value)
        if isinstance(item.get("id"), str | int)
        and not isinstance(item.get("id"), bool)
    }


def _records(value: object) -> list[Mapping[str, object]]:
    """Return mapping entries from one untrusted serialized sequence."""

    if not isinstance(value, Sequence) or isinstance(value, (str, bytes, bytearray)):
        return []
    return [item for item in value if isinstance(item, Mapping)]


__all__ = [
    "read_library_workflow",
    "ExactCubeDocumentResolver",
    "NativeWorkflowNormalizationError",
    "NativeWorkflowNormalizer",
]
