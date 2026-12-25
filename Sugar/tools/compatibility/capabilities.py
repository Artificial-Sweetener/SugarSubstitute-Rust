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
"""Declare each reviewed host capability once, linked to the registers that already name it.

`host-capabilities.toml` gives every owned interaction in `host-ownership.toml` a canonical
capability ID and says what it does to the host (operation, authority, safety), where it
applies, which contracts in `host-contracts.toml` prove it, and which modules may bind its
owner (its audience). The interaction keeps its
owner, dependencies and fixtures; the contract keeps its scenario. Nothing is restated:
capabilities reference both registers by their own identifiers, and the lookup views in
`host-capability-index.json` are generated from all three and checked for equality.
"""

from __future__ import annotations

import json
import tomllib
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from tools.compatibility.exclusion import (
    Exclusion,
    exclusion_findings,
    read_exclusion,
)

CAPABILITY_FILE = "host-capabilities.toml"
INDEX_FILE = "host-capability-index.json"
OWNERSHIP_FILE = "host-ownership.toml"
CONTRACT_FILE = "host-contracts.toml"
HOSTS_FILE = "reviewed-hosts.json"

OPERATIONS = frozenset(
    {"observe", "invoke", "mutate", "subscribe", "style", "request", "load", "register"}
)
AUTHORITIES = frozenset({"private", "documented"})
SAFETY = frozenset({"read-only", "reversible", "persistent"})
_FIELDS = frozenset(
    {
        "id",
        "interaction",
        "operation",
        "authority",
        "applicability",
        "safety",
        "outcomes",
        "consumers",
        "unproven",
    }
)


@dataclass(frozen=True, slots=True)
class Registers:
    """The registers a capability declaration links to, read once."""

    interactions: Mapping[str, Mapping[str, Any]]
    contracts: frozenset[str]
    frontends: frozenset[str]


def read_registers(support: Path) -> Registers:
    """Read the ownership, contract and host registers the declaration links to."""
    ownership = tomllib.loads((support / OWNERSHIP_FILE).read_text(encoding="utf-8"))
    contracts = tomllib.loads((support / CONTRACT_FILE).read_text(encoding="utf-8"))
    hosts = json.loads((support / HOSTS_FILE).read_text(encoding="utf-8"))
    return Registers(
        {item["name"]: item for item in ownership["interaction"]},
        frozenset(item["id"] for item in contracts["contract"]),
        frozenset(host["frontend"] for host in hosts["hosts"]),
    )


def owner_modules(support: Path) -> list[str]:
    """Every authored script module that owns a reviewed interaction."""
    ownership = tomllib.loads((support / OWNERSHIP_FILE).read_text(encoding="utf-8"))
    return sorted(
        {
            item["owner"]
            for item in ownership["interaction"]
            if item["owner"].endswith((".ts", ".js"))
        }
    )


def resolve_alias(name: str, aliases: Mapping[str, str], ids: Iterable[str]) -> str:
    """Follow an alias chain to its canonical capability, refusing cycles and dangling names."""
    canonical = set(ids)
    seen = [name]
    while seen[-1] not in canonical:
        target = aliases.get(seen[-1])
        if target is None:
            raise ValueError(f"alias {seen[0]} leads to unknown capability {seen[-1]}")
        if target in seen:
            raise ValueError(f"alias cycle: {' -> '.join([*seen, target])}")
        seen.append(target)
    return seen[-1]


def _shape(capability: Mapping[str, Any], registers: Registers) -> list[str]:
    name = capability.get("id", "<no id>")
    problems = [
        f"{name}: unknown field {field}" for field in sorted(set(capability) - _FIELDS)
    ]
    for field, allowed in (
        ("operation", OPERATIONS),
        ("authority", AUTHORITIES),
        ("safety", SAFETY),
    ):
        if capability.get(field) not in allowed:
            problems.append(f"{name}: {field} must be one of {sorted(allowed)}")
    operation = capability.get("operation")
    if (
        operation in ("mutate", "register", "style")
        and capability.get("safety") == "read-only"
    ):
        problems.append(f"{name}: {operation} cannot be read-only")
    applicability = capability.get("applicability")
    if not applicability or not set(applicability) <= registers.frontends:
        problems.append(f"{name}: applicability must name reviewed frontends")
    outcomes = capability.get("outcomes", {})
    if set(outcomes) - {"required", "optional"}:
        problems.append(f"{name}: outcomes are required or optional")
    for contract in [*outcomes.get("required", []), *outcomes.get("optional", [])]:
        if contract not in registers.contracts:
            problems.append(f"{name}: outcome {contract} is not in {CONTRACT_FILE}")
    if outcomes.get("required"):
        if "unproven" in capability:
            problems.append(f"{name}: a capability with a required outcome is proven")
    elif "unproven" not in capability:
        problems.append(
            f"{name}: name a required outcome, or exclude it in unproven with its "
            "reason, owner and review_by"
        )
    else:
        try:
            _exclusion(capability)
        except ValueError as error:
            problems.append(str(error))
    return problems


def _exclusion(capability: Mapping[str, Any]) -> Exclusion:
    return read_exclusion(
        f"{CAPABILITY_FILE}: {capability.get('id', '<no id>')}", capability["unproven"]
    )


def capability_exclusions(declaration: Mapping[str, Any]) -> list[Exclusion]:
    """Return each capability no contract proves, with who reviews that and by when."""
    return [
        _exclusion(capability)
        for capability in declaration.get("capability", [])
        if "unproven" in capability
    ]


