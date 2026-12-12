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
"""Verify the Phase-3 execution coordinator fails closed and remains immutable."""

from __future__ import annotations

from copy import deepcopy
from collections.abc import Mapping
from typing import cast

import pytest

from sugarcubes.authoring import NativeWorkflowNormalizer
from sugarcubes.cube_model import CubeDocument
from sugarcubes.execution import (
    CubeBoundaryEndpoint,
    CubeExecutionCoordinator,
    CubeExecutionRequest,
    CubeOptimizationOptions,
    CubeOptimizationReport,
    CubePromptOptimizer,
    CubeTopology,
    NodeOwner,
    CubeTopologyError,
    ProximityConnection,
    QueueMetadata,
)
from sugarcubes.execution.models import ApiPrompt, JsonValue, NodeDefinitions
from sugarcubes.workflow_analysis import read_cube_stack_view
from tests.execution.support.execution_fixtures import (
    consumer_document,
    cube_workflow,
    image_passthrough_document,
    provider_document,
)


class _UnexpectedResolver:
    """Reject catalog access while proving embedded execution."""

    def resolve(self, cube_id: str, version_pin: str | None) -> CubeDocument:
        """Fail when normalization attempts an out-of-scope catalog lookup."""

        raise AssertionError((cube_id, version_pin))


def test_prepare_executes_embedded_wild_cube_without_catalog_resolution() -> None:
    """Treat a self-contained workflow as executable authority when offline."""

    workflow = cube_workflow({"cube-a": provider_document()})
    coordinator = CubeExecutionCoordinator(
        workflow_normalizer=NativeWorkflowNormalizer(_UnexpectedResolver())
    )

    prepared = coordinator.prepare(CubeExecutionRequest(workflow=workflow))

    assert prepared.prompt
    assert {owner.instance_id for owner in prepared.node_owners.values()} == {"cube-a"}


@pytest.mark.parametrize("explicit", [False, True])
def test_prepare_preserves_observed_native_proximity_after_boundary_normalization(
    explicit: bool,
) -> None:
    """Translate accepted host names by socket position before canonical execution."""

    workflow = cube_workflow(
        {"cube-a": provider_document(), "cube-b": consumer_document()},
        links=[[1, 1, 0, 2, 0, "STRING"]] if explicit else [],
    )
    nodes = cast(list[dict[str, object]], workflow["nodes"])
    cast(list[dict[str, object]], nodes[0]["outputs"])[0]["name"] = "rendered"
    cast(list[dict[str, object]], nodes[1]["inputs"])[0]["name"] = "source"
    original = deepcopy(workflow)
    connection = ProximityConnection(
        source=CubeBoundaryEndpoint("cube-a", "rendered"),
        target=CubeBoundaryEndpoint("cube-b", "source"),
    )

    prepared = CubeExecutionCoordinator(
        workflow_normalizer=NativeWorkflowNormalizer(_UnexpectedResolver())
    ).prepare(CubeExecutionRequest(workflow, proximity_connections=(connection,)))

    assert workflow == original
    assert len(prepared.report.topology_edges) == 1
    edge = prepared.report.topology_edges[0]
    assert edge.source == CubeBoundaryEndpoint("cube-a", "output.resource")
    assert edge.target == CubeBoundaryEndpoint("cube-b", "input.resource")
    assert edge.origin.value == ("explicit" if explicit else "proximity")
    assert prepared.prompt["cube-b:__topology__"]["inputs"] == {
        "resource": ["cube-a:__topology__", 0]
    }


