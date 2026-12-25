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
"""Review every way the source reaches past its reviewed boundary with ComfyUI.

Raw host contact must have its registered owner; every other observation without an owner or
documented status must be of a reviewed class; every worker the pack starts must be declared
and inert in the page that imports it; every route the backend registers
must be recorded, and every product address the source names must be one it registers; every
owned interaction must be a declared capability, and every module that binds an owner must be
that capability's declared consumer; everything a register excludes from proof must name its
owner and be within its review date; and no register may hold less proof or review than it
held at the base commit.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path

from tools.compatibility.capabilities import review_capabilities
from tools.compatibility.contact_review import review_contact
from tools.compatibility.contract_manifest import (
    condition_exclusions,
    load_contracts,
    registered_route_handlers,
)
from tools.compatibility.exclusion import exclusion_findings
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import OwnedInteraction
from tools.compatibility.product_routes import route_findings, scan_registrations
from tools.compatibility.raw_contact import review_raw_contact
from tools.compatibility.retention import review_retention
from tools.compatibility.route_consumers import (
    CONSUMER_FILE,
    consumer_findings,
    declared_consumers,
    provider_exclusions,
)
from tools.compatibility.worker_realm import (
    CENSUS_FILE,
    declared_workers,
    worker_findings,
)


def review_boundary(
    root: Path,
    support: Path,
    entries: Sequence[Touch],
    interactions: Mapping[str, OwnedInteraction],
    *,
    write_index: bool,
    today: date,
) -> list[str]:
    """Return every boundary finding.

    A refresh rewrites the generated capability index and deletes reviewed sites that no longer
    occur; it adds no reviewed site.
    """
    findings: list[str] = []
    for review in (review_raw_contact, review_retention):
        try:
            findings += review(root, support, entries, interactions)
        except ValueError as error:
            # Both reviews need the base commit; a clone that cannot name it says so once.
            if str(error) not in findings:
                findings.append(str(error))
    try:
        findings += review_contact(support, entries, interactions, write=write_index)
    except ValueError as error:
        findings.append(str(error))
    census = (support / CENSUS_FILE).read_text(encoding="utf-8")
    findings += worker_findings(entries, declared_workers(census))
    registrations, unresolved = scan_registrations(root)
    findings += unresolved
    recorded = registered_route_handlers(support)
    findings += route_findings(registrations, recorded, entries)
    try:
        consumers = declared_consumers(
            (support / CONSUMER_FILE).read_text(encoding="utf-8")
        )
    except ValueError as error:
        findings.append(str(error))
    else:
        findings += consumer_findings(root, consumers, recorded, entries)
        findings += exclusion_findings(provider_exclusions(consumers), today)
    try:
        findings += exclusion_findings(
            condition_exclusions(load_contracts(support)), today
        )
    except ValueError as error:
        findings.append(str(error))
    importers: dict[str, set[str]] = {}
    for entry in entries:
        if entry.kind == "owner import":
            importers.setdefault(entry.assumption, set()).add(entry.path)
    findings += review_capabilities(support, importers, write=write_index, today=today)
    return findings