def _indexed(capability: Mapping[str, Any]) -> dict[str, Any]:
    """Return what a capability declares, with its review date as the index writes it."""
    record = {key: capability[key] for key in sorted(capability) if key != "id"}
    if "unproven" in record:
        record["unproven"] = {
            **record["unproven"],
            "review_by": record["unproven"]["review_by"].isoformat(),
        }
    return record


def check_capabilities(
    declaration: Mapping[str, Any],
    registers: Registers,
    importers: Mapping[str, set[str]],
) -> list[str]:
    """Return every reason the declaration does not describe the registers and the source."""
    if declaration.get("schema_version") != 1:
        return [f"{CAPABILITY_FILE}: unsupported schema"]
    capabilities = declaration.get("capability", [])
    problems: list[str] = []
    ids: dict[str, str] = {}
    linked: dict[str, str] = {}
    owners: set[str] = set()
    for capability in capabilities:
        problems += _shape(capability, registers)
        name = capability.get("id", "")
        interaction = capability.get("interaction", "")
        if not name or name in ids:
            problems.append(f"duplicate or missing capability id {name!r}")
        ids[name] = interaction
        detail = registers.interactions.get(interaction)
        if detail is None:
            problems.append(
                f"{name}: interaction {interaction!r} is not in {OWNERSHIP_FILE}"
            )
            continue
        if interaction in linked:
            problems.append(
                f"{interaction!r} is declared by both {linked[interaction]} and {name}"
            )
        linked[interaction] = name
        owner = detail["owner"]
        owners.add(owner)
        # Imports establish the module boundary. Each operation exposed by the
        # module must retain that audience in its own by_consumer index entry.
        declared = set(capability.get("consumers", []))
        observed = importers.get(owner, set())
        problems += [
            f"{name}: {importer} binds {owner} but is missing from consumers"
            for importer in sorted(observed - declared)
        ]
        problems += [
            f"{name}: {consumer} is a declared consumer of {owner} but no longer binds it"
            for consumer in sorted(declared - observed)
        ]
    problems += [
        f"{OWNERSHIP_FILE} interaction {interaction!r} has no capability"
        for interaction in sorted(set(registers.interactions) - set(linked))
    ]
    aliases = declaration.get("alias", [])
    targets: dict[str, str] = {}
    for alias in aliases:
        old, new = alias.get("id", ""), alias.get("canonical", "")
        if old in ids or old in targets:
            problems.append(f"alias {old} is already a capability or another alias")
        targets[old] = new
    for old in targets:
        try:
            owner = registers.interactions[ids[resolve_alias(old, targets, ids)]][
                "owner"
            ]
        except (KeyError, ValueError) as error:
            problems.append(str(error).strip("'"))
            continue
        if owner not in owners:
            problems.append(f"alias {old} resolves to a capability with no owner")
    stray = sorted(owner for owner in importers if owner not in owners)
    problems += [
        f"{owner} is imported as an owner but owns no capability" for owner in stray
    ]
    return problems


def capability_index(
    declaration: Mapping[str, Any], registers: Registers
) -> dict[str, Any]:
    """Generate the lookup views from the declaration and the registers it links."""
    views: dict[str, dict[str, set[str]]] = {
        "by_dependency": defaultdict(set),
        "by_owner": defaultdict(set),
        "by_contract": defaultdict(set),
        "by_consumer": defaultdict(set),
    }
    for capability in declaration.get("capability", []):
        name = capability["id"]
        detail = registers.interactions[capability["interaction"]]
        views["by_owner"][detail["owner"]].add(name)
        for dependency in detail["dependencies"]:
            views["by_dependency"][dependency].add(name)
        for contract in capability["outcomes"].get("required", []):
            views["by_contract"][contract].add(name)
        for consumer in capability.get("consumers", []):
            views["by_consumer"][consumer].add(name)
    index: dict[str, Any] = {
        view: {key: sorted(values) for key, values in sorted(entries.items())}
        for view, entries in views.items()
    }
    index["aliases"] = {
        alias["id"]: alias["canonical"] for alias in declaration.get("alias", [])
    }
    aliases_of: dict[str, list[str]] = defaultdict(list)
    for alias, canonical in sorted(index["aliases"].items()):
        aliases_of[canonical].append(alias)
    # One resolved record per capability: what it declares, joined to what its registers say.
    index["by_id"] = {
        capability["id"]: {
            **_indexed(capability),
            "owner": registers.interactions[capability["interaction"]]["owner"],
            "forms": sorted(
                registers.interactions[capability["interaction"]]["dependencies"]
            ),
            "proof": {
                "fixtures": list(
                    registers.interactions[capability["interaction"]]["fixtures"]
                ),
                "contracts": sorted(capability["outcomes"].get("required", [])),
            },
            "aliases": aliases_of.get(capability["id"], []),
        }
        for capability in sorted(
            declaration.get("capability", []), key=lambda c: c["id"]
        )
    }
    return index


def review_capabilities(
    support: Path, importers: Mapping[str, set[str]], *, write: bool, today: date
) -> list[str]:
    """Check the declaration, its exclusions' review dates and its generated views.

    A refresh rewrites only the views.
    """
    declaration = tomllib.loads((support / CAPABILITY_FILE).read_text(encoding="utf-8"))
    registers = read_registers(support)
    problems = check_capabilities(declaration, registers, importers)
    if problems:
        return problems
    findings = exclusion_findings(capability_exclusions(declaration), today)
    rendered = json.dumps(capability_index(declaration, registers), indent=2) + "\n"
    index = support / INDEX_FILE
    if write:
        index.write_text(rendered, encoding="utf-8", newline="\n")
    elif not index.exists() or index.read_text(encoding="utf-8") != rendered:
        findings.append(f"{INDEX_FILE} is stale; regenerate it with --write-index")
    return findings
