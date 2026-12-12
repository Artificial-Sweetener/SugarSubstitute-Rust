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
"""Materialize explicit workflow-level value relationships without graph edges."""

from __future__ import annotations

from ..cube_model.widget_values import WORKFLOW_WIDGET_VALUES_KEY
from .cube_markers import saved_symbol

from .cube_markers import instance_id as cube_instance_id
from ..cube_model.execution_identity import ExecutionInstances

from collections.abc import Mapping, Sequence
from copy import deepcopy
from dataclasses import dataclass
import logging
import re
from typing import overload

from ..serialized_workflow_definitions import workflow_subgraphs
from .composition_metadata import COMPOSITION_METADATA_KEY, read_composition
from .stable_document_fields import (
    StableDocumentFieldValue,
    read_stable_document_field,
    write_stable_document_field,
)

_EXACT_DIGITS = re.compile(r"-?(?:0|[1-9][0-9]{0,39})")
_logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class StableFieldEndpoint:
    """Address one Cube-owned value by stable workflow and document identities."""

    instance_id: str
    node_symbol: str
    input_name: str


@dataclass(frozen=True)
class _InstanceFields:
    """Hold the interchange document and the concrete widgets used by native execution."""

    document: dict[str, object]
    widgets: Mapping[str, dict[str, object]]


class ComposedValueMaterializer:
    """Apply explicit links and overrides to a detached canonical workflow."""

    @overload
    def materialize(
        self, workflow_value: Mapping[str, object]
    ) -> dict[str, object]: ...

    @overload
    def materialize(self, workflow_value: object) -> object: ...

    def materialize(self, workflow_value: object) -> object:
        """Return a detached graph with recognized value relations projected."""

        if not isinstance(workflow_value, Mapping):
            return workflow_value
        workflow = deepcopy(dict(workflow_value))
        relations = _relations(workflow)
        if not relations:
            return workflow
        documents = _documents_by_instance(workflow)
        ignored = 0
        for relation in relations:
            if not self._apply_relation(relation, documents):
                ignored += 1
        if ignored:
            _logger.warning(
                "Ignored stale or malformed SugarCubes value relations count=%d",
                ignored,
            )
        return workflow

    def _apply_relation(
        self,
        relation: Mapping[str, object],
        documents: Mapping[str, _InstanceFields],
    ) -> bool:
        """Apply one recognized relation while leaving invalid metadata inert."""

        targets = _endpoints(relation.get("targets"))
        if not targets:
            return False
        kind = relation.get("kind")
        if kind == "exact_integer":
            return _restore_exact_integer(relation.get("digits"), targets, documents)
        if kind == "field_link":
            source = _endpoint(relation.get("source"))
            if source is None:
                return False
            resolved = _read_value(documents, source)
            if not resolved.found:
                return False
            value = resolved.value
        elif kind == "global_override" and "value" in relation:
            value = relation["value"]
        else:
            return False
        if any(not _read_value(documents, target).found for target in targets):
            return False
        return all(_write_value(documents, target, value) for target in targets)


def _restore_exact_integer(
    digits: object,
    targets: Sequence[StableFieldEndpoint],
    documents: Mapping[str, _InstanceFields],
) -> bool:
    """Give back the digits of a whole number that a browser could not hold.

    A page keeps numbers as doubles, so a 64-bit seed reaches it rounded. The
    relation records the seed's digits. Each target that still holds exactly
    that rounding receives the whole number; a target the person has since
    changed holds another number and is left alone.
    """

    if not isinstance(digits, str) or not _EXACT_DIGITS.fullmatch(digits):
        return False
    exact = int(digits)
    for target in targets:
        current = _read_value(documents, target)
        value = current.value if current.found else None
        if (
            isinstance(value, (int, float))
            and not isinstance(value, bool)
            and float(value) == float(exact)
        ):
            _write_value(documents, target, exact)
    return True


def restore_exact_prompt_integers(
    workflow: Mapping[str, object],
    prompt: Mapping[str, Mapping[str, object]],
) -> int:
    """Give a lowered prompt the whole numbers its workflow records as digits.

    A Cube that runs from its native graph takes its values from widgets the page
    holds as doubles, so its embedded document is not what executes. The same
    rule as for documents applies to the lowered nodes of the target field: an
    input still holding exactly the rounding of the recorded digits receives the
    whole number, and any other value is left alone.

    Returns:
        How many prompt inputs received their whole number.
    """

    restored = 0
    relations = _relations(workflow)
    instances = ExecutionInstances(
        [
            *(
                identity
                for node in _mapping_records(workflow.get("nodes"))
                if (identity := cube_instance_id(node))
            ),
            *(
                target.instance_id
                for relation in relations
                for target in _endpoints(relation.get("targets"))
            ),
        ]
    )
    for relation in relations:
        digits = relation.get("digits")
        if (
            relation.get("kind") != "exact_integer"
            or not isinstance(digits, str)
            or not _EXACT_DIGITS.fullmatch(digits)
        ):
            continue
        exact = int(digits)
        for target in _endpoints(relation.get("targets")):
            owner = (target.instance_id, target.node_symbol)
            for node_id, node in prompt.items():
                # A node kept as a nested native graph lowers beneath its symbol.
                if instances.locate(node_id) != owner:
                    continue
                inputs = node.get("inputs")
                value = (
                    inputs.get(target.input_name) if isinstance(inputs, dict) else None
                )
                if (
                    isinstance(inputs, dict)
                    and isinstance(value, (int, float))
                    and not isinstance(value, bool)
                    and value != exact
                    and float(value) == float(exact)
                ):
                    inputs[target.input_name] = exact
                    restored += 1
    return restored


