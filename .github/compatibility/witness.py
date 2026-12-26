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
"""Admit a scenario's evidence only when its measurements satisfy the reviewed register.

A scenario measures and the contract register states what a measurement must show. A passing
assertion with a projection of true flags says nothing about which control produced them, so a
required outcome stands on witnesses: the control the scenario addressed, the element the host
put under it, its size, and for an action the value asked for with every place it was read back.
The same rule judges a fresh shard, the first alert and kept evidence a later run recalls.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from typing import Any, Protocol

# The capture shape these rules read. Evidence captured in another shape is never admitted, and
# the reuse identity names it so such evidence is not recalled either.
EVIDENCE_SCHEMA = 4

PRESERVED = "preserved"
REASSIGNED = "reassigned"
LIVE = "live"
SIMULATED = "simulated"
EXERCISED = "exercised"
UNPROVEN = "unproven"
# What a host showed that the contract claims in full; every other mode withholds part of it.
CLAIMED_IN_FULL = frozenset({PRESERVED, EXERCISED})


class Capture(Protocol):
    """The measurements one scenario attached in one browser."""

    @property
    def host_states(self) -> tuple[Any, ...]:
        """Raw host measurements, one per projection."""

    @property
    def measured_outcomes(self) -> tuple[Any, ...]:
        """Outcome projections compared between hosts."""


def _same(left: object, right: object) -> bool:
    """Compare two measured values as the JSON they were captured in, so 1 is never true."""
    return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)


def _in_context(witness: dict[str, Any], context: dict[str, Any]) -> bool:
    observed = witness.get("context")
    return isinstance(observed, dict) and all(
        key in observed and _same(observed[key], value)
        for key, value in context.items()
    )


def _number(value: object) -> bool:
    """Accept finite JSON numbers without treating a boolean as a dimension or value."""
    return type(value) is int or (isinstance(value, float) and math.isfinite(value))


def _received(witness: dict[str, Any], subject: str, min_width: float) -> bool:
    """Tell whether the addressed control itself was under the measurement at a usable size."""
    width = witness.get("width")
    height = witness.get("height")
    return (
        witness.get("subject") == subject
        and witness.get("receiver") == subject
        and _number(width)
        and width >= min_width
        and _number(height)
        and height > 0
        and witness.get("clipped", False) is False
    )


def _took_effect(witness: dict[str, Any], readbacks: list[str]) -> bool:
    """Tell whether every place the value was read back from holds the value asked for."""
    requested, readings = witness.get("requested"), witness.get("observed")
    return (
        (_number(requested) or (isinstance(requested, str) and bool(requested.strip())))
        and bool(readbacks)
        and isinstance(readings, list)
        and len(readings) == len(readbacks)
        and all(_same(reading, requested) for reading in readings)
    )


def _described(context: dict[str, Any]) -> str:
    return ", ".join(f"{key} {value}" for key, value in context.items()) or "any state"


def _shows(recorded: object, declared: dict[str, Any]) -> bool:
    """Tell whether a recorded step holds every value a declared step names."""
    return isinstance(recorded, dict) and all(
        key in recorded and _same(recorded[key], value)
        for key, value in declared.items()
    )


def exercised_conditions(
    rule: dict[str, Any] | None,
) -> dict[str, list[dict[str, Any]]]:
    """Return the steps of each condition a contract's scenario has to show it went through."""
    declared = rule.get("conditions", {}) if rule else {}
    return {
        name: condition["steps"]
        for name, condition in declared.items()
        if "steps" in condition
    }


def unproven_conditions(rule: dict[str, Any] | None) -> dict[str, str]:
    """Return each condition no scenario exercises, with why, who reviews that and by when."""
    declared = rule.get("conditions", {}) if rule else {}
    return {
        name: (
            f"{excluded['reason']} Reviewed by {excluded['owner']} "
            f"by {excluded['review_by'].isoformat()}."
        )
        for name, condition in declared.items()
        if (excluded := condition.get("unproven"))
    }


def condition_gap(capture: Capture, rule: dict[str, Any] | None) -> str | None:
    """Name the first declared step the scenario's own record of its run does not show.

    A selected scenario says which case ran, never which conditions it went through. Each
    condition is a reviewed sequence of steps holding the values read back from the host, and
    the record must show them in that order; steps recorded between them are ignored.
    """
    declared = exercised_conditions(rule)
    if not declared:
        return None
    states = capture.host_states
    recorded = (
        states[0].get("conditions")
        if len(states) == 1 and isinstance(states[0], dict)
        else None
    )
    if not isinstance(recorded, dict):
        return "no condition record"
    for name, steps in declared.items():
        shown = recorded.get(name)
        if not isinstance(shown, list):
            return f"{name} was not exercised"
        reached = 0
        for step in steps:
            later = range(reached, len(shown))
            found = next((at for at in later if _shows(shown[at], step)), None)
            if found is None:
                return f"{name} did not reach {_described(step)}"
            reached = found + 1
    return None


