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
"""Refuse Comfy contact that neither an owning adapter nor the documented API accounts for.

Contact with ComfyUI outside its documented extension API belongs to the adapter registered for
it in `host-ownership.toml`. A site that matches a reviewed signature and has no owner fails in
every file, and its finding names the site and the remedy. The owner policy is itself held to the
merge base: a change may not drop a review signature, a protected kind or the owner of a
dependency the source still uses.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path

from tools.compatibility.observation import Touch
from tools.compatibility.ownership import (
    OwnedInteraction,
    check_policy_weakening,
    pending_entries,
)
from tools.compatibility.review_base import review_base

POLICY_FILE = "host-ownership.toml"


def _where(entry: Touch) -> str:
    location = f"{entry.line}:{entry.column}" if entry.column else str(entry.line)
    scope = f" in {entry.enclosing}" if entry.enclosing else ""
    return f"{entry.path}:{location} {entry.kind} {entry.assumption}{scope}"


def raw_contact_findings(pending: Sequence[Touch]) -> list[str]:
    """Name each unowned site once with what to do about it."""
    sites: dict[tuple[str, int, int, str, str], Touch] = {}
    for entry in pending:
        key = (entry.path, entry.line, entry.column, entry.kind, entry.assumption)
        # Two scanners can report one site; keep the report that names its declaration.
        if key not in sites or (entry.enclosing and not sites[key].enclosing):
            sites[key] = entry
    return [
        f"{_where(entry)}: raw Comfy contact. Call the owning adapter, or add one with "
        f"its [[interaction]] in {POLICY_FILE}."
        for _, entry in sorted(sites.items())
    ]


def review_raw_contact(
    root: Path,
    support: Path,
    entries: Sequence[Touch],
    interactions: Mapping[str, OwnedInteraction],
) -> list[str]:
    """Hold the source to its owners, and the owner policy to the merge base."""
    register = support / POLICY_FILE
    policy = register.read_text(encoding="utf-8")
    findings = raw_contact_findings(
        pending_entries(policy, entries, dict(interactions))
    )
    earlier = review_base(root).read(register.relative_to(root).as_posix())
    if earlier is not None:
        try:
            check_policy_weakening(
                policy,
                earlier,
                frozenset(f"{entry.kind} {entry.assumption}" for entry in entries),
            )
        except ValueError as error:
            findings.append(str(error))
    return findings
