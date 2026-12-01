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
"""Protect the native serialized definitions consumed by export, inspection and graph mutation."""

from __future__ import annotations

from collections import UserDict
from types import MappingProxyType

import pytest

from sugarcubes.serialized_workflow_definitions import (
    copy_workflow_subgraph_index,
    ensure_workflow_subgraphs,
    replace_workflow_subgraphs,
    require_workflow_subgraphs,
    workflow_definition_fields,
    workflow_subgraphs,
)
from sugarcubes.workflow_mutation_errors import CubeGraphMutationError


def test_export_preserves_last_definition_order_and_shallow_payload_identity() -> None:
    shared: list[object] = []
    chosen = {"id": "one", "nodes": shared}
    entries = ({"id": "one", "discarded": True}, {"id": 4}, None, {"id": "two"}, chosen)
    workflow = UserDict({"definitions": MappingProxyType({"subgraphs": entries})})
    assert workflow_subgraphs(workflow) is entries
    index = copy_workflow_subgraph_index(workflow)
    assert list(index) == ["one", "two"]
    assert index["one"] == chosen
    assert index["one"] is not chosen
    assert index["one"]["nodes"] is shared


def test_mutation_distinguishes_missing_immutable_and_malformed_envelopes() -> None:
    workflow: dict[str, object] = {}
    with pytest.raises(
        CubeGraphMutationError, match="Workflow subgraph definitions are unavailable"
    ):
        require_workflow_subgraphs(workflow)
    assert workflow == {}
    created = ensure_workflow_subgraphs(workflow)
    assert require_workflow_subgraphs(workflow) is created
    envelope = workflow["definitions"]
    assert isinstance(envelope, dict)
    envelope["sibling"] = "retained"
    installed: list[dict[str, object]] = [{"id": "new"}]
    replace_workflow_subgraphs(workflow, installed)
    assert workflow["definitions"] is envelope
    assert envelope["sibling"] == "retained"
    assert envelope["subgraphs"] is installed
    assert workflow_subgraphs(workflow_definition_fields(installed)) is installed
    unavailable: list[object] = [None, MappingProxyType({"subgraphs": []})]
    for envelope_value in unavailable:
        with pytest.raises(
            CubeGraphMutationError, match="Workflow definitions are unavailable"
        ):
            ensure_workflow_subgraphs({"definitions": envelope_value})
    malformed: list[object] = [(), [None], "invalid"]
    for invalid in malformed:
        broken: dict[str, object] = {"definitions": {"subgraphs": invalid}}
        with pytest.raises(
            CubeGraphMutationError,
            match="Workflow subgraph definitions are unavailable",
        ):
            ensure_workflow_subgraphs(broken)
        assert workflow_subgraphs(broken) is invalid
