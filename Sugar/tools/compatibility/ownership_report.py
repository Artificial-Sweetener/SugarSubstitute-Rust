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

from .consumers import direct_consumers, downstream_consumers, module_key
from .ownership import OwnedInteraction


class LiveContract(TypedDict):
    """Name an installed-host scenario and the production sources whose behavior it exercises."""

    id: str
    owners: list[str]


def write_interface_report(
    root: Path,
    destination: Path,
    scope: list[str],
    policy: TestPolicy,
    interactions: dict[str, OwnedInteraction],
    contracts: list[LiveContract],
) -> None:
    """Index reviewed interfaces with direct module consumers and downstream proof obligations."""
    consumers = direct_consumers(root, scope)
    interface_report = []
    for interaction in sorted(set(interactions.values()), key=lambda entry: entry.name):
        callers = sorted(consumers.get(module_key(interaction.owner), set()))
        downstream = downstream_consumers(interaction.owner, consumers)
        area_names = {
            area.name
            for path in [interaction.owner, *downstream]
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
                "affected_areas": sorted(area_names),
                "owner_proof_groups": sorted(
                    g.name for g in select_paths(policy, (interaction.owner,)).groups
                ),
                "live_contracts": sorted(
                    c["id"]
                    for c in contracts
                    if set(c["owners"]).intersection([interaction.owner, *callers])
                ),
            }
        )
    destination.write_text(json.dumps(interface_report, indent=2), encoding="utf-8")
