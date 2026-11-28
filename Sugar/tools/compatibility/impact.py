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
"""Choose representative PR host pairs only for changes with known, area-local proof."""

from __future__ import annotations

import argparse
import json
import subprocess
import tomllib
from dataclasses import asdict, dataclass
from pathlib import Path

from tools.compatibility.consumers import (
    direct_consumers,
    downstream_consumers,
    module_key,
)
from tools.testing.policy import load_test_policy
from tools.testing.selection import TestSelectionError, authored_path, select_paths

ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class HostImpact:
    """Explain the selected host matrix and its local and installed-host proof obligations."""

    representative: bool
    reason: str
    groups: tuple[str, ...]
    contracts: tuple[str, ...]


def assess(paths: tuple[str, ...], root: Path = ROOT) -> HostImpact:
    """Use the full release matrix when a changed dependency has shared or unknown impact."""
    policy = load_test_policy(root / "TEST_POLICY.toml")
    contracts = tomllib.loads(
        (root / "tests/comfy_contract/support/host-contracts.toml").read_text(
            encoding="utf-8"
        )
    )["contract"]
    groups: set[str] = set()
    contracts_by_area: dict[str, set[str]] = {}
    for contract in contracts:
        for area in policy.areas:
            if any(area.owns(owner) for owner in contract["owners"]):
                contracts_by_area.setdefault(area.name, set()).add(contract["id"])
    areas: set[str] = set()
    broad: list[str] = []
    scope: list[str] = json.loads(
        (root / "tests/comfy_contract/support/source-scope.json").read_text(
            encoding="utf-8"
        )
    )
    imported_by = direct_consumers(root, scope)
    activation_edges = frozenset(
        (module_key(dependency), entrypoint)
        for contract in contracts
        if "activation_edge" in contract
        for dependency, entrypoint in [contract["activation_edge"]]
    )
    for dependency, entrypoint in activation_edges:
        if entrypoint not in imported_by.get(dependency, set()):
            broad.append(
                f"Installed-host activation changed: {dependency} in {entrypoint}"
            )
    for path in sorted(set(paths)):
        if not path.startswith("Sugar/"):
            broad.append(f"Repository change: {path}")
            continue
        relative = path.removeprefix("Sugar/")
        try:
            selection = select_paths(policy, (relative,))
        except (TestSelectionError, KeyError):
            broad.append(f"Unknown impact: {path}")
            continue
        groups.update(group.name for group in selection.groups)
        areas.update(group.area for group in selection.groups)
        source = authored_path(relative)
        if any(
            module_key(source) == target or source == entry
            for target, entry in activation_edges
        ):
            broad.append(f"Installed-host activation changed: {source}")
        callers: set[str] = set()
        for caller in downstream_consumers(
            source, imported_by, activation_edges=activation_edges
        ):
            owners = {area.name for area in policy.areas if area.owns(caller)}
            callers.update(owners or {"unclassified"})
        if callers - {group.area for group in selection.groups}:
            broad.append(
                f"Shared dependency {relative} reaches {', '.join(sorted(callers))}"
            )
        if (
            not selection.groups
            or not (root / relative).is_file()
            or relative.startswith(("tests/", "tools/", "scripts/"))
            or len(selection.groups) == len(policy.groups)
        ):
            broad.append(f"Shared, removed or unclassified input: {path}")
    covered = tuple(sorted({c for a in areas for c in contracts_by_area.get(a, set())}))
    if broad:
        reason = broad[0]
    elif len(areas) != 1:
        reason = "Change crosses proof areas: " + ", ".join(sorted(areas))
    elif not covered:
        reason = "No reviewed installed-host contract for " + next(iter(areas))
    else:
        return HostImpact(
            True,
            "Area-local change in " + next(iter(areas)),
            tuple(sorted(groups)),
            covered,
        )
    return HostImpact(False, reason, tuple(sorted(groups)), covered)


def main() -> None:
    """Resolve PR changes against the merge commit and disclose the proof choice in Actions."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--github-output", type=Path, required=True)
    parser.add_argument("--summary", type=Path, required=True)
    args = parser.parse_args()
    delta = subprocess.check_output(
        ["git", "diff", "--no-renames", "--name-only", "-z", args.base, "HEAD", "--"],
        cwd=ROOT.parent,
    )
    impact = assess(tuple(p.decode("utf-8") for p in delta.split(b"\0") if p))
    with args.github_output.open("a", encoding="utf-8") as output:
        print("representative=" + str(impact.representative).lower(), file=output)
    with args.summary.open("a", encoding="utf-8") as output:
        print("### Pull request compatibility coverage", file=output)
        print(
            "\n"
            + (
                "Pinned control and latest release."
                if impact.representative
                else "Full release matrix."
            ),
            file=output,
        )
        print("Both browsers run every installed-host scenario.\n", file=output)
        details = json.dumps(asdict(impact), ensure_ascii=True, indent=2)
        print("```json", details.replace("`", "\\u0060"), "```", sep="\n", file=output)


if __name__ == "__main__":
    main()
