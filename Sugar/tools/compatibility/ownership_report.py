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
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import asdict
from pathlib import Path

from tools.testing.model import TestPolicy
from tools.testing.selection import select_paths

from .consumers import reachable_modules
from .contact_review import ContactClass, explaining_class
from .contract_manifest import LiveContract, registered_route_handlers
from .api_reference import documented_call, documented_import, documented_read
from .observation import Touch
from .ownership import OwnedInteraction, interaction_for_touch
from .route_consumers import route_consumers


def write_interface_report(
    destination: Path,
    policy: TestPolicy,
    interactions: dict[str, OwnedInteraction],
    contracts: list[LiveContract],
    entries: Sequence[Touch],
) -> None:
    """Index reviewed interfaces with direct module consumers and downstream proof obligations."""
    dependencies = policy.host_dependencies
    if dependencies is None:
        raise ValueError(
            "Interface reporting requires the reviewed production dependency scope"
        )
    consumers = dependencies.callers
    scoped_probes: dict[OwnedInteraction, list[dict[str, str]]] = defaultdict(list)
    for entry in entries:
        if entry.scope_source and (owner := interaction_for_touch(entry, interactions)):
            scoped_probes[owner].append(
                {
                    "query": entry.assumption,
                    "scope_source": entry.scope_source,
                    "query_source": f"{entry.path}:{entry.line}:{entry.column}",
                }
            )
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
                **(
                    {"scoped_dom_queries": scoped_probes[interaction]}
                    if interaction in scoped_probes
                    else {}
                ),
            }
        )
    destination.write_text(json.dumps(interface_report, indent=2), encoding="utf-8")


def write_scope_review(
    destination: Path,
    scope: Sequence[str],
    entries: Sequence[Touch],
    interactions: dict[str, OwnedInteraction],
    classes: Sequence[ContactClass],
    *,
    bundled_theme_properties: dict[str, list[dict[str, object]]] | None = None,
) -> None:
    """Account for every scanned source and group the sites reviewed one by one.

    `classes` is the reviewed-contact register: an observation without an owner is counted
    under the class that accounts for it. The observations a class lists site by site, and
    any that nothing accounts for, are grouped by expression with their source sites.
    """
    indexed: set[str] = set()
    assigned = 0
    delegated = 0
    documented = 0
    direct_calls = 0
    direct_reads = 0
    product_requests = 0
    unexplained = 0
    by_kind = {kind: item for item in classes for kind in item.kinds}
    by_class: Counter[str] = Counter()
    handlers = registered_route_handlers()
    exact_routes, clients = route_consumers(entries, handlers)
    public_imports: dict[str, dict[str, set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    unassigned: dict[tuple[str, str], set[str]] = defaultdict(set)
    pending_sites: dict[tuple[str, str], dict[str, set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    pending: list[Touch] = []
    member_declarations: dict[str, dict[str, list[str]]] = defaultdict(
        lambda: defaultdict(list)
    )
    editor_fields: dict[str, dict[str, list[str]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for entry in entries:
        indexed.add(entry.path)
        interaction = interaction_for_touch(entry, interactions)
        if interaction is not None:
            assigned += 1
            delegated += int(interaction.owner != entry.path)
        else:
            unassigned[entry.kind, entry.assumption].add(entry.path)
            if documented_call(entry):
                direct_calls += 1
            elif documented_read(entry):
                direct_reads += 1
            elif public := documented_import(entry):
                documented += 1
                public_imports[public[0]][entry.path].add(entry.line)
            elif entry.kind == "host member" and entry.editor_schema_field:
                editor_fields[entry.editor_schema_field][
                    entry.member_declaration
                ].append(f"{entry.path}:{entry.line}:{entry.column}")
            else:
                item = explaining_class(by_kind, entry)
                product_requests += entry in exact_routes
                if item is None:
                    unexplained += 1
                else:
                    by_class[item.id] += 1
                    # A request that matches no single registered route stays visible.
                    if item.sites is None and (
                        entry.kind != "extension request path" or entry in exact_routes
                    ):
                        continue
                pending.append(entry)
                if entry.member_declaration:
                    member_declarations[entry.member_declaration][
                        entry.assumption
                    ].append(f"{entry.path}:{entry.line}:{entry.column}")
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
        "direct_documented_call_observations": direct_calls,
        "direct_documented_read_observations": direct_reads,
        "observations_by_class": dict(sorted(by_class.items())),
        "unexplained_observations": unexplained,
        "bundled_theme_properties": bundled_theme_properties or {},
        "installed_product_route_observations": product_requests,
        "installed_product_routes": {
            route: {"handler": handlers[route], **clients[route]}
            for route in sorted(handlers)
        },
        "released_editor_field_observations": sum(
            len(sites)
            for declarations in editor_fields.values()
            for sites in declarations.values()
        ),
        "released_editor_field_sites": dict(sorted(editor_fields.items())),
        "listed_observations": len(pending),
        "listed_declared_members": dict(sorted(member_declarations.items())),
        **overlapping_source_sites(entries, pending, interactions),
        "listed_expressions": len(groups),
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


def overlapping_source_sites(
    entries: Sequence[Touch],
    pending: Sequence[Touch],
    interactions: dict[str, OwnedInteraction],
) -> dict[str, object]:
    """Keep every distinct assumption visible when multiple scans identify the very same syntax.

    `pending` holds the observations reported site by site.
    """
    groups: dict[tuple[str, int, int, int, int], list[Touch]] = defaultdict(list)
    for entry in entries:
        if entry.column and entry.end_line and entry.end_column:
            groups[
                entry.path, entry.line, entry.column, entry.end_line, entry.end_column
            ].append(entry)
    for_review = set(pending)
    overlaps = []
    located = 0
    pending_with_span = 0
    for (path, line, column, end_line, end_column), group in sorted(groups.items()):
        count = sum(entry in for_review for entry in group)
        if not count:
            continue
        located += 1
        pending_with_span += count
        if len(group) < 2:
            continue
        overlaps.append(
            {
                "path": path,
                "line": line,
                "column": column,
                "end_line": end_line,
                "end_column": end_column,
                "observations": [
                    {
                        "kind": item.kind,
                        "assumption": item.assumption,
                        "listed": item in for_review,
                        "reviewed_interaction": (
                            owner.name
                            if (owner := interaction_for_touch(item, interactions))
                            else None
                        ),
                    }
                    for item in sorted(group)
                ],
            }
        )
    return {
        "listed_compiler_spans": located,
        "listed_observations_with_compiler_span": pending_with_span,
        "listed_observations_without_compiler_span": len(pending) - pending_with_span,
        "overlapping_source_sites": overlaps,
    }
