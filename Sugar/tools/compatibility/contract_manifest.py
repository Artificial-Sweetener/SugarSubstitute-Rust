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
"""Read installed-host contracts and resolve their owners from historical registrations."""

from __future__ import annotations

import json
import tomllib
from collections.abc import Iterable
from pathlib import Path
from typing import NotRequired, TypedDict

from tools.compatibility.exclusion import Exclusion, read_exclusion

SUPPORT = Path(__file__).resolve().parents[2] / "tests/comfy_contract/support"


class WitnessRule(TypedDict):
    """State what the measurements behind one required outcome must show.

    In each of `contexts` every one of `subjects` must have been measured under its own
    center with positive height and at least its smallest usable width. Each effect
    requires the requested value at every source listed in `readbacks`, in order.
    """

    contexts: list[dict[str, str | int | bool]]
    subjects: list[str]
    effects: NotRequired[list[str]]
    readbacks: NotRequired[list[str]]
    min_width: NotRequired[int]
    min_widths: NotRequired[dict[str, int]]


class AddressRule(TypedDict):
    """Name the local node ID a scenario asks several graphs to share."""

    requested: list[int]


class Condition(TypedDict):
    """Name what a scenario goes through, or what no scenario exercises yet.

    `steps` are the values the scenario must record, read back from the host, in order; the
    compatibility report withholds a pass whose record lacks one. `unproven` excludes a
    condition the contract's proof does not cover, with its reason, owner and review date, so a
    pass is never read as covering it.
    """

    steps: NotRequired[list[dict[str, object]]]
    unproven: NotRequired[dict[str, object]]


class Absence(TypedDict):
    """Name the host readings that mean the host does not carry an optional form.

    A scenario that leaves the form unexercised records what it read from the host; the
    compatibility report admits the absence only when the record holds every value in `shows`.
    """

    shows: dict[str, object]


class Evidence(TypedDict):
    """Describe each attachment in order and any relationship between observations."""

    kind: str
    states: NotRequired[list[str | dict[str, str]]]
    outcomes: NotRequired[list[str | dict[str, str]]]
    relation: NotRequired[str]


class LiveContract(TypedDict):
    """Link a real-host scenario to all production owners used by selection and incident reports."""

    id: str
    test: str
    owners: list[str]
    evidence: Evidence
    case_prefixes: NotRequired[list[str]]
    required_outcomes: NotRequired[list[str]]
    witnesses: NotRequired[dict[str, WitnessRule]]
    addresses: NotRequired[AddressRule]
    conditions: NotRequired[dict[str, Condition]]
    # Keyed by the behavior, as listed in host-behaviors.json, that a host may not carry.
    absences: NotRequired[dict[str, Absence]]
    assumption: str
    repair: str
    registered_commands: NotRequired[list[str]]
    appearance_states: NotRequired[list[str]]
    # Checks the installed host's startup or environment rather than one adapter's path, so it
    # runs on every host whatever forms the adapters resolved to.
    environment: NotRequired[bool]
    appearance_reference: NotRequired[str]
    includes_registered_handlers: NotRequired[bool]
    activation_edge: NotRequired[tuple[str, str]]
    recorded_profile_directory: NotRequired[str]


def _condition_subject(contract: str, name: str) -> str:
    return f"host-contracts.toml: {contract} condition {name}"


def _reviewed_conditions(rule: LiveContract) -> None:
    """Refuse a condition that names neither its steps nor its exclusion, or both."""
    for name, condition in rule.get("conditions", {}).items():
        steps = condition.get("steps")
        stated = (
            isinstance(steps, list)
            and bool(steps)
            and all(isinstance(step, dict) and step for step in steps)
        )
        excluded = "unproven" in condition
        if set(condition) - {"steps", "unproven"} or stated == excluded:
            raise ValueError(
                f"{rule['id']}: condition {name} names either the steps its scenario records"
                " or, in unproven, why no scenario exercises it, who reviews that and by when"
            )
        if excluded:
            read_exclusion(_condition_subject(rule["id"], name), condition["unproven"])