def _relations(workflow: Mapping[str, object]) -> tuple[Mapping[str, object], ...]:
    """Return schema-one relation records without rejecting unrelated workflows."""

    extra = workflow.get("extra")
    page = extra.get("sugarcubes_relations") if isinstance(extra, Mapping) else None
    # Live edits already project their effective values onto native widgets.
    # Replaying a legacy link here would resurrect an explicitly unlinked field.
    edited = isinstance(page, Mapping) and page.get("schema") == 1
    composition = read_composition(extra)
    if composition.get("schema_version") != 1:
        return ()
    values = composition.get("value_relations")
    if not isinstance(values, Sequence) or isinstance(values, (str, bytes, bytearray)):
        return ()
    return tuple(
        value
        for value in values
        if isinstance(value, Mapping)
        and (not edited or value.get("kind") == "exact_integer")
    )


def _documents_by_instance(
    workflow: Mapping[str, object],
) -> dict[str, _InstanceFields]:
    """Index mutable embedded documents by stable Cube instance identity."""

    subgraphs = workflow_subgraphs(workflow)
    definitions = {
        str(value.get("id")): value
        for value in _mapping_records(subgraphs)
        if isinstance(value, dict)
    }
    result: dict[str, _InstanceFields] = {}
    for node in _mapping_records(workflow.get("nodes")):
        instance_id = cube_instance_id(node)
        definition = definitions.get(str(node.get("type")))
        extra = definition.get("extra") if isinstance(definition, Mapping) else None
        document = (
            extra.get("sugarcubes_document") if isinstance(extra, Mapping) else None
        )
        if isinstance(instance_id, str) and isinstance(document, dict):
            widgets = (
                {
                    symbol: values
                    for saved in _mapping_records(definition.get("nodes"))
                    if (symbol := saved_symbol(saved))
                    and isinstance(
                        (values := saved.get(WORKFLOW_WIDGET_VALUES_KEY)), dict
                    )
                }
                if isinstance(definition, Mapping)
                else {}
            )
            result[instance_id] = _InstanceFields(document, widgets)
    return result


def _endpoint(value: object) -> StableFieldEndpoint | None:
    """Parse one stable endpoint without coercing ambiguous identities."""

    if not isinstance(value, Mapping):
        return None
    parts = tuple(
        value.get(key) for key in ("instance_id", "node_symbol", "input_name")
    )
    if not all(isinstance(part, str) and part.strip() for part in parts):
        return None
    return StableFieldEndpoint(*(str(part).strip() for part in parts))


def _endpoints(value: object) -> tuple[StableFieldEndpoint, ...]:
    """Parse a non-empty endpoint sequence or return no usable targets."""

    if not isinstance(value, Sequence) or isinstance(value, (str, bytes, bytearray)):
        return ()
    endpoints = tuple(_endpoint(item) for item in value)
    if not endpoints or any(endpoint is None for endpoint in endpoints):
        return ()
    return tuple(endpoint for endpoint in endpoints if endpoint is not None)


def _read_value(
    documents: Mapping[str, _InstanceFields],
    endpoint: StableFieldEndpoint,
) -> StableDocumentFieldValue:
    """Read one authoritative instance input by stable field identity."""

    document = documents.get(endpoint.instance_id)
    if document is None:
        return StableDocumentFieldValue(False)
    return read_stable_document_field(
        document.document,
        endpoint.node_symbol,
        endpoint.input_name,
    )


def _write_value(
    documents: Mapping[str, _InstanceFields],
    endpoint: StableFieldEndpoint,
    value: object,
) -> bool:
    """Write one detached execution input without changing authored presets."""

    instance = documents[endpoint.instance_id]
    written = write_stable_document_field(
        instance.document,
        endpoint.node_symbol,
        endpoint.input_name,
        value,
    )
    widgets = instance.widgets.get(endpoint.node_symbol)
    if written and widgets is not None and endpoint.input_name in widgets:
        widgets[endpoint.input_name] = deepcopy(value)
    return written


def _mapping_records(value: object) -> tuple[Mapping[str, object], ...]:
    """Return mapping entries from one JSON-like array."""

    if not isinstance(value, Sequence) or isinstance(value, (str, bytes, bytearray)):
        return ()
    return tuple(item for item in value if isinstance(item, Mapping))


__all__ = [
    "COMPOSITION_METADATA_KEY",
    "ComposedValueMaterializer",
    "StableFieldEndpoint",
    "restore_exact_prompt_integers",
]
