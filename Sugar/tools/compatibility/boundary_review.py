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

Raw host contact must be owned or recorded as debt the merge base had; every worker the pack
starts must be declared and inert in the page that imports it; every route the backend registers
must be recorded, and every product address the source names must be one it registers; every
owned interaction must be a declared capability, and every module that binds an owner must be
that capability's declared consumer.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path

from tools.compatibility.capabilities import review_capabilities
from tools.compatibility.contract_manifest import registered_route_handlers
from tools.compatibility.host_debt import review_host_access
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import OwnedInteraction, pending_entries
from tools.compatibility.product_routes import route_findings, scan_registrations
from tools.compatibility.route_consumers import (
    CONSUMER_FILE,
    consumer_findings,
    declared_consumers,
)
from tools.compatibility.worker_realm import (
    CENSUS_FILE,
    declared_workers,
    worker_findings,
)

POLICY_FILE = "host-ownership.toml"


def review_boundary(
    root: Path,
    support: Path,
    entries: Sequence[Touch],
    interactions: Mapping[str, OwnedInteraction],
    *,
    prune: bool,
    today: date,
) -> list[str]:
    """Return every boundary finding; a refresh may only delete debt records that are gone."""
    policy = (support / POLICY_FILE).read_text(encoding="utf-8")
    try:
        findings = review_host_access(
            root,
            support,
            pending_entries(policy, entries, dict(interactions)),
            frozenset(f"{entry.kind} {entry.assumption}" for entry in entries),
            prune=prune,
            today=today,
        )
    except ValueError as error:
        findings = [str(error)]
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
    importers: dict[str, set[str]] = {}
    for entry in entries:
        if entry.kind == "owner import":
            importers.setdefault(entry.assumption, set()).add(entry.path)
    findings += review_capabilities(support, importers, write=prune)
    return findings