def test_a_prepared_run_names_its_stack_links_by_the_prepared_workflows_sockets() -> (
    None
):
    """Output saving reads the prepared workflow, so the stack it reads must name its sockets."""

    workflow = cube_workflow(
        {"cube-a": provider_document(), "cube-b": consumer_document()}
    )
    nodes = cast(list[dict[str, object]], workflow["nodes"])
    cast(list[dict[str, object]], nodes[0]["outputs"])[0]["name"] = "rendered"
    cast(list[dict[str, object]], nodes[1]["inputs"])[0]["name"] = "source"
    page_record: dict[str, JsonValue] = {
        "order": ["cube-a", "cube-b"],
        "proximity_connections": [
            {
                "source_instance_id": "cube-a",
                "source_binding": "rendered",
                "target_instance_id": "cube-b",
                "target_binding": "source",
            }
        ],
    }
    extra_data: dict[str, JsonValue] = {"sugarcubes_stack": page_record}

    prepared = CubeExecutionCoordinator(
        workflow_normalizer=NativeWorkflowNormalizer(_UnexpectedResolver())
    ).prepare(
        CubeExecutionRequest(
            workflow,
            proximity_connections=(
                ProximityConnection(
                    source=CubeBoundaryEndpoint("cube-a", "rendered"),
                    target=CubeBoundaryEndpoint("cube-b", "source"),
                ),
            ),
            extra_data=extra_data,
        )
    )

    stack = read_cube_stack_view(prepared.extra_data["sugarcubes_stack"])
    assert stack is not None
    assert stack.order == ("cube-a", "cube-b")
    assert stack.proximity_connections == (
        ProximityConnection(
            source=CubeBoundaryEndpoint("cube-a", "output.resource"),
            target=CubeBoundaryEndpoint("cube-b", "input.resource"),
        ),
    )
    # The page's own record is left as it sent it.
    assert extra_data["sugarcubes_stack"] is page_record
    assert (
        cast(list[dict[str, str]], page_record["proximity_connections"])[0][
            "source_binding"
        ]
        == "rendered"
    )


@pytest.mark.parametrize(
    ("names", "binding", "code"),
    [
        (["rendered"], "missing", "execution.topology.unknown_boundary"),
        (["rendered", "rendered"], "rendered", "execution.topology.ambiguous_boundary"),
        (["rendered", "removed"], "removed", "execution.topology.missing_boundary"),
    ],
)
def test_prepare_rejects_invalid_observed_boundaries_after_normalization(
    names: list[str], binding: str, code: str
) -> None:
    """Keep normalization from legitimizing unknown, duplicate, or removed sockets."""

    workflow = cube_workflow(
        {"cube-a": provider_document(), "cube-b": consumer_document()}
    )
    nodes = cast(list[dict[str, object]], workflow["nodes"])
    nodes[0]["outputs"] = [{"name": name, "type": "*"} for name in names]
    connection = ProximityConnection(
        source=CubeBoundaryEndpoint("cube-a", binding),
        target=CubeBoundaryEndpoint("cube-b", "input.resource"),
    )
    coordinator = CubeExecutionCoordinator(
        workflow_normalizer=NativeWorkflowNormalizer(_UnexpectedResolver())
    )

    with pytest.raises(CubeTopologyError) as captured:
        coordinator.prepare(
            CubeExecutionRequest(workflow, proximity_connections=(connection,))
        )

    assert captured.value.code == code


def test_prepare_returns_complete_report_and_never_mutates_saved_workflow() -> None:
    """Apply execution-only topology, lowering, and inheritance to a deep copy."""

    workflow = cube_workflow(
        {"cube-a": provider_document(), "cube-b": consumer_document()}
    )
    original = deepcopy(workflow)
    request = CubeExecutionRequest(
        workflow=workflow,
        proximity_connections=(
            ProximityConnection(
                source=CubeBoundaryEndpoint("cube-a", "output.resource"),
                target=CubeBoundaryEndpoint("cube-b", "input.resource"),
            ),
        ),
        queue=QueueMetadata(partial_execution_targets=("cube-b",)),
    )

    prepared = CubeExecutionCoordinator().prepare(request)

    assert workflow == original
    expected_partial_targets = tuple(
        identity.execution_id
        for identity in prepared.report.output_identities
        if identity.instance_id == "cube-b"
    )
    assert prepared.queue.partial_execution_targets == expected_partial_targets
    assert prepared.report.phase_order == (
        "workflow",
        "topology",
        "lowering",
        "inheritance",
        "optimization",
        "instrumentation",
    )
    assert prepared.report.execution_owner == "sugarcubes"
    assert prepared.report.topology_edges[0].source_instance_id == "cube-a"
    assert len(prepared.report.inherited_bindings) == 3
    assert all(owner.instance_id for owner in prepared.node_owners.values())
    assert len(prepared.report.output_identities) == 2
    assert {
        identity.instance_alias for identity in prepared.report.output_identities
    } == {
        "Provider",
        "Consumer",
    }
    assert {
        (identity.execution_id, identity.instance_id, identity.instance_alias)
        for identity in prepared.report.execution_node_identities
    } == {
        (
            node_id,
            owner.instance_id,
            "Provider" if owner.instance_id == "cube-a" else "Consumer",
        )
        for node_id, owner in prepared.node_owners.items()
    }


