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
"""Validate exclusive implementations of reviewed host interactions before inventory updates."""

from __future__ import annotations

import json
import tomllib
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Sequence


from .characterization import test_declarations
from .api_reference import documented_call, documented_import, documented_read
from .observation import Touch


@dataclass(frozen=True)
class OwnedInteraction:
    """Bind the sole implementation to its historical outcomes and executable examples."""

    name: str
    owner: str
    behavior: str
    fixtures: tuple[str, ...]


def interaction_for_touch(
    entry: Touch, interactions: dict[str, OwnedInteraction]
) -> OwnedInteraction | None:
    """Trace native declarations and their typed consumers to the same owner."""
    selector_consumer = entry.kind in {
        "DOM lookup",
        "DOM probe",
        "native selector consumer",
    }
    if entry.native_dependency:
        target = interactions.get(entry.native_dependency)
        source = (
            entry.declaration_owner
            if selector_consumer and entry.declaration_owner
            else entry.path
        )
        if target and target.owner == source:
            return target
    elif entry.typed_member:
        target = interactions.get(f"typed host member {entry.typed_member}")
        if target and target.owner == entry.path:
            return target
    if entry.scoped_dependency:
        target = interactions.get(entry.scoped_dependency)
        if target and target.owner == entry.path:
            return target
    if selector_consumer and entry.declaration_owner:
        literal = (
            json.loads(entry.assumption)
            if entry.kind == "DOM lookup"
            else entry.assumption.removeprefix("ID=")
        )
        target = interactions.get(f"DOM selector declaration {literal}")
        if target and target.owner == entry.declaration_owner:
            return target
    kind = {
        "native CSS consumer": "CSS custom property",
        "native component consumer": "native component",
        "native function consumer": "host runtime function",
    }.get(entry.kind, entry.kind)
    return interactions.get(f"{kind} {entry.assumption}")


def legacy_sites(document: dict[str, object]) -> set[tuple[str, str]]:
    """Read explicitly retained pre-policy access sites as exact dependency and file pairs."""
    legacy = document.get("legacy", {})
    if not isinstance(legacy, dict):
        raise ValueError("Expected a table of legacy Comfy access sites")
    sites: set[tuple[str, str]] = set()
    for dependency, paths in legacy.items():
        if (
            not isinstance(paths, list)
            or not paths
            or not all(isinstance(p, str) for p in paths)
        ):
            raise ValueError(
                f"Expected production paths for legacy dependency {dependency!r}"
            )
        sites.update((dependency, path) for path in paths)
    return sites


def check_legacy_growth(current: str, previous: str, observed: frozenset[str]) -> None:
    """Prevent a change from legitimizing a bypass by weakening the policy it is reviewed under."""
    before, after = tomllib.loads(previous), tomllib.loads(current)
    removed = set(before.get("protected_kinds", [])) - set(
        after.get("protected_kinds", [])
    )
    removed.update(
        set(before.get("review_new_prefixes", []))
        - set(after.get("review_new_prefixes", []))
    )
    if removed:
        raise ValueError(f"Removed Comfy ownership checks for {sorted(removed)}")
    prior_claims = {
        dep for rule in before["interaction"] for dep in rule["dependencies"]
    }
    claims = {dep for rule in after["interaction"] for dep in rule["dependencies"]}
    abandoned = (prior_claims - claims) & observed
    if abandoned:
        raise ValueError(
            f"Removed owner of active Comfy dependencies: {sorted(abandoned)}"
        )
    added = legacy_sites(after) - legacy_sites(before)
    if added:
        raise ValueError(
            "New legacy Comfy access is prohibited:\n"
            + "\n".join(
                f"{path}: {dependency} requires a declared owner"
                for dependency, path in sorted(added)
            )
        )


def requires_owner(entry: Touch, interactions: dict[str, OwnedInteraction]) -> bool:
    """Use the exact published operation or declared host boundary to qualify a source site."""
    return (
        interaction_for_touch(entry, interactions) is None
        and not documented_call(entry)
        and not documented_read(entry)
        and not documented_import(entry)
    )


def pending_entries(
    policy: str, entries: Sequence[Touch], interactions: dict[str, OwnedInteraction]
) -> list[Touch]:
    """Select raw host access that no owning adapter or documented API accounts for."""
    prefixes = tuple(tomllib.loads(policy)["review_new_prefixes"])
    return [
        entry
        for entry in entries
        if f"{entry.kind} {entry.assumption}".startswith(prefixes)
        and requires_owner(entry, interactions)
    ]