def absence_gap(
    capture: Capture, rule: dict[str, Any] | None, behaviors: set[str]
) -> str | None:
    """Say why the host readings do not show a form the scenario reports absent, or None.

    A scenario that leaves an optional form unexercised says so itself, which shows nothing
    about the host. The contract's ``absences`` name, for each such behavior, the readings that
    mean the host does not carry the form; the scenario records what it read from the host and
    only a record holding those values is admitted.
    """
    declared = rule.get("absences", {}) if rule else {}
    states = capture.host_states
    recorded = (
        states[0].get("absences")
        if len(states) == 1 and isinstance(states[0], dict)
        else None
    )
    for behavior in sorted(behaviors):
        if behavior not in declared:
            return f"{behavior} is not a registered optional form"
        shows = declared[behavior]["shows"]
        read = recorded.get(behavior) if isinstance(recorded, dict) else None
        if not _shows(read, shows):
            return f"{behavior} is not shown absent by {_described(shows)}"
    return None


def outcome_gap(witnesses: object, rule: dict[str, Any]) -> str | None:
    """Name the first declared state and subject an outcome's witnesses leave unproven."""
    records = (
        [witness for witness in witnesses if isinstance(witness, dict)]
        if isinstance(witnesses, list)
        else []
    )
    for context in rule["contexts"]:
        present = [witness for witness in records if _in_context(witness, context)]
        for subject in rule["subjects"]:
            # A width of zero is a valid state for some controls, so the smallest usable size
            # is part of each reviewed rule and never a global threshold.
            min_width = rule.get("min_widths", {}).get(
                subject, rule.get("min_width", 1)
            )
            received = [
                witness for witness in present if _received(witness, subject, min_width)
            ]
            if not received:
                return f"{subject} was not received in {_described(context)}"
            if subject in rule.get("effects", ()) and not any(
                _took_effect(witness, rule.get("readbacks", [])) for witness in received
            ):
                return f"{subject} shows no effect in {_described(context)}"
    return None


def _matches(value: Any, shape: str | dict[str, str]) -> bool:
    if shape == "array":
        return isinstance(value, list) and bool(value)
    if not isinstance(value, dict) or not isinstance(shape, dict):
        return False
    names = {
        dict: "object",
        list: "array",
        str: "string",
        bool: "boolean",
        type(None): "null",
    }
    for key, allowed in shape.items():
        if key not in value:
            return False
        measured = value[key]
        kind = "number" if _number(measured) else names.get(type(measured))
        if kind not in allowed.split("|"):
            return False
    return True


def _restored(name: str, state: dict[str, Any], outcome: dict[str, Any]) -> bool:
    authority = name.partition(" ")[0]
    file, before, actual = state["file"], state["before"], state["actual"]
    path, modified = file.get("path"), file.get("modified")
    original = "Native file swatch swatch"
    title = original if authority == "file" else "Desktop recovery swatch"
    paths = before.get("paths")
    return (
        authority in {"checkpoint", "file"}
        and state["authority"] == authority
        and _number(modified)
        and (
            (modified > state["capturedAt"])
            if authority == "file"
            else (modified < state["capturedAt"])
        )
        and isinstance(path, str)
        and bool(path)
        and isinstance(paths, list)
        and path in paths
        and len(paths) > 1
        and before.get("active") == actual.get("active") == path
        and before.get("temporary") is False
        and before.get("modified") == modified
        and before.get("title") == original
        and actual.get("title") == title
        and actual.get("paths") == paths
        and _same(state["same"], {"active": True, "peers": True})
        and _same(
            outcome,
            {
                "authority": authority,
                "same": state["same"],
                "active": True,
                "orderPreserved": True,
                "title": title,
            },
        )
    )


def _related(relation: str, name: str, state: Any, outcome: Any) -> bool:
    if relation == "identity":
        return _same(state, outcome)
    if relation == "saved-file":
        return _restored(name, state, outcome)
    if relation == "queue":
        expected = {
            "phases": [
                "captured",
                "prepared",
                "accepted",
                "captured",
                "prepared",
                "rejected",
            ],
            "matched": True,
            "rejected": True,
            "retained": True,
            "calls": 3,
            "distinct": True,
            "errors": [],
        }
        return _same(state, expected) and _same(outcome, expected)
    if relation == "call":
        return (
            bool(state["case"])
            and name.startswith(state["case"] + " ")
            and state["case"] == outcome["call"]
            and state["accepted"] is outcome["accepted"] is True
        )
    if relation == "toast":
        return (
            _same(outcome, {"shown": 1, "remaining": 0})
            and _same(state["shown"], 1)
            and _same(state["remaining"], 0)
        )
    if relation == "selection":
        return (
            state["selected"].get("hidden") is True
            and state["released"].get("hidden") is False
        )
    if relation == "refresh":
        return (
            state["before"].get("includes") is False
            and state["after"].get("includes") is True
            and state["before"].get("selected")
            == state["after"].get("selected")
            is not None
            and state["chosen"].get("selected") == state["filename"]
            and state["notifications"] == state["reported"] == 0
            and all(
                outcome[key] is True
                for key in (
                    "backend",
                    "absentBefore",
                    "refreshed",
                    "oldSelection",
                    "stable",
                    "visible",
                    "applied",
                )
            )
        )
    return False