def condition_exclusions(contracts: Iterable[LiveContract]) -> list[Exclusion]:
    """Return each condition no scenario exercises, with who reviews that and by when."""
    return [
        read_exclusion(_condition_subject(rule["id"], name), condition["unproven"])
        for rule in contracts
        for name, condition in rule.get("conditions", {}).items()
        if "unproven" in condition
    ]


def _reviewed_absences(rule: LiveContract) -> None:
    """Refuse an optional form whose absence no host reading would show."""
    for behavior, absence in rule.get("absences", {}).items():
        shows = absence.get("shows")
        if set(absence) != {"shows"} or not isinstance(shows, dict) or not shows:
            raise ValueError(
                f"{rule['id']}: absence {behavior} names, in shows, the host readings that"
                " mean the form is absent"
            )


def _reviewed_evidence(rule: LiveContract) -> None:
    """Require an explicit proof and a readable type for every declared measurement."""
    proof = rule.get("evidence")
    message = f"{rule['id']}: invalid or missing evidence declaration"
    if (
        not proof
        or not isinstance(proof, dict)
        or set(proof) - {"kind", "states", "outcomes", "relation"}
    ):
        raise ValueError(message)
    kind = proof.get("kind")
    states, outcomes = proof.get("states", []), proof.get("outcomes", [])
    if not isinstance(states, list) or not isinstance(outcomes, list):
        raise ValueError(message)
    relation = proof.get("relation")
    if relation not in (
        None,
        "identity",
        "call",
        "saved-file",
        "queue",
        "toast",
        "selection",
        "refresh",
    ):
        raise ValueError(message)
    transitions = any(form.get("steps") for form in rule.get("conditions", {}).values())
    stateful = bool(
        transitions
        or rule.get("required_outcomes")
        or rule.get("addresses")
        or relation in ("saved-file", "queue", "toast", "selection", "refresh")
    )
    if kind == "assertion":
        if len(proof) != 1 or stateful or rule.get("absences"):
            raise ValueError(message)
        return
    if kind != ("stateful" if stateful else "measured") or not states:
        raise ValueError(message)
    if outcomes and len(states) != len(outcomes):
        raise ValueError(message)
    if (
        relation and relation != "selection" or rule.get("required_outcomes")
    ) and not outcomes:
        raise ValueError(message)
    for shape in states + outcomes:
        if shape == "array":
            continue
        if not isinstance(shape, dict) or not shape:
            raise ValueError(message)
        for field, types in shape.items():
            if (
                not field
                or not isinstance(types, str)
                or set(types.split("|"))
                - {"string", "boolean", "number", "object", "array", "null"}
            ):
                raise ValueError(message)


def registered_route_handlers(support: Path = SUPPORT) -> dict[str, str]:
    """Return the registered route's source and qualified callable, independent of line numbers."""
    owners = json.loads((support / "registered-route-handlers.json").read_bytes())
    routes: dict[str, str] = {}
    for owner, bindings in owners.items():
        for route, handler in bindings.items():
            if route in routes:
                raise ValueError(
                    f"Multiple historical handlers for {route}: {routes[route]} and {owner}#{handler}"
                )
            routes[route] = f"{owner}#{handler}"
    return routes


def load_contracts(support: Path = SUPPORT) -> list[LiveContract]:
    """Expand the route owners for coverage, test selection, sharding and incident reports."""
    with (support / "host-contracts.toml").open("rb") as source:
        contracts: list[LiveContract] = tomllib.load(source)["contract"]
    for rule in contracts:
        if set(rule.get("witnesses", {})) != set(rule.get("required_outcomes", [])):
            raise ValueError(
                f"{rule['id']}: each required outcome needs one reviewed witness rule, and a"
                " witness rule needs its required outcome"
            )
        _reviewed_conditions(rule)
        _reviewed_absences(rule)
        _reviewed_evidence(rule)
        if rule.get("includes_registered_handlers"):
            handlers = registered_route_handlers(support)
            rule["owners"] = sorted(
                set(rule["owners"])
                | {value.partition("#")[0] for value in handlers.values()}
            )
    return contracts