def test_disconnected_cubes_can_be_targeted_in_authored_stage_order() -> None:
    """Resolve one independent Cube stage without executing another Cube output."""

    workflow = cube_workflow(
        {
            "z-image": provider_document("Image"),
            "a-video": provider_document("Video"),
        }
    )
    coordinator = CubeExecutionCoordinator()

    for instance_id in ("z-image", "a-video"):
        prepared = coordinator.prepare(
            CubeExecutionRequest(
                workflow=workflow,
                queue=QueueMetadata(partial_execution_targets=(instance_id,)),
            )
        )
        expected = tuple(
            identity.execution_id
            for identity in prepared.report.output_identities
            if identity.instance_id == instance_id
        )
        assert expected
        assert prepared.queue.partial_execution_targets == expected
        assert prepared.report.topology_edges == ()


def test_prepare_instruments_native_outputs_without_a_portable_document() -> None:
    """Keep legacy native-only Cubes queueable through their saved host surface."""

    workflow = cube_workflow({"cube-a": image_passthrough_document("Native")})
    definitions = workflow["definitions"]
    assert isinstance(definitions, dict)
    subgraphs = definitions["subgraphs"]
    assert isinstance(subgraphs, list)
    native = subgraphs[0]
    assert isinstance(native, dict)
    native.update(
        {
            "inputs": [],
            "outputs": [{"name": "image", "type": "IMAGE"}],
            "nodes": [
                {
                    "id": 7,
                    "type": "ImagePass",
                    "inputs": [{"name": "image", "widget": {"name": "image"}}],
                    "outputs": [{"name": "image", "links": [1]}],
                    "properties": {"sugarcubes_symbol": "image"},
                }
            ],
            "links": [
                {
                    "id": 1,
                    "origin_id": 7,
                    "origin_slot": 0,
                    "target_id": -20,
                    "target_slot": 0,
                }
            ],
        }
    )
    extra = native["extra"]
    assert isinstance(extra, dict)
    document = extra.pop("sugarcubes_document")
    assert isinstance(document, dict)
    implementation = document["implementation"]
    assert isinstance(implementation, dict)
    metadata = extra["sugarcubes_cube"]
    assert isinstance(metadata, dict)
    metadata["definitions"] = implementation["definitions"]
    root_nodes = workflow["nodes"]
    assert isinstance(root_nodes, list)
    root = root_nodes[0]
    assert isinstance(root, dict)
    root["inputs"] = []
    root["outputs"] = [{"name": "image", "type": "IMAGE"}]

    prepared = CubeExecutionCoordinator().prepare(
        CubeExecutionRequest(workflow=workflow)
    )

    assert [
        (item.binding, item.output_slot) for item in prepared.report.output_identities
    ] == [("image", 0)]
    assert prepared.prompt["__sugarcubes_cube_output__:1:0"]["class_type"] == (
        "SugarCubes.CubeOutput"
    )


