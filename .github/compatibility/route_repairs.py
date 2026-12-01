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
"""Connect an installed HTTP routing failure to the submitted handler and its pack callers."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any


def route_repair_excerpt(
    control: tuple[Any, ...],
    candidate: tuple[Any, ...],
    inventory: dict[str, list[str]],
    sites: dict[tuple[str, str], list[int]],
) -> list[str]:
    """Keep runtime-resolved targets distinct from statically possible request methods."""
    if not candidate or not isinstance(candidate[0], dict):
        return []
    current = candidate[0].get("registrations")
    differences = candidate[0].get("differences")
    if not isinstance(current, dict) or not isinstance(differences, dict):
        return []
    previous = (
        control[0].get("registrations", {})
        if control and isinstance(control[0], dict)
        else {}
    )
    problems: dict[str, list[str]] = defaultdict(list)
    affected_methods: dict[str, set[str]] = defaultdict(set)
    for name, change in sorted(candidate[0].get("registrationChanges", {}).items()):
        if not isinstance(change, dict):
            continue
        affected_methods[name].add(name.partition(" ")[0])
        expected = change.get("expected")
        observed = change.get("observed")
        if observed is None:
            problems[name].append(f"Historical handler missing: `{expected}`.")
        elif expected is None:
            problems[name].append(
                f"Additional registration: `{current.get(name, observed)}`."
            )
        else:
            problems[name].append(
                f"Expected handler `{expected}`. The installed registration points to `{current.get(name, observed)}`."
            )
    for name in sorted(
        previous.keys() - current.keys() if isinstance(previous, dict) else ()
    ):
        affected_methods[name].add(name.partition(" ")[0])
        if not problems[name]:
            problems[name].append(
                f"Registration missing. Control handler: `{previous[name]}`."
            )
    for name, methods in affected_methods.items():
        method, _, template = name.partition(" ")
        if method == "GET" and f"HEAD {template}" not in current:
            methods.add("HEAD")
    for case, evidence in sorted(differences.items()):
        name, _, invocation = case.partition(" | ")
        if not isinstance(evidence, dict):
            continue
        affected_methods[name].add(
            invocation.partition(" ")[0] or name.partition(" ")[0]
        )
        expected = "reach" if evidence.get("shouldReachRegistration") else "bypass"
        capture = (
            f" Expected parameters {evidence.get('expectedParameters')}, "
            f"observed {evidence.get('observedParameters')}."
            if evidence.get("expectedParameters") != evidence.get("observedParameters")
            and evidence.get("shouldReachRegistration")
            else ""
        )
        problems[name].append(
            f"`{invocation}` should {expected} `{evidence.get('registeredHandler')}`. "
            f"The router selected `{evidence.get('resolvedHandler')}`." + capture
        )
    if not problems:
        return []
    consumers: dict[tuple[str, str], set[str]] = defaultdict(set)
    for source, expressions in inventory.items():
        for entry in expressions:
            if not entry.startswith("extension request path "):
                continue
            method, _, path = entry.removeprefix("extension request path ").partition(
                " "
            )
            path = re.split(r"[?#]", path, maxsplit=1)[0]
            lines = sites.get((source, entry), [])
            if lines:
                consumers[method, path].update(f"{source}:{line}" for line in lines)
            else:
                consumers[method, path].add(source)
    excerpt = []
    for name, cases in problems.items():
        _, _, template = name.partition(" ")
        path = re.sub(r"\{\w+\}", "{}", template)
        row = [f"`{name}` — {cases[0]}"]
        exact = set().union(*(consumers[verb, path] for verb in affected_methods[name]))
        possible = consumers["*", path]
        for locations, label in (
            (exact - possible, "Request source"),
            (exact & possible, "Request source with caller-selectable method"),
            (possible - exact, "Method unresolved at this call"),
        ):
            if locations:
                row.append(
                    f"{label}: "
                    + ", ".join(f"`{site}`" for site in sorted(locations))
                    + "."
                )
        if len(cases) > 1:
            row.append(
                f"The host-state artifact records all {len(cases)} divergent bindings."
            )
        excerpt.append(" ".join(row))
    return excerpt
