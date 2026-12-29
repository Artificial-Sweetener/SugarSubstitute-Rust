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
"""Project configured saving policy into execution-only sinks before any image writes."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
from typing import Protocol
from collections.abc import Mapping

from ...execution.models import ApiPrompt

from ..domain.run_plan import SavingRun, SavingSource, SourceKind
from ..domain.source_policy import CubeSavingPolicy
from ..domain.image_passthrough import bypass_image_sink_dependencies
from ..domain.saver_contract import ImageSaverContract


class SavingTicketWriter(Protocol):
    """Persist validated run snapshots and opaque tickets before queue insertion."""

    def issue_run(
        self, run: SavingRun, sources: tuple[SavingSource, ...]
    ) -> tuple[str, ...]:
        """Atomically issue fresh sink inputs for one immutable queued generation."""


class OutputSavingPromptPreparer:
    """Own source eligibility and sink projection independently of canvas lifecycle."""

    def __init__(self, tickets: SavingTicketWriter) -> None:
        """Receive the ticket persistence boundary explicitly."""
        self._tickets = tickets

    def prepare(
        self,
        prompt: ApiPrompt,
        *,
        run: SavingRun,
        sources: tuple[SavingSource, ...],
        active_cube_ids: tuple[str, ...],
        contracts: Mapping[str, ImageSaverContract],
    ) -> ApiPrompt:
        """Preserve graph semantics and upstream computations while projecting supported saving sinks.

        Fresh tickets invalidate output sinks without invalidating generators.
        Source inventory must already be qualified by the host adapter; unknown
        custom savers never enter this execution-rewrite boundary. A sink without
        its picture is left as it is, so ComfyUI names the missing input.
        """
        selected = tuple(source for source in sources if self._managed(run, source))
        if len({source.node_id for source in selected}) != len(selected):
            raise ValueError(
                "Saving source inventory contains duplicate execution identities."
            )
        selected = tuple(
            source
            for source in selected
            if self._has_image(prompt, source, contracts.get(source.node_id))
        )
        if not selected:
            return deepcopy(prompt)
        muted = frozenset(
            source.cube_id
            for source in sources
            if source.kind is SourceKind.CUBE and not source.enabled
        )
        cube_policy = CubeSavingPolicy.create(
            mode=run.preferences.persistence_mode.value,
            active_cube_ids=active_cube_ids,
            muted_cube_ids=muted,
        )
        result = deepcopy(prompt)
        passthrough: dict[str, object] = {}
        for source in selected:
            node_inputs = prompt[source.node_id].get("inputs")
            if isinstance(node_inputs, dict):
                key = contracts[source.node_id].image_input
                passthrough[source.node_id] = node_inputs[key]
        bypass_image_sink_dependencies(result, passthrough)
        captured_sources: list[SavingSource] = []
        for source in selected:
            persist = (
                cube_policy.saves(source.cube_id)
                if source.kind is SourceKind.CUBE
                else source.kind is not SourceKind.INTERNAL and source.enabled
            )
            captured_sources.append(replace(source, persist=persist))
        tickets = self._tickets.issue_run(run, tuple(captured_sources))
        if len(tickets) != len(selected):
            raise RuntimeError(
                "Saving ticket issuer returned an incomplete source transaction."
            )
        for source, captured, ticket in zip(
            selected, captured_sources, tickets, strict=True
        ):
            node = result[source.node_id]
            inputs = node["inputs"]
            if not isinstance(inputs, dict):
                raise ValueError("Saving sink inputs must be an object.")
            if contracts[source.node_id].class_type == "SugarCubes.CubeOutput":
                inputs["save_outputs"] = captured.persist
                inputs["save_ticket"] = ticket
            else:
                node["class_type"] = "SugarCubes.ManagedImageOutput"
                node["inputs"] = {
                    "images": inputs[contracts[source.node_id].image_input],
                    "save_ticket": ticket,
                }
        return result

    @staticmethod
    def _managed(run: SavingRun, source: SavingSource) -> bool:
        """Keep built-in cube saving separate from the two ordinary-output opt-ins."""
        if source.kind in {SourceKind.CUBE, SourceKind.INTERNAL}:
            return True
        return run.preferences.manage_workflow and (
            source.kind is SourceKind.SAVE or run.preferences.save_previews
        )

    @staticmethod
    def _has_image(
        prompt: ApiPrompt, source: SavingSource, contract: ImageSaverContract | None
    ) -> bool:
        """Return whether a sink has its picture, rejecting stale or unqualified inventory."""
        node = prompt.get(source.node_id)
        if node is None or not isinstance(node.get("inputs"), dict):
            raise ValueError("Saving source is missing from the execution prompt.")
        expected_kinds = (
            {SourceKind.SAVE, SourceKind.CUBE}
            if source.kind is SourceKind.INTERNAL
            else {source.kind}
        )
        if (
            contract is None
            or contract.kind not in expected_kinds
            or node.get("class_type") != contract.class_type
        ):
            raise ValueError(
                "Saving source inventory does not match its qualified node class."
            )
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            raise ValueError("Saving source inputs must be an object.")
        return contract.image_input in inputs
