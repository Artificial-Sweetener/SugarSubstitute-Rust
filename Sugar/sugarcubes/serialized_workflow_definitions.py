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
"""Read, construct and mutate Comfy's embedded subgraph collection in saved workflows."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from .workflow_mutation_errors import CubeGraphMutationError


def workflow_definition_envelope(workflow: Mapping[str, object]) -> object:
    """Capture the saved envelope ahead of caller-specific validation or graph traversal."""
    return workflow.get("definitions")


def envelope_subgraphs(envelope: object) -> object:
    """Read the original collection from any mapping; preserve a missing or malformed value."""
    return envelope.get("subgraphs") if isinstance(envelope, Mapping) else None


def workflow_subgraphs(workflow: Mapping[str, object]) -> object:
    """Read the current saved collection without copying or normalizing its entries."""
    return envelope_subgraphs(workflow_definition_envelope(workflow))


def workflow_definition_fields(subgraphs: list[dict[str, object]]) -> dict[str, object]:
    """Place a newly projected collection at the native serialized workflow path."""
    return {"definitions": {"subgraphs": subgraphs}}


def copy_workflow_subgraph_index(
    workflow: Mapping[str, object],
) -> dict[str, Mapping[str, object]]:
    """Shallow-copy named definitions for export, keeping the last duplicate at its original position."""
    entries = workflow_subgraphs(workflow)
    if not isinstance(entries, Sequence):
        return {}
    result: dict[str, Mapping[str, object]] = {}
    for entry in entries:
        if isinstance(entry, Mapping):
            identifier = entry.get("id")
            if isinstance(identifier, str) and identifier:
                result[identifier] = dict(entry)
    return result


def _mutable_definition_list(value: object) -> list[dict[str, object]]:
    if not isinstance(value, list) or not all(isinstance(item, dict) for item in value):
        raise CubeGraphMutationError("Workflow subgraph definitions are unavailable.")
    return value


def ensure_workflow_subgraphs(workflow: dict[str, object]) -> list[dict[str, object]]:
    """Create missing fields for placement, retaining the native envelope and list identities."""
    envelope = workflow.setdefault("definitions", {})
    if not isinstance(envelope, dict):
        raise CubeGraphMutationError("Workflow definitions are unavailable.")
    return _mutable_definition_list(envelope.setdefault("subgraphs", []))


def require_workflow_subgraphs(workflow: dict[str, object]) -> list[dict[str, object]]:
    """A replacement requires an existing mutable definition list and a dictionary envelope."""
    envelope = workflow_definition_envelope(workflow)
    return _mutable_definition_list(
        envelope.get("subgraphs") if isinstance(envelope, dict) else None
    )


def replace_workflow_subgraphs(
    workflow: dict[str, object], subgraphs: list[dict[str, object]]
) -> None:
    """Replace only the collection on the same validated mutable envelope."""
    envelope = workflow_definition_envelope(workflow)
    if not isinstance(envelope, dict):
        raise CubeGraphMutationError("Workflow definitions are unavailable.")
    envelope["subgraphs"] = subgraphs
