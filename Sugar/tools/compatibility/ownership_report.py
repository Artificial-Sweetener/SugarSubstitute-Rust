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
import re
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import asdict
from pathlib import Path
from typing import TypedDict

from tools.testing.model import TestPolicy
from tools.testing.selection import select_paths

from .consumers import reachable_modules
from .api_reference import documented_call, documented_import, documented_read
from .observation import Touch
from .ownership import OwnedInteraction, interaction_for_touch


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


def recorded_product_routes() -> set[str]:
    """Use the backend route tables recorded from the installed pack in both browser lanes."""
    references = (
        Path(__file__).resolve().parents[2]
        / "tests/comfy_contract/support/reference-images"
    )
    routes = [
        {
            re.sub(r"\{[^}]+\}", "{}", route)
            for route in json.loads(
                (references / browser / "backend-contract.json").read_bytes()
            )["routes"]
        }
        for browser in ("chromium", "firefox")
    ]
    return routes[0] & routes[1]


def write_scope_review(
    destination: Path,
    scope: Sequence[str],
    entries: Sequence[Touch],
    interactions: dict[str, OwnedInteraction],
) -> None:
    """Account for every scanned source and group unassigned expressions by their actual source sites."""
    indexed: set[str] = set()
    assigned = 0
    delegated = 0
    documented = 0
    editor = 0
    erased = 0
    direct_calls = 0
    direct_reads = 0
    product_properties = 0
    product_requests = 0
    routes = recorded_product_routes()
    public_imports: dict[str, dict[str, set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    unassigned: dict[tuple[str, str], set[str]] = defaultdict(set)
    pending_sites: dict[tuple[str, str], dict[str, set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    pending = 0
    for entry in entries:
        indexed.add(entry.path)
        interaction = interaction_for_touch(entry, interactions)
        if interaction is not None:
            assigned += 1
            delegated += int(interaction.owner != entry.path)
        else:
            unassigned[entry.kind, entry.assumption].add(entry.path)
            if entry.kind in {
                "product CSS custom property",
                "product CSS property pattern",
                "product theme role",
            }:
                product_properties += 1
            elif (
                entry.kind == "extension request path"
                and re.split(r"[?#]", entry.assumption, maxsplit=1)[0] in routes
            ):
                product_requests += 1
            elif documented_call(entry):
                direct_calls += 1
            elif documented_read(entry):
                direct_reads += 1
            elif entry.kind == "editor application member":
                editor += 1
            elif entry.kind == "frontend type import":
                erased += 1
            elif public := documented_import(entry):
                documented += 1
                public_imports[public[0]][entry.path].add(entry.line)
            else:
                pending += 1
                pending_sites[entry.kind, entry.assumption][entry.path].add(entry.line)
    authored = set(scope)
    if outside := indexed - authored:
        raise ValueError(
            f"Host observations outside the reviewed source scope: {sorted(outside)}"
        )
    groups = sorted(pending_sites.items(), key=lambda item: (-len(item[1]), item[0]))
    result = {
        "authored_sources": len(authored),
        "sources_with_observations": len(indexed),
        "sources_without_observations": sorted(authored - indexed),
        "observations": len(entries),
        "observations_with_owner": assigned,
        "observations_without_owner": len(entries) - assigned,
        "delegated_observations": delegated,
        "direct_documented_import_observations": documented,
        "external_editor_application_observations": editor,
        "erased_type_import_observations": erased,
        "direct_documented_call_observations": direct_calls,
        "direct_documented_read_observations": direct_reads,
        "product_css_observations": product_properties,
        "installed_product_route_observations": product_requests,
        "remaining_observations_for_review": pending,
        "remaining_expressions_for_review": len(groups),
        "documented_import_sites": {
            binding: {path: sorted(lines) for path, lines in sorted(sites.items())}
            for binding, sites in sorted(public_imports.items())
        },
        "assigned_interactions": len(set(interactions.values())),
        "unassigned_expressions": len(unassigned),
        "unassigned_expressions_in_multiple_sources": sum(
            len(paths) > 1 for paths in unassigned.values()
        ),
        "review": [
            {
                "kind": kind,
                "expression": expression,
                "source_count": len(sites),
                "sites": {path: sorted(lines) for path, lines in sorted(sites.items())},
            }
            for (kind, expression), sites in groups
        ],
    }
    destination.write_text(json.dumps(result, indent=2), encoding="utf-8")
