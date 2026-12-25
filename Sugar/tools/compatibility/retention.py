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
"""Hold a change to the proof and the review its base commit already had.

A register judges the change that edits it, so a change can lower its own bar: stop citing a
test that still runs, stop requiring a contract that still exists, let a class that lists its
reviewed sites cover its kind outright, or publish a member as documented beside the code that
reads it. Each is compared with the base commit and fails by name. A register the base did not
have is not compared.
"""

from __future__ import annotations

import tomllib
from collections.abc import Collection, Mapping, Sequence
from pathlib import Path
from typing import Any

from tools.compatibility.api_reference import (
    DOCUMENTED_FILE,
    DocumentedApi,
    load_documented,
)
from tools.compatibility.capabilities import (
    CAPABILITY_FILE,
    OWNERSHIP_FILE,
    read_registers,
    resolve_alias,
)
from tools.compatibility.characterization import test_declarations
from tools.compatibility.contact_review import REVIEW_FILE, load_classes
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import OwnedInteraction, interaction_for_touch
from tools.compatibility.review_base import review_base


def uncited_fixtures(previous: str, current: str) -> dict[tuple[str, str], str]:
    """Map each interaction and fixture its dependency's base owner cited to that dependency."""
    owners = {
        dependency: rule
        for rule in tomllib.loads(current).get("interaction", [])
        for dependency in rule["dependencies"]
    }
    uncited: dict[tuple[str, str], str] = {}
    for rule in tomllib.loads(previous).get("interaction", []):
        for dependency in sorted(rule["dependencies"]):
            # A dependency nothing claims any more is the owner policy's own finding.
            owner = owners.get(dependency)
            if owner is None:
                continue
            for fixture in set(rule["fixtures"]) - set(owner["fixtures"]):
                uncited.setdefault((owner["name"], fixture), dependency)
    return uncited


def existing_tests(root: Path, fixtures: Collection[str]) -> set[str]:
    """Return the fixtures that still name a test the tree declares."""
    files = {
        file
        for file in (fixture.partition("::")[0] for fixture in fixtures)
        if (root / file).is_file()
    }
    if not files:
        return set()
    return {
        f"{file}::{test['title']}"
        for file, tests in test_declarations(root, files).items()
        for test in tests
    }


def fixture_findings(
    uncited: Mapping[tuple[str, str], str], existing: Collection[str]
) -> list[str]:
    """Name each test an owner stopped citing while the test still exists."""
    return [
        f"{OWNERSHIP_FILE}: {name!r} no longer cites {fixture}, which still exists and "
        f"proved {dependency!r} at the base. Cite it again; a test that proves the "
        "dependency no longer is deleted, not left uncited."
        for (name, fixture), dependency in sorted(uncited.items())
        if fixture in existing
    ]


def _required(capability: Mapping[str, Any]) -> set[str]:
    return set(capability.get("outcomes", {}).get("required", []))


def dropped_outcomes(
    previous: str, current: str, contracts: Collection[str]
) -> list[str]:
    """Name each contract a capability stopped requiring while the contract still exists."""
    declaration = tomllib.loads(current)
    capabilities = declaration.get("capability", [])
    by_id = {capability["id"]: capability for capability in capabilities}
    by_interaction = {
        capability["interaction"]: capability for capability in capabilities
    }
    aliases = {
        alias["id"]: alias["canonical"] for alias in declaration.get("alias", [])
    }
    findings: list[str] = []
    for before in tomllib.loads(previous).get("capability", []):
        try:
            now = by_id.get(resolve_alias(before["id"], aliases, by_id))
        except ValueError:
            now = by_interaction.get(before["interaction"])
        if now is None:
            continue
        findings += [
            f"{CAPABILITY_FILE}: {now['id']} no longer requires {outcome}, a contract "
            "that still exists and proved it at the base. Require it again; an outcome "
            "is retired with its contract."
            for outcome in sorted((_required(before) - _required(now)) & set(contracts))
        ]
    return findings


def widened_classes(previous: str, current: str) -> list[str]:
    """Name each kind the base reviewed site by site that a class now covers outright."""
    listed = {
        kind
        for item in load_classes(previous)
        if item.sites is not None
        for kind in item.kinds
    }
    return [
        f"{REVIEW_FILE}: {item.id} covers every {kind!r}, which the base reviewed site "
        "by site. List its reviewed sites."
        for item in load_classes(current)
        if item.sites is None
        for kind in item.kinds
        if kind in listed
    ]


def self_documented(
    previous: DocumentedApi,
    current: DocumentedApi,
    entries: Sequence[Touch],
    interactions: Mapping[str, OwnedInteraction],
) -> list[str]:
    """Name each direct use that stands only on a documented entry the same change added."""
    owners = dict(interactions)
    sites: dict[tuple[str, int, int, str], str] = {}
    for entry in entries:
        excuse = current.excuses(entry)
        if (
            excuse is None
            or previous.excuses(entry) is not None
            or interaction_for_touch(entry, owners) is not None
        ):
            continue
        sites[(entry.path, entry.line, entry.column, excuse)] = (
            f"{entry.kind} {entry.assumption}"
        )
    return [
        f"{path}:{line}{f':{column}' if column else ''} {observation}: "
        f"{DOCUMENTED_FILE} gained {excuse} in the change that relies on it. Land the "
        "entry, reviewed against its source, in a change of its own first."
        for (path, line, column, excuse), observation in sorted(sites.items())
    ]


def review_retention(
    root: Path,
    support: Path,
    entries: Sequence[Touch],
    interactions: Mapping[str, OwnedInteraction],
) -> list[str]:
    """Compare each register with the base commit and return every reduction."""
    base = review_base(root)

    def earlier(name: str) -> str | None:
        return base.read((support / name).relative_to(root).as_posix())

    def current(name: str) -> str:
        return (support / name).read_text(encoding="utf-8")

    findings: list[str] = []
    if (previous := earlier(OWNERSHIP_FILE)) is not None:
        uncited = uncited_fixtures(previous, current(OWNERSHIP_FILE))
        findings += fixture_findings(
            uncited, existing_tests(root, {fixture for _, fixture in uncited})
        )
    if (previous := earlier(CAPABILITY_FILE)) is not None:
        findings += dropped_outcomes(
            previous, current(CAPABILITY_FILE), read_registers(support).contracts
        )
    if (previous := earlier(REVIEW_FILE)) is not None:
        findings += widened_classes(previous, current(REVIEW_FILE))
    if (previous := earlier(DOCUMENTED_FILE)) is not None:
        findings += self_documented(
            load_documented(previous),
            load_documented(current(DOCUMENTED_FILE)),
            entries,
            interactions,
        )
    return findings
