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
"""Join each registered host interaction and command to its owner, callers and live contracts.

Each evidence source keeps its own field: compiler and Python observations come from the reviewed
host-dependencies index, owners from host-ownership.toml, contracts from host-contracts.toml with
expanded handler owners, and callers from the path-level import graph. A path match is reported
as a lead; nothing here records a passed assertion.
"""

from __future__ import annotations

import json
import re
import tomllib
from collections.abc import Mapping
from pathlib import Path

from tools.compatibility.census_scope import Diagnostic, Membership, known_review
from tools.compatibility.consumers import direct_consumers
from tools.compatibility.contract_manifest import load_contracts

COMMAND_ID = re.compile(r"""['"](SugarCubes\.[A-Z][A-Za-z]*)['"]""")


def _sugar(path: str) -> str:
    """Translate a Sugar-relative path to the repository-relative form."""
    return "Sugar/" + path


def interaction_records(
    sugar: Path, membership: Membership
) -> tuple[list[dict[str, object]], dict[str, object], list[Diagnostic]]:
    """Link every reviewed interaction owner to its evidence and runtime source to its leads."""
    support = sugar / "tests" / "comfy_contract" / "support"
    policy = tomllib.loads(
        (support / "host-ownership.toml").read_text(encoding="utf-8")
    )
    contacts: dict[str, list[str]] = json.loads(
        (support / "host-dependencies.json").read_text(encoding="utf-8")
    )
    scope: list[str] = json.loads(
        (support / "source-scope.json").read_text(encoding="utf-8")
    )
    contracts = load_contracts(support)
    contract_owners: dict[str, list[str]] = {}
    for contract in contracts:
        for owner in contract["owners"]:
            contract_owners.setdefault(owner, []).append(contract["id"])
    callers = direct_consumers(sugar, scope)
    owners: dict[str, list[str]] = {}
    records: list[dict[str, object]] = []
    problems: list[Diagnostic] = []
    for interaction in policy.get("interaction", []):
        owner = str(interaction["owner"])
        owners.setdefault(owner, []).append(str(interaction["name"]))
        present = _sugar(owner) in membership.files
        gaps = [
            gap
            for gap, missing in (
                (
                    "no direct live contract names the owner",
                    owner not in contract_owners,
                ),
                ("no first-party module imports the owner", not callers.get(owner)),
                ("the owner has no indexed host contact", owner not in contacts),
            )
            if missing
        ]
        if not present:
            problems.append(
                Diagnostic(
                    "removed owner link",
                    _sugar(owner),
                    f"Interaction {interaction['name']!r} names this owner, which is not in "
                    "the repository. Move the interaction to the module that now implements "
                    "its dependencies.",
                    "host-access",
                )
            )
        records.append(
            {
                "interaction": interaction["name"],
                "owner": _sugar(owner),
                "present": present,
                "dependencies": len(interaction.get("dependencies", [])),
                "fixtures": len(interaction.get("fixtures", [])),
                "contracts": sorted(contract_owners.get(owner, [])),
                "callers": len(callers.get(owner, ())),
                "contacts": len(contacts.get(owner, [])),
                "gaps": gaps,
            }
        )
    sources: dict[str, object] = {}
    for path in scope:
        evidence = {
            "contacts": len(contacts.get(path, [])),
            "owner": sorted(owners.get(path, [])),
            "contracts": sorted(contract_owners.get(path, [])),
            "callers": len(callers.get(path, ())),
        }
        evidence["uncovered"] = not any(evidence.values())
        sources[_sugar(path)] = evidence
    return records, sources, problems


def command_records(
    root: Path, membership: Membership, declarations: Mapping[str, object]
) -> tuple[dict[str, object], list[Diagnostic]]:
    """Require every registered command to be assigned to a contract and every assignment to exist."""
    table = declarations.get("commands", {})
    if not isinstance(table, dict):
        raise ValueError("[commands] must be a table")
    review = known_review(table["review"], "[commands]")
    registered: dict[str, str] = {}
    problems: list[Diagnostic] = []
    for source in table["sources"]:
        if source not in membership.files:
            problems.append(
                Diagnostic(
                    "missing command source",
                    source,
                    "A declared command registration module is not in the repository.",
                    review,
                )
            )
            continue
        text = (root / source).read_text(encoding="utf-8-sig")
        for match in COMMAND_ID.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            registered.setdefault(match[1], f"{source}:{line}")
    support = root / "Sugar" / "tests" / "comfy_contract" / "support"
    assigned: dict[str, list[str]] = {}
    for contract in load_contracts(support):
        for command in contract.get("registered_commands", []):
            assigned.setdefault(str(command), []).append(contract["id"])
    problems.extend(
        Diagnostic(
            "unassigned command",
            site,
            f"{command} is registered with Comfy, but no contract lists it under "
            "registered_commands, so no scenario must execute it.",
            review,
        )
        for command, site in sorted(registered.items())
        if command not in assigned
    )
    problems.extend(
        Diagnostic(
            "assigned command not registered",
            ", ".join(contracts),
            f"{command} is assigned to a contract but no declared module registers it.",
            review,
        )
        for command, contracts in sorted(assigned.items())
        if command not in registered
    )
    return {
        command: {
            "site": registered.get(command),
            "contracts": assigned.get(command, []),
        }
        for command in sorted(registered.keys() | assigned.keys())
    }, problems