def test_prepare_reports_each_phase_duration_from_one_monotonic_clock() -> None:
    """Measure every owned phase without placing timing in semantic identity."""

    readings = iter(index * 1_000_000 for index in range(13))
    coordinator = CubeExecutionCoordinator(clock_ns=lambda: next(readings))

    prepared = coordinator.prepare(
        CubeExecutionRequest(workflow=cube_workflow({"cube-a": provider_document()}))
    )

    assert prepared.report.phase_timings_ms == (
        ("workflow", 1.0),
        ("topology", 1.0),
        ("lowering", 1.0),
        ("inheritance", 1.0),
        ("optimization", 1.0),
        ("instrumentation", 1.0),
    )


def test_prepare_stops_before_lowering_when_topology_is_invalid() -> None:
    """Make a topology failure observable and leave nothing queueable."""

    workflow = cube_workflow(
        {
            "cube-a": image_passthrough_document("A"),
            "cube-b": image_passthrough_document("B"),
        },
        links=[[1, 1, 0, 2, 0, "IMAGE"], [2, 2, 0, 1, 0, "IMAGE"]],
    )

    with pytest.raises(CubeTopologyError):
        CubeExecutionCoordinator().prepare(CubeExecutionRequest(workflow=workflow))


def test_prepare_is_independent_of_root_node_and_definition_array_order() -> None:
    """Use stable Cube and symbol identities instead of Comfy numeric ordering."""

    workflow = cube_workflow(
        {"cube-a": provider_document(), "cube-b": consumer_document()}
    )
    reordered = deepcopy(workflow)
    nodes = reordered["nodes"]
    assert isinstance(nodes, list)
    reordered["nodes"] = list(reversed(nodes))
    definitions = reordered["definitions"]
    assert isinstance(definitions, dict)
    subgraphs = definitions["subgraphs"]
    assert isinstance(subgraphs, list)
    definitions["subgraphs"] = list(reversed(subgraphs))
    connection = ProximityConnection(
        source=CubeBoundaryEndpoint("cube-a", "output.resource"),
        target=CubeBoundaryEndpoint("cube-b", "input.resource"),
    )
    coordinator = CubeExecutionCoordinator()

    first = coordinator.prepare(
        CubeExecutionRequest(workflow=workflow, proximity_connections=(connection,))
    )
    second = coordinator.prepare(
        CubeExecutionRequest(workflow=reordered, proximity_connections=(connection,))
    )

    assert first.prompt == second.prompt
    assert first.node_owners == second.node_owners
    assert first.report.topology_edges == second.report.topology_edges
    assert first.report.inherited_bindings == second.report.inherited_bindings


def test_prepare_fails_open_to_the_inherited_prompt_when_optimizer_throws() -> None:
    """Keep required transforms fail-closed while making optimization non-fatal."""

    workflow = cube_workflow({"cube-a": provider_document()})
    baseline = CubeExecutionCoordinator().prepare(
        CubeExecutionRequest(
            workflow=workflow,
            optimization=CubeOptimizationOptions(enabled=False),
        )
    )

    prepared = CubeExecutionCoordinator(optimizer=_FailingOptimizer()).prepare(
        CubeExecutionRequest(workflow=workflow)
    )

    assert prepared.prompt == baseline.prompt
    assert prepared.report.optimization == CubeOptimizationReport.failed_open(
        len(baseline.prompt) - len(baseline.report.output_identities), "RuntimeError"
    )
    assert [diagnostic.code for diagnostic in prepared.report.diagnostics] == [
        "execution.optimization.failed_open"
    ]


class _FailingOptimizer(CubePromptOptimizer):
    """Inject one optimizer failure at the application boundary."""

    def optimize(
        self,
        prompt: ApiPrompt,
        *,
        node_owners: Mapping[str, NodeOwner],
        node_definitions: NodeDefinitions,
        topology: CubeTopology,
        options: CubeOptimizationOptions,
        protected_node_ids: frozenset[str] = frozenset(),
    ) -> tuple[ApiPrompt, CubeOptimizationReport]:
        """Raise after all required preparation phases have succeeded."""

        _ = prompt, node_owners, node_definitions, topology, options, protected_node_ids
        raise RuntimeError("injected optimizer failure")


