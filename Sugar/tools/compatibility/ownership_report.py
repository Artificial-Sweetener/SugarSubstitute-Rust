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
"""Report the production callers, executable fixtures and live outcomes of reviewed Comfy interfaces."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path
from typing import TypedDict

from tools.testing.model import TestPolicy
from tools.testing.selection import select_paths

from .consumers import reachable_modules
from .ownership import OwnedInteraction


class LiveContract(TypedDict):
    """Name an installed-host scenario and the production sources whose behavior it exercises."""

    id: str
    owners: list[str]


def write_interface_report(
    destination: Path,
    policy: TestPolicy,
    interactions: dict[str, OwnedInteraction],
    contracts: list[LiveContract],
) -> None:
    """Index reviewed interfaces with direct module consumers and downstream proof obligations."""
    dependencies = policy.host_dependencies
    if dependencies is None:
        raise ValueError(
            "Interface reporting requires the reviewed production dependency scope"
        )
    consumers = dependencies.callers
    interface_report = []
    for interaction in sorted(set(interactions.values()), key=lambda entry: entry.name):
        callers = sorted(consumers.get(interaction.owner, set()))
        downstream = reachable_modules(interaction.owner, consumers)
        affected_sources = downstream | {interaction.owner}
        live_sources = {
            contract["id"]: sorted(matches)
            for contract in contracts
            if (matches := affected_sources.intersection(contract["owners"]))
        }
        area_names = {
            area.name
            for path in affected_sources
            for area in policy.areas
            if area.owns(path)
        }
        interface_report.append(
            {
                **asdict(interaction),
                "dependencies": sorted(
                    key for key, claim in interactions.items() if claim == interaction
                ),
                "direct_module_consumers": callers,
                "downstream_module_consumers": sorted(downstream),
                "historical_fixture_inputs": sorted(
                    path
                    for path, owners in dependencies.fixture_owners.items()
                    if interaction.owner in owners
                ),
                "affected_areas": sorted(area_names),
                "owner_proof_groups": sorted(
                    g.name for g in select_paths(policy, (interaction.owner,)).groups
                ),
                "live_contracts": sorted(live_sources),
                "live_contract_sources": live_sources,
            }
        )
    destination.write_text(json.dumps(interface_report, indent=2), encoding="utf-8")
