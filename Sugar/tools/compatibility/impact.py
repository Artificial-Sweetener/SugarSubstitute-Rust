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
from dataclasses import asdict, dataclass
from pathlib import Path

from tools.compatibility.consumers import (
    reachable_modules,
)
from tools.compatibility.contract_manifest import load_contracts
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
    historical_fixtures: tuple[str, ...]


def assess(paths: tuple[str, ...], root: Path = ROOT) -> HostImpact:
    """Use the full release matrix when a changed dependency has shared or unknown impact."""
    policy = load_test_policy(root / "TEST_POLICY.toml")
    contracts = load_contracts(root / "tests/comfy_contract/support")
    groups: set[str] = set()
    fixtures: set[str] = set()
    profile_contracts: set[str] = set()
    contracts_by_area: dict[str, set[str]] = {}
    for contract in contracts:
        for area in policy.areas:
            if any(area.owns(owner) for owner in contract["owners"]):
                contracts_by_area.setdefault(area.name, set()).add(contract["id"])
    areas: set[str] = set()
    broad: list[str] = []
    dependencies = policy.host_dependencies
    if dependencies is None:
        raise ValueError(
            "Installed-host impact requires the reviewed production dependency scope"
        )
    imported_by = dependencies.callers
    activation_edges = frozenset(
        (dependency, entrypoint)
        for contract in contracts
        if "activation_edge" in contract
        for dependency, entrypoint in [contract["activation_edge"]]
    )
    runtime_anchors = {owner for contract in contracts for owner in contract["owners"]}
    runtime_anchors.update(dependency for dependency, _ in activation_edges)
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
        if (
            policy.fixture_reader(relative)
            and (root / relative).is_file()
            and len(selection.groups) < len(policy.groups)
        ):
            profiles = [
                rule["id"]
                for rule in contracts
                if rule.get("recorded_profile_directory")
                == Path(relative).parent.parent.as_posix()
            ]
            if len(profiles) == 1 and "comfy_contract/integration" in {
                g.name for g in selection.groups
            }:
                profile_contracts.update(profiles)
                fixtures.add(relative)
                continue
        fixtures.update(
            reason.fixture.reference for reason in selection.reasons if reason.fixture
        )
        feature_areas = {
            reason.group.area for reason in selection.reasons if reason.fixture is None
        }
        areas.update(feature_areas)
        source = authored_path(relative)
        if source not in dependencies.scope:
            broad.append(f"Outside the reviewed host source scope: {source}")
        if any(
            source == target or source == entry for target, entry in activation_edges
        ):
            broad.append(f"Installed-host activation changed: {source}")
        callers: set[str] = set()
        downstream = reachable_modules(
            source, imported_by, excluded_edges=activation_edges
        )
        for caller in downstream:
            owners = {area.name for area in policy.areas if area.owns(caller)}
            callers.update(owners or {"unclassified"})
        if source in dependencies.scope and runtime_anchors.isdisjoint(
            {source} | downstream
        ):
            broad.append(
                f"No caller path to a reviewed installed-host contract for {source}"
            )
        if callers - feature_areas:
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
    area_contracts = {c for a in areas for c in contracts_by_area.get(a, set())}
    covered = area_contracts | profile_contracts
    for fixture in sorted(fixtures):
        path, _, title = fixture.partition("::")
        if path.startswith("tests/comfy_contract/integration/") and path.endswith(
            ".live.ts"
        ):
            matches = [c["id"] for c in contracts if c["test"] in title]
            if len(matches) == 1:
                covered.update(matches)
            else:
                broad.append(
                    f"No unique installed-host contract for historical fixture: {fixture}"
                )
    if broad:
        reason = broad[0]
    elif profile_contracts and not areas:
        return HostImpact(
            True,
            "Recorded release data reaches its reader and installed editor presentations",
            tuple(sorted(groups)),
            tuple(sorted(covered)),
            tuple(sorted(fixtures)),
        )
    elif len(areas) != 1:
        reason = "Change crosses proof areas: " + ", ".join(sorted(areas))
    elif not area_contracts:
        reason = "No reviewed installed-host contract for " + next(iter(areas))
    else:
        return HostImpact(
            True,
            "Area-local change in " + next(iter(areas)),
            tuple(sorted(groups)),
            tuple(sorted(covered)),
            tuple(sorted(fixtures)),
        )
    return HostImpact(
        False,
        reason,
        tuple(sorted(groups)),
        tuple(sorted(c["id"] for c in contracts)),
        tuple(sorted(fixtures)),
    )


def pr_contracts(impact: HostImpact, root: Path = ROOT) -> dict[str, str]:
    """Bind area and inherited fixture obligations to the registered Playwright title fragments."""
    if not impact.representative:
        return {}
    rules = load_contracts(root / "tests/comfy_contract/support")
    by_id = {rule["id"]: rule["test"] for rule in rules}
    return {key: by_id[key] for key in impact.contracts}


def main() -> None:
    """Resolve PR changes against the merge commit and disclose the proof choice in Actions."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--github-output", type=Path, required=True)
    parser.add_argument("--summary", type=Path, required=True)
    args = parser.parse_args()
    impact = assess(changed_inputs(args.base, "HEAD", ROOT.parent))
    with args.github_output.open("a", encoding="utf-8") as output:
        if selected := pr_contracts(impact):
            print(
                "pr_contracts=" + json.dumps(selected, separators=(",", ":")),
                file=output,
            )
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
        print(
            (
                f"Both browsers run every case of the {len(impact.contracts)} selected installed-host contracts.\n"
                if impact.representative
                else "Both browsers run every installed-host scenario.\n"
            ),
            file=output,
        )
        details = json.dumps(asdict(impact), ensure_ascii=True, indent=2)
        print("```json", details.replace("`", "\\u0060"), "```", sep="\n", file=output)


def changed_inputs(base: str, candidate: str, repository: Path) -> tuple[str, ...]:
    """Preserve recorded release transcripts when selecting proof for a pull request."""
    delta = subprocess.check_output(
        ["git", "diff", "--no-renames", "--name-status", "-z", base, candidate, "--"],
        cwd=repository,
    )
    fields = iter(delta.decode("utf-8").split("\0")[:-1])
    paths = []
    for status, path in zip(fields, fields, strict=True):
        paths.append(path)
        if not Path(path).match(
            "Sugar/integrations/shared/conformance/profiles/*/*.json"
        ):
            continue
        if status == "A":
            continue
        if status == "M":
            recordings = [
                json.loads(
                    subprocess.check_output(
                        ["git", "show", f"{revision}:{path}"], cwd=repository
                    )
                )
                for revision in (base, candidate)
            ]
            if json.dumps(recordings[0], sort_keys=True) == json.dumps(
                recordings[1], sort_keys=True
            ):
                continue
        raise ValueError(
            f"Historical editor release profile changed: {path}. Keep the recorded transcript "
            "and add the new host release alongside it so CI can replay both."
        )
    return tuple(paths)


if __name__ == "__main__":
    main()