def verify_ownership(
    policy: Path, entries: Sequence[Touch]
) -> dict[str, OwnedInteraction]:
    """Return reviewed dependency owners or reject bypasses, overlapping claims and stale rules."""
    document = tomllib.loads(policy.read_text(encoding="utf-8"))
    rules = document["interaction"]
    if not rules:
        raise ValueError("Missing Comfy host ownership rules")
    claims: dict[str, OwnedInteraction] = {}
    prerequisites: set[tuple[str, str]] = set()
    names: set[str] = set()
    observed: dict[str, list[Touch]] = defaultdict(list)
    for entry in entries:
        observed[f"{entry.kind} {entry.assumption}"].append(entry)
    problems = []
    for dependency, sites in observed.items():
        if dependency.startswith("register host extension ") and len(sites) > 1:
            locations = ", ".join(f"{site.path}:{site.line}" for site in sites)
            problems.append(
                f"{dependency} must have one registration site: {locations}"
            )
    for rule in rules:
        name, owner, dependencies = rule["name"], rule["owner"], rule["dependencies"]
        if (
            not name
            or name in names
            or not owner
            or not isinstance(dependencies, list)
            or not dependencies
        ):
            raise ValueError(f"Invalid or repeated host interaction: {name!r}")
        names.add(name)
        fixtures = rule.get("fixtures")
        behavior = rule.get("behavior")
        if (
            not isinstance(behavior, str)
            or not behavior.strip()
            or not isinstance(fixtures, list)
            or not fixtures
            or not all(isinstance(f, str) for f in fixtures)
        ):
            raise ValueError(
                f"{name}: specify intended behavior and historical fixture references"
            )
        interaction = OwnedInteraction(name, owner, behavior, tuple(fixtures))
        for module in rule.get("host_modules", []):
            if not isinstance(module, str) or not all(
                p.isidentifier() for p in module.split(".")
            ):
                raise ValueError(f"{name}: invalid prerequisite host module {module!r}")
            dependency = f"host import target {module}"
            if not any(use.path == owner for use in observed.get(dependency, [])):
                problems.append(
                    f"{name}: remove unused prerequisite {module!r} from {owner}"
                )
            prerequisites.add((dependency, owner))
        for dependency in dependencies:
            if dependency in claims:
                raise ValueError(f"Multiple ownership claims for {dependency!r}")
            claims[dependency] = interaction
            uses = observed.get(dependency, [])
            if not any(use.path == owner for use in uses):
                problems.append(f"{name}: {owner} no longer implements {dependency!r}")
            for use in uses:
                if use.path != owner:
                    problems.append(
                        f"{use.path}:{use.line}: {name} accesses {dependency!r} directly; use {owner}"
                    )
    guarded = set(document.get("protected_kinds", []))
    remaining = legacy_sites(document)
    observed_legacy: set[tuple[str, str]] = set()
    for entry in entries:
        dependency = f"{entry.kind} {entry.assumption}"
        if entry.kind not in guarded or dependency in claims:
            continue
        site = (dependency, entry.path)
        if site in prerequisites:
            continue
        observed_legacy.add(site)
        if site not in remaining:
            problems.append(
                f"{entry.path}:{entry.line}: {dependency!r} requires a declared Comfy interface owner"
            )
    for dependency, path in sorted(remaining - observed_legacy):
        problems.append(f"Remove retired legacy access {dependency!r} from {path}")
    if problems:
        raise ValueError("Comfy host ownership violations:\n" + "\n".join(problems))
    root = Path(__file__).resolve().parents[2]
    references = {
        fixture for interaction in claims.values() for fixture in interaction.fixtures
    }
    files = {fixture.partition("::")[0] for fixture in references}
    for file in files:
        if (
            not (root / file).resolve().is_relative_to(root / "tests")
            or not (root / file).is_file()
        ):
            raise ValueError(f"Missing compatibility fixture file: {file}")
    declarations = test_declarations(root, files)
    available = {
        f"{file}::{test['title']}"
        for file, tests in declarations.items()
        for test in tests
    }
    if missing := references - available:
        raise ValueError(
            f"Missing executable compatibility fixtures: {sorted(missing)}"
        )
    return claims
