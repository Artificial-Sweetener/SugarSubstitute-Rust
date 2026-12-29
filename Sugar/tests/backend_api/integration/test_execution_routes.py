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
"""Verify the additive direct Cube execution HTTP adapter."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from pathlib import Path

import pytest

from sugarcubes.backend.routes import build_route_handlers
from sugarcubes.execution import (
    ComfyQueueReceipt,
    CubeExecutionCoordinator,
)
from sugarcubes.execution.models import PreparedCubeExecution
from sugarcubes.execution.limits import MAX_PROXIMITY_CONNECTIONS
from tests.backend_api.support.backend_fixtures import (
    FakeRequest,
    decode_json_response,
)
from tests.backend_api.support.typing_support import BackendServicesFactory
from tests.execution.support.execution_fixtures import cube_workflow, provider_document


def test_execution_capabilities_publish_stable_routes_and_schema_versions(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Let external graph clients negotiate the complete native queue contract."""

    handlers = build_route_handlers(backend_services_factory(tmp_path))

    response = asyncio.run(handlers.get_execution_capabilities(FakeRequest()))

    assert response.status == 200
    assert decode_json_response(response) == {
        "available": True,
        "schema_version": 1,
        "workflow_schema_version": 1,
        "report_schema_version": 1,
        "queue_observer_api_version": 1,
        "queue_route": "/sugarcubes/v2/executions/queue",
        "capabilities_route": "/sugarcubes/v2/executions/capabilities",
        "workflow_analysis_route": "/sugarcubes/v2/workflows/analyze",
        "workflow_reorder_route": "/sugarcubes/v2/workflows/reorder",
        "workflow_cube_append_route": "/sugarcubes/v2/workflows/cubes/append",
        "workflow_cube_create_route": "/sugarcubes/v2/workflows/cubes/create",
        "workflow_cube_remove_route": "/sugarcubes/v2/workflows/cubes/remove",
        "workflow_cube_replace_route": "/sugarcubes/v2/workflows/cubes/replace",
        "execution_owner": "sugarcubes",
        "atomic_queueing": True,
        "cube_scoped_optimization": True,
        "validated_queue_observers": True,
        "prepared_input_assets": True,
    }


def test_execution_route_queues_once_and_returns_deterministic_report(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Translate dynamic JSON once and preserve the coordinator result."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(
                body={
                    "schema_version": 1,
                    "workflow": cube_workflow({"cube-a": provider_document()}),
                    "proximity_connections": [],
                    "queue": {"atomic": True},
                    "optimization": {"enabled": False},
                    "extra_data": {"caller": "test"},
                }
            )
        )
    )

    assert response.status == 200
    payload = decode_json_response(response)
    assert payload["accepted"] is True
    assert payload["prompt_id"] == "route-proof"
    assert payload["execution_prompt"] == {"queued-node": {"class_type": "Test"}}
    assert payload["report"]["execution_owner"] == "sugarcubes"
    assert payload["report"]["phase_order"][-1] == "instrumentation"
    assert [name for name, _ in payload["report"]["phase_timings_ms"]] == payload[
        "report"
    ]["phase_order"]
    assert len(port.prepared) == 1


def test_execution_route_queues_under_the_job_id_the_request_names(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Carry the caller's job id to the queue boundary unchanged."""

    named = "7d0e3f6a-2f0b-4c58-9d3e-0f5a1b2c3d4e"
    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(
                body={
                    "schema_version": 1,
                    "workflow": cube_workflow({"cube-a": provider_document()}),
                    "queue": {"prompt_id": named},
                }
            )
        )
    )

    assert response.status == 200
    assert [prepared.queue.prompt_id for prepared in port.prepared] == [named]


def test_execution_route_refuses_a_job_id_that_is_not_a_uuid_before_queueing(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Keep an id ComfyUI's routes and history could not address out of the queue."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    for unusable in ("", "../history", 7, "7D0E3F6A-2F0B-4C58-9D3E-0F5A1B2C3D4E"):
        response = asyncio.run(
            build_route_handlers(services).queue_execution(
                FakeRequest(
                    body={
                        "schema_version": 1,
                        "workflow": cube_workflow({"cube-a": provider_document()}),
                        "queue": {"prompt_id": unusable},
                    }
                )
            )
        )
        assert response.status == 400
    assert port.prepared == []


def test_execution_route_rejects_invalid_schema_before_queueing(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Keep malformed external requests out of the execution domain."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(body={"schema_version": 99, "workflow": {}})
        )
    )

    assert response.status == 400
    assert port.prepared == []


@pytest.mark.parametrize(
    "prompt", [[], "prompt", {"1": []}, {"1": {"class_type": "PreviewImage"}}]
)
def test_execution_route_refuses_what_is_no_comfyui_prompt(
    prompt: object,
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Keep a malformed page prompt out of the execution domain."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    workflow = cube_workflow({"cube-a": provider_document()})
    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(
                body={"schema_version": 1, "workflow": workflow, "prompt": prompt}
            )
        )
    )

    assert response.status == 400
    assert port.prepared == []


def test_execution_route_runs_the_nodes_of_comfyuis_prompt(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Carry the page's prompt into the run, a node of a missing pack included."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    prompt = {
        "80": {"class_type": "PreviewAny", "inputs": {"source": 3}},
        "81": {"inputs": {}, "_meta": {"title": "Missing"}},
    }
    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(
                body={
                    "schema_version": 1,
                    "workflow": cube_workflow({"cube-a": provider_document()}),
                    "prompt": prompt,
                }
            )
        )
    )

    assert response.status == 200
    assert {
        node_id: node
        for node_id, node in port.prepared[0].prompt.items()
        if node_id in prompt
    } == prompt


def test_execution_route_reports_invalid_workflow_as_structured_domain_error(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Keep canonical workflow validation failures out of Comfy's 500 boundary."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )

    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(body={"schema_version": 1, "workflow": {}})
        )
    )

    assert response.status == 422
    error = decode_json_response(response)["error"]
    assert error["code"] == "workflow.invalid_nodes"
    assert error["phase"] == "workflow"
    assert port.prepared == []


def test_execution_route_bounds_proximity_input_before_domain_translation(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
) -> None:
    """Reject oversized dynamic arrays before allocating typed connections."""

    port = _AcceptingPort()
    services = replace(
        backend_services_factory(tmp_path),
        execution=CubeExecutionCoordinator(comfy=port),
    )
    connection = {
        "source_instance_id": "cube-a",
        "source_binding": "output.resource",
        "target_instance_id": "cube-a",
        "target_binding": "input.resource",
    }
    response = asyncio.run(
        build_route_handlers(services).queue_execution(
            FakeRequest(
                body={
                    "schema_version": 1,
                    "workflow": cube_workflow({"cube-a": provider_document()}),
                    "proximity_connections": [connection]
                    * (MAX_PROXIMITY_CONNECTIONS + 1),
                }
            )
        )
    )

    assert response.status == 400
    assert "safety limit" in decode_json_response(response)["error"]["message"]
    assert port.prepared == []


class _AcceptingPort:
    """Capture prepared prompts at the final Comfy boundary."""

    def __init__(self) -> None:
        """Initialize an empty call log."""

        self.prepared: list[PreparedCubeExecution] = []

    async def queue(self, prepared: PreparedCubeExecution) -> ComfyQueueReceipt:
        """Accept one prepared prompt with a stable queue receipt."""

        self.prepared.append(prepared)
        return ComfyQueueReceipt(
            True,
            "route-proof",
            3.0,
            node_errors={},
            execution_prompt={"queued-node": {"class_type": "Test"}},
        )
