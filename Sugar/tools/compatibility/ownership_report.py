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

from tools.testing.model import TestPolicy
from tools.testing.selection import select_paths

from .consumers import reachable_modules
from .contract_manifest import LiveContract, registered_route_handlers
from .api_reference import documented_call, documented_import, documented_read
from .observation import Touch
from .ownership import OwnedInteraction, interaction_for_touch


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


def route_consumers(
    entries: Sequence[Touch], handlers: dict[str, str]
) -> tuple[set[Touch], dict[str, dict[str, list[str]]]]:
    """Join exact client verbs to recorded handlers; retain unresolved methods as possible callers."""
    by_path: dict[str, list[str]] = defaultdict(list)
    for route in handlers:
        template = route.partition(" ")[2]
        by_path[re.sub(r"\{[^}]+\}", "{}", template)].append(route)
    exact: set[Touch] = set()
    consumers: dict[str, dict[str, list[str]]] = {
        route: {"exact": [], "possible": []} for route in handlers
    }
    for entry in entries:
        if entry.kind != "extension request path":
            continue
        method, _, address = entry.assumption.partition(" ")
        path = re.split(r"[?#]", address, maxsplit=1)[0]
        candidates = by_path.get(path, [])
        registered_method = method
        if method == "HEAD" and not any(r.startswith("HEAD ") for r in candidates):
            registered_method = "GET"
        matches = [
            route
            for route in candidates
            if method == "*" or route.partition(" ")[0] == registered_method
        ]
        proven = method != "*" and len(matches) == 1
        if proven:
            exact.add(entry)
        for route in matches:
            consumers[route]["exact" if proven else "possible"].append(
                f"{entry.path}:{entry.line}:{entry.column} {entry.assumption}"
            )
    return exact, consumers


def write_scope_review(
    destination: Path,
    scope: Sequence[str],
    entries: Sequence[Touch],
    interactions: dict[str, OwnedInteraction],
    *,
    bundled_theme_properties: dict[str, list[dict[str, object]]] | None = None,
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
    prompt_widgets = 0
    browser_canvas = 0
    product_requests = 0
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
            if entry.kind in {
                "product CSS custom property",
                "product CSS property pattern",
                "product theme role",
            }:
                product_properties += 1
            elif entry in exact_routes:
                product_requests += 1
            elif documented_call(entry):
                direct_calls += 1
            elif documented_read(entry):
                direct_reads += 1
            elif entry.kind in {
                "prompt editor widget lookup",
                "prompt editor widget element",
            }:
                prompt_widgets += 1
            elif entry.kind == "host member" and entry.editor_schema_field:
                editor_fields[entry.editor_schema_field][
                    entry.member_declaration
                ].append(f"{entry.path}:{entry.line}:{entry.column}")
            elif entry.kind == "browser canvas operation":
                browser_canvas += 1
            elif entry.kind == "editor application member":
                editor += 1
            elif entry.kind == "frontend type import":
                erased += 1
            elif public := documented_import(entry):
                documented += 1
                public_imports[public[0]][entry.path].add(entry.line)
            else:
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
        "external_editor_application_observations": editor,
        "erased_type_import_observations": erased,
        "direct_documented_call_observations": direct_calls,
        "direct_documented_read_observations": direct_reads,
        "product_css_observations": product_properties,
        "bundled_theme_properties": bundled_theme_properties or {},
        "browser_canvas_observations": browser_canvas,
        "prompt_widget_observations": prompt_widgets,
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
        "remaining_observations_for_review": len(pending),
        "declared_members_for_review": dict(sorted(member_declarations.items())),
        **overlapping_source_sites(entries, pending, interactions),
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


def overlapping_source_sites(
    entries: Sequence[Touch],
    pending: Sequence[Touch],
    interactions: dict[str, OwnedInteraction],
) -> dict[str, object]:
    """Keep every distinct assumption visible when multiple scans identify the very same syntax."""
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
                        "requires_review": item in for_review,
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
        "pending_compiler_spans": located,
        "pending_observations_with_compiler_span": pending_with_span,
        "pending_observations_without_compiler_span": len(pending) - pending_with_span,
        "overlapping_source_sites": overlaps,
    }