def measurement_gap(name: str, capture: Capture, proof: dict[str, Any]) -> str | None:
    """Check each declared attachment and relationship independently of the other host."""
    states, outcomes = capture.host_states, capture.measured_outcomes
    for field, values in (("states", states), ("outcomes", outcomes)):
        expected = proof.get(field, [])
        if len(values) != len(expected):
            return f"expected {len(expected)} {field}, observed {len(values)}"
        for number, (value, shape) in enumerate(zip(values, expected), 1):
            if not _matches(value, shape):
                return f"{field} attachment {number} does not match {shape}"
    if relation := proof.get("relation"):
        if not _related(relation, name, states[0], outcomes[0] if outcomes else None):
            return f"measurements do not establish {relation}"
    return None


def evidence_gap(capture: Capture, rule: dict[str, Any] | None) -> str | None:
    """Say why a contract's required outcomes are not admitted, or None when they are."""
    required = rule.get("required_outcomes", []) if rule else []
    if not rule or not required:
        return None
    states, outcomes = capture.host_states, capture.measured_outcomes
    if len(states) != 1 or not isinstance(states[0], dict) or not states[0]:
        return "one raw measurement is required"
    if len(outcomes) != 1 or not isinstance(outcomes[0], dict):
        return "one outcome projection is required"
    recorded = states[0].get("witnesses")
    for key in required:
        if outcomes[0].get(key) is not True:
            return f"{key} is not true"
        declared = rule.get("witnesses", {}).get(key)
        if not declared:
            return f"{key} has no reviewed witness rule"
        witnesses = recorded.get(key) if isinstance(recorded, dict) else None
        if gap := outcome_gap(witnesses, declared):
            return f"{key}: {gap}"
    return None


@dataclass(frozen=True)
class AddressClaim:
    """What one scenario showed about node IDs it asked two graphs to share."""

    mode: str
    source: str
    requested: tuple[str, ...]
    actual: tuple[str, ...]
    graphs: tuple[str, ...]

    @property
    def shared_on_host(self) -> bool:
        """Only equal IDs an installed host kept in distinct graphs cover the shared-ID case."""
        return self.mode == PRESERVED and self.source == LIVE

    def described(self) -> str:
        """Render the claim with the IDs that decide it."""
        return (
            f"{self.source} · {self.mode} · requested {', '.join(self.requested)}"
            f" · actual {', '.join(self.actual)}"
        )


def _identifiers(values: object, count: int) -> tuple[str, ...] | None:
    """Read ``count`` node or graph identifiers; a blank, null or missing one is no identifier."""
    if not isinstance(values, list) or len(values) != count:
        return None
    read = []
    for value in values:
        if isinstance(value, bool) or not isinstance(value, (int, str)):
            return None
        text = str(value).strip()
        if not text:
            return None
        read.append(text)
    return tuple(read)


def address_claim(
    capture: Capture, rule: dict[str, Any] | None
) -> AddressClaim | str | None:
    """Classify a contract's shared-ID evidence, or say why it cannot be classified.

    Returns None for a contract that declares no addresses. A scenario that asks two graphs for
    one local ID proves the shared case only where the host kept both IDs; a host that renumbers
    one proves separate owners under reassigned IDs, which is a different result.
    """
    declared = rule.get("addresses") if rule else None
    if not declared:
        return None
    states = capture.host_states
    recorded = (
        states[0].get("addresses")
        if len(states) == 1 and isinstance(states[0], dict)
        else None
    )
    if not isinstance(recorded, dict):
        return "no address record"
    requested = _identifiers(declared["requested"], len(declared["requested"]))
    if requested is None or len(requested) < 2 or len(set(requested)) != 1:
        return "the register must request one ID at least twice"
    if _identifiers(recorded.get("requested"), len(requested)) != requested:
        return "requested IDs differ from the register"
    actual = _identifiers(recorded.get("actual"), len(requested))
    if actual is None:
        return "actual node IDs are missing"
    graphs = _identifiers(recorded.get("graphs"), len(requested))
    if graphs is None:
        return "graph identities are missing"
    source = recorded.get("source")
    if source not in (LIVE, SIMULATED):
        return "evidence source is missing"
    if actual == requested and len(set(graphs)) != len(graphs):
        return "equal IDs were not in distinct graphs"
    mode = PRESERVED if actual == requested else REASSIGNED
    return AddressClaim(mode, source, requested, actual, graphs)
