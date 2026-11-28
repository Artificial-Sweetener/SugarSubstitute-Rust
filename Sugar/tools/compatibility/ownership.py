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

import tomllib
import subprocess
import argparse
from collections import defaultdict
from pathlib import Path
from typing import Protocol, Sequence


class HostObservation(Protocol):
    """The location and dependency reported by a language-specific source scanner."""

    @property
    def path(self) -> str: ...

    @property
    def line(self) -> int: ...

    @property
    def kind(self) -> str: ...

    @property
    def assumption(self) -> str: ...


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


def check_legacy_growth(current: str, previous: str) -> None:
    """Prevent a PR from legitimizing a new bypass by adding it to historical exceptions."""
    before, after = tomllib.loads(previous), tomllib.loads(current)
    removed = set(before.get("protected_kinds", [])) - set(
        after.get("protected_kinds", [])
    )
    if removed:
        raise ValueError(f"Removed Comfy ownership checks for {sorted(removed)}")
    added = legacy_sites(after) - legacy_sites(before)
    if added:
        raise ValueError(
            "New legacy Comfy access is prohibited:\n"
            + "\n".join(
                f"{path}: {dependency} requires a declared owner"
                for dependency, path in sorted(added)
            )
        )


def verify_ownership(
    policy: Path, entries: Sequence[HostObservation]
) -> dict[str, str]:
    """Return reviewed dependency owners or reject bypasses, overlapping claims and stale rules."""
    document = tomllib.loads(policy.read_text(encoding="utf-8"))
    rules = document["interaction"]
    if not rules:
        raise ValueError("Missing Comfy host ownership rules")
    claims: dict[str, str] = {}
    names: set[str] = set()
    observed: dict[str, list[HostObservation]] = defaultdict(list)
    for entry in entries:
        observed[f"{entry.kind} {entry.assumption}"].append(entry)
    problems = []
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
        for dependency in dependencies:
            if dependency in claims:
                raise ValueError(f"Multiple ownership claims for {dependency!r}")
            claims[dependency] = owner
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
        observed_legacy.add(site)
        if site not in remaining:
            problems.append(
                f"{entry.path}:{entry.line}: {dependency!r} requires a declared Comfy interface owner"
            )
    for dependency, path in sorted(remaining - observed_legacy):
        problems.append(f"Remove retired legacy access {dependency!r} from {path}")
    if problems:
        raise ValueError("Comfy host ownership violations:\n" + "\n".join(problems))
    return claims


def main() -> None:
    """Compare the PR's ownership exceptions with the exact copy on its base commit."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    options = parser.parse_args()
    root = Path(__file__).resolve().parents[3]
    file = "Sugar/tests/comfy_contract/support/host-ownership.toml"
    current = (root / file).read_text(encoding="utf-8")
    # ls-tree distinguishes a base predating this policy from an unavailable base commit.
    if subprocess.check_output(["git", "ls-tree", options.base, "--", file], cwd=root):
        previous = subprocess.check_output(
            ["git", "show", f"{options.base}:{file}"], cwd=root
        )
        check_legacy_growth(current, previous.decode("utf-8"))


if __name__ == "__main__":
    main()
