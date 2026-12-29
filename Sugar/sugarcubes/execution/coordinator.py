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
"""Coordinate fail-closed canonical workflow execution preparation."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from copy import deepcopy
from dataclasses import replace
from time import perf_counter_ns

from ..workflow import (
    CanonicalWorkflow,
    CanonicalWorkflowError,
    ComposedValueMaterializer,
    read_canonical_workflow,
    WorkflowNormalizer,
)
from ..workflow.composed_values import restore_exact_prompt_integers
from ..serialized_cube_proximity import SerializedCubeProximityMatcher
from .errors import CubeQueueError, CubeWorkflowError
from .host_node_errors import host_node_errors
from .host_prompt import HostPrompt
from .inheritance import CubeInheritanceResolver
from .live_node_defaults import LiveNodeDefaultReconciler
from .lowering import NativeCubeWorkflowLowerer
from .models import (
    ConnectionOrigin,
    CubeExecutionNodeIdentity,
    CubeOptimizationReport,
    CubeExecutionReport,
    CubeExecutionRequest,
    CubeExecutionResult,
    CubeTopology,
    ExecutionDiagnostic,
    ExecutionNodeOwner,
    JsonValue,
    PreparedCubeExecution,
)
from .optimizer import CubePromptOptimizer, PromptOptimizer
from .output_instrumentation import CubeOutputInstrumenter
from .phase_measurements import ExecutionPhaseMeasurements, NanoClock
from .partial_execution import resolve_partial_execution_targets
from .ports import ComfyExecutionPort
from .prepared_input_projection import PreparedInputProjector
from .prepared_input_values import PreparedInputAsset
from .models import ApiPrompt
from .topology import build_cube_topology

_logger = logging.getLogger(__name__)


class CubeExecutionCoordinator:
    """Own the ordered SugarCubes preparation phases before host validation."""

    def __init__(
        self,
        *,
        lowerer: NativeCubeWorkflowLowerer | None = None,
        inheritance: CubeInheritanceResolver | None = None,
        live_defaults: LiveNodeDefaultReconciler | None = None,
        optimizer: PromptOptimizer | None = None,
        output_instrumenter: CubeOutputInstrumenter | None = None,
        comfy: ComfyExecutionPort | None = None,
        clock_ns: NanoClock = perf_counter_ns,
        proximity_matcher: SerializedCubeProximityMatcher | None = None,
        workflow_normalizer: WorkflowNormalizer | None = None,
        prepared_inputs: PreparedInputProjector | None = None,
    ) -> None:
        """Bind cohesive domain owners behind one application use case."""

        self._lowerer = lowerer or NativeCubeWorkflowLowerer()
        self._inheritance = inheritance or CubeInheritanceResolver()
        self._live_defaults = live_defaults
        self._optimizer = optimizer or CubePromptOptimizer()
        self._output_instrumenter = output_instrumenter or CubeOutputInstrumenter()
        self._comfy = comfy
        self._clock_ns = clock_ns
        self._proximity_matcher = proximity_matcher or SerializedCubeProximityMatcher()
        self._workflow_normalizer = workflow_normalizer
        self._prepared_inputs = prepared_inputs or PreparedInputProjector()

    def project_prepared_inputs(
        self, prompt: ApiPrompt, assets: tuple[PreparedInputAsset, ...]
    ) -> ApiPrompt:
        """Apply the same captured-output projection to an ordinary Comfy prompt."""
        return self._prepared_inputs.project(prompt, assets).prompt

    async def queue(self, request: CubeExecutionRequest) -> CubeExecutionResult:
        """Prepare, validate, and queue one canonical Cube workflow through Comfy."""

        if self._comfy is None:
            raise CubeQueueError(
                "execution.queue.comfy_unavailable",
                "The active Comfy validation and queue port is unavailable.",
            )
        prepared = self.prepare(request)
        receipt = await self._comfy.queue(prepared)
        return CubeExecutionResult(
            receipt=replace(
                receipt,
                node_errors=host_node_errors(receipt.node_errors, prepared),
            ),
            report=prepared.report,
        )

    def prepare(self, request: CubeExecutionRequest) -> PreparedCubeExecution:
        """Derive an immutable queue candidate or raise one fail-closed diagnostic."""

        measurements = ExecutionPhaseMeasurements.start(self._clock_ns)
        try:
            normalized = (
                self._workflow_normalizer.normalize(request.workflow)
                if self._workflow_normalizer is not None
                else request.workflow
            )
            materialized = ComposedValueMaterializer().materialize(normalized)
            workflow = read_canonical_workflow(materialized)
            observed_workflow = (
                read_canonical_workflow(request.workflow)
                if request.proximity_connections is not None
                and self._workflow_normalizer is not None
                else None
            )
        except CanonicalWorkflowError as error:
            raise CubeWorkflowError(
                error.code,
                str(error),
                path=error.path,
            ) from error
        measurements.finish("workflow")
        proximity_connections = (
            request.proximity_connections
            if request.proximity_connections is not None
            else self._proximity_matcher.match(workflow.payload)
        )
        topology = build_cube_topology(
            workflow, proximity_connections, observed_workflow=observed_workflow
        )
        measurements.finish("topology")
        host_prompt = (
            HostPrompt(request.host_prompt, workflow)
            if request.host_prompt is not None
            else None
        )
        lowered = self._lowerer.lower(workflow, topology, host_prompt)
        restore_exact_prompt_integers(workflow.payload, lowered.prompt)
        if self._live_defaults is not None:
            # ComfyUI's own prompt already says all its loose nodes run with.
            self._live_defaults.apply(
                lowered.prompt
                if host_prompt is None
                else {
                    node_id: node
                    for node_id, node in lowered.prompt.items()
                    if not lowered.node_owners[node_id].is_loose
                }
            )
        prepared_inputs = self._prepared_inputs.lower(
            lowered,
            (
                request.prepared_inputs
                if host_prompt is None
                else host_prompt.name_loaders(request.prepared_inputs)
            ),
        )
        lowered = prepared_inputs.lowered
        measurements.finish("lowering")
        inherited = self._inheritance.resolve(lowered, topology)
        measurements.finish("inheritance")
        diagnostics: tuple[ExecutionDiagnostic, ...] = ()
        try:
            prompt, optimization = self._optimizer.optimize(
                inherited.prompt,
                node_owners=inherited.node_owners,
                node_definitions=inherited.node_definitions,
                topology=topology,
                options=request.optimization,
                protected_node_ids=frozenset(
                    binding.node_id for binding in inherited.boundary_bindings
                )
                | prepared_inputs.protected_nodes,
            )
        except Exception as error:
            _logger.exception(
                "SugarCubes optimization failed open workflow_hash=%s",
                workflow.semantic_hash,
            )
            prompt = deepcopy(inherited.prompt)
            optimization = CubeOptimizationReport.failed_open(
                len(inherited.prompt), type(error).__name__
            )
            diagnostics = (
                ExecutionDiagnostic(
                    code="execution.optimization.failed_open",
                    severity="warning",
                    message="Optimization failed; the inherited prompt was preserved.",
                ),
            )
        measurements.finish("optimization")
        optimized_owners = {
            node_id: inherited.node_owners[node_id]
            for node_id in prompt
            if node_id in inherited.node_owners
        }
        instrumented = self._output_instrumenter.instrument(
            prompt,
            node_owners=optimized_owners,
            boundary_bindings=inherited.boundary_bindings,
            workflow=workflow,
            topology=topology,
        )
        queue = resolve_partial_execution_targets(
            request.queue, instrumented.output_identities
        )
        measurements.finish("instrumentation")
        report = CubeExecutionReport(
            schema_version=1,
            phase_order=(
                "workflow",
                "topology",
                "lowering",
                "inheritance",
                "optimization",
                "instrumentation",
            ),
            workflow_semantic_hash=workflow.semantic_hash,
            topology_edges=topology.edges,
            topology_components=topology.components,
            phase_timings_ms=measurements.snapshot(),
            inherited_bindings=inherited.inherited_bindings,
            optimization=optimization,
            output_identities=instrumented.output_identities,
            execution_node_identities=_execution_node_identities(
                instrumented.node_owners,
                workflow=workflow,
            ),
            diagnostics=diagnostics,
        )
        _logger.info(
            "Prepared SugarCubes execution workflow_hash=%s cube_count=%d edge_count=%d "
            "prompt_node_count=%d inherited_binding_count=%d phase_total_ms=%.3f",
            workflow.semantic_hash,
            len(workflow.instances),
            len(topology.edges),
            len(inherited.prompt),
            len(inherited.inherited_bindings),
            measurements.total_ms(),
        )
        return PreparedCubeExecution(
            prompt=instrumented.prompt,
            workflow=deepcopy(dict(workflow.payload)),
            node_definitions=inherited.node_definitions,
            node_owners=instrumented.node_owners,
            boundary_bindings=inherited.boundary_bindings,
            queue=queue,
            extra_data=_with_prepared_stack(request.extra_data, topology),
            report=report,
            host_node_paths=host_prompt.node_paths() if host_prompt is not None else {},
        )


def _with_prepared_stack(
    extra_data: Mapping[str, JsonValue], topology: CubeTopology
) -> dict[str, JsonValue]:
    """Name the page's proximity links by the prepared workflow's sockets.

    The stack a page sends names sockets as its graph shows them, and normalization can rename
    them. The prepared run carries the normalized workflow, so its stack names that workflow's
    sockets, as the topology projected them.
    """

    copied = deepcopy(dict(extra_data))
    stack = copied.get("sugarcubes_stack")
    if isinstance(stack, dict) and isinstance(stack.get("proximity_connections"), list):
        stack["proximity_connections"] = [
            {
                "source_instance_id": edge.source.instance_id,
                "source_binding": edge.source.binding,
                "target_instance_id": edge.target.instance_id,
                "target_binding": edge.target.binding,
            }
            for edge in topology.edges
            if edge.origin is ConnectionOrigin.PROXIMITY
        ]
    return copied


def _execution_node_identities(
    node_owners: Mapping[str, ExecutionNodeOwner],
    *,
    workflow: CanonicalWorkflow,
) -> tuple[CubeExecutionNodeIdentity, ...]:
    """Describe every Cube-owned lowered node without exposing loose graph ownership."""

    aliases = {
        instance.instance_id: instance.instance_alias for instance in workflow.instances
    }
    identities: list[CubeExecutionNodeIdentity] = []
    for execution_id in sorted(node_owners):
        instance_id = node_owners[execution_id].instance_id
        if instance_id is None:
            continue
        identities.append(
            CubeExecutionNodeIdentity(
                execution_id=execution_id,
                instance_id=instance_id,
                instance_alias=aliases.get(instance_id, instance_id),
            )
        )
    return tuple(identities)