@pytest.mark.parametrize("save_outputs", [True, False])
def test_prepare_routes_workflow_local_output_saving_without_changing_definition(
    save_outputs: bool,
) -> None:
    """Carry instance policy into prompt-only sinks while retaining embedded Cube content."""
    workflow = cube_workflow({"cube-a": provider_document()})
    nodes = workflow["nodes"]
    assert isinstance(nodes, list)
    node = nodes[0]
    assert isinstance(node, dict)
    properties = node["properties"]
    assert isinstance(properties, dict)
    properties["sugarcubes_save_outputs"] = save_outputs
    original = deepcopy(workflow)
    prepared = CubeExecutionCoordinator().prepare(
        CubeExecutionRequest(workflow=workflow)
    )
    sinks = [
        value
        for value in prepared.prompt.values()
        if value["class_type"] == "SugarCubes.CubeOutput"
    ]
    assert sinks
    for sink in sinks:
        inputs = sink["inputs"]
        assert isinstance(inputs, Mapping)
        assert inputs["save_outputs"] is save_outputs
    assert workflow == original


@pytest.mark.parametrize("flag", [None, 0, "false"])
def test_only_explicit_false_disables_cube_outputs(flag: object) -> None:
    """Legacy non-boolean properties keep the default published and saved sink."""
    workflow = cube_workflow({"cube-a": provider_document()})
    nodes = cast(list[dict[str, object]], workflow["nodes"])
    props = cast(dict[str, object], nodes[0]["properties"])
    props.update(sugarcubes_save_outputs=flag, sugarcubes_publish_outputs=flag)
    prepared = CubeExecutionCoordinator().prepare(
        CubeExecutionRequest(workflow=workflow)
    )
    sink = prepared.prompt["__sugarcubes_cube_output__:1:0"]
    inputs = sink["inputs"]
    assert isinstance(inputs, Mapping)
    assert inputs["save_outputs"] is True


class _RecordingMatcher:
    """Record whether the backend matched proximity links of its own."""

    def __init__(self) -> None:
        self.calls = 0

    def match(self, workflow: Mapping[str, object]) -> tuple[ProximityConnection, ...]:
        """Count one backend match and find nothing."""

        self.calls += 1
        return ()


def test_the_backend_matches_proximity_only_for_a_client_that_sends_no_links() -> None:
    """An empty list from the page means no links; only a missing list asks the backend."""

    workflow = cube_workflow(
        {"provider": provider_document("Image"), "consumer": consumer_document()}
    )
    matcher = _RecordingMatcher()
    coordinator = CubeExecutionCoordinator(proximity_matcher=matcher)  # type: ignore[arg-type]

    coordinator.prepare(
        CubeExecutionRequest(workflow=workflow, proximity_connections=())
    )
    assert matcher.calls == 0

    coordinator.prepare(CubeExecutionRequest(workflow=workflow))
    assert matcher.calls == 1


def test_publication_omits_only_the_intermediate_sink_with_unchanged_downstream_inputs() -> (
    None
):
    """Leave the graph dependency on the first image intact for demand-driven execution."""
    workflow = cube_workflow(
        {
            "first": image_passthrough_document("First"),
            "last": image_passthrough_document("Last"),
        },
        links=[[1, 1, 0, 2, 0, "IMAGE"]],
    )
    coordinator = CubeExecutionCoordinator()
    baseline = coordinator.prepare(CubeExecutionRequest(workflow=workflow))
    nodes = cast(list[dict[str, object]], workflow["nodes"])
    cast(dict[str, object], nodes[0]["properties"])[
        "sugarcubes_publish_outputs"
    ] = False
    suppressed = coordinator.prepare(CubeExecutionRequest(workflow=workflow))
    expected = dict(baseline.prompt)
    del expected["__sugarcubes_cube_output__:1:0"]
    assert suppressed.prompt == expected
    assert suppressed.prompt["last:image"]["inputs"] == {"image": ["first:image", 0]}
    assert [source.instance_id for source in suppressed.report.output_identities] == [
        "last"
    ]
    assert suppressed.report.topology_edges == baseline.report.topology_edges
