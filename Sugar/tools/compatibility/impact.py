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
"""Select the installed-host scenarios and hosts a change can affect, and say why.

A changed spec runs its own scenarios, a changed support module runs the specs that import it,
and a changed product module runs the contracts on its import chain. A change that stays inside
browser functions every registered host measured runs, in Chromium, only the contracts whose
scenarios ran those functions (:mod:`tools.compatibility.function_coverage`); Firefox keeps the
import-chain rule because the functions are measured in Chromium. The control runs them, and
another recorded host runs a contract where the adapters it runs take a path the control and the
other chosen hosts do not (:mod:`tools.compatibility.host_assignment`); a host the register does
not know runs them all. A changed obligation in the contract, capability or owner register runs
the contracts it names (:mod:`tools.compatibility.register_change`). A change whose reach cannot
be traced (the harness, the selection itself, an unindexed or unconnected source, an obligation
that names no contract) runs every scenario on every host.
"""

from __future__ import annotations

import dataclasses
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from tools.compatibility.consumers import HostDependencies, reachable_modules
from tools.compatibility.contract_manifest import LiveContract, load_contracts
from tools.compatibility.function_coverage import (
    ChangedCode,
    covering_contracts,
    load_coverage,
)
from tools.compatibility.host_register import load_register
from tools.compatibility.register_change import REGISTERS, obligations
from tools.compatibility.scenario_index import (
    BROWSER_INDEX_NAME,
    INDEX_NAME,
    load_browser_scenarios,
    load_scenario_files,
)
from tools.testing.policy import load_test_policy
from tools.testing.selection import TestSelectionError, authored_path, select_paths

ROOT = Path(__file__).resolve().parents[2]
CONTRACT_TESTS = "tests/comfy_contract"
SPECS = CONTRACT_TESTS + "/integration/"
SUPPORT_DIRECTORY = CONTRACT_TESTS + "/support/"


BROWSERS = ("chromium", "firefox")
# The runner, the selection and the reports decide what every scenario proves.
HARNESS = (
    "tools/",
    "scripts/",
    "TEST_POLICY.toml",
    "package.json",
    "package-lock.json",
)
REPOSITORY_HARNESS = (".github/compatibility/", ".github/workflows/sugar-upstream-")
# The record of reviewed findings changes how a report judges evidence, never what a host shows.
EVIDENCE_JUDGES = (".github/compatibility/reviewed-findings.json",)
UNRELATED_COMPONENTS = ("Substitute/", ".github/")


@dataclass(frozen=True)
class HostImpact:
    """Name the selected scenarios, the hosts they run on and the reason for each choice."""

    # Reported only: whether every selected scenario stays inside one proof area.
    area_local: bool
    reason: str
    groups: tuple[str, ...]
    contracts: tuple[str, ...]
    historical_fixtures: tuple[str, ...]
    complete: bool = False
    selections: tuple[str, ...] = ()
    browsers: tuple[str, ...] = ()
    # Changed product modules and the modules they import: a change can newly run any of them.
    touched: tuple[str, ...] = ()
    # Selected for Firefox alone: the import-chain rule keeps them where function coverage,
    # measured in Chromium, narrowed the Chromium run.
    chromium_skips: tuple[str, ...] = ()


@dataclass
class _Selection:
    """Accumulate what each changed path requires before the host matrix is chosen."""

    contracts: set[str] = dataclasses.field(default_factory=set)
    all_hosts: list[str] = dataclasses.field(default_factory=list)
    unknown: list[str] = dataclasses.field(default_factory=list)
    explained: list[str] = dataclasses.field(default_factory=list)
    touched: set[str] = dataclasses.field(default_factory=set)
    firefox_only: set[str] = dataclasses.field(default_factory=set)

    def select(self, path: str, ids: set[str], why: str) -> None:
        """Record the contracts a path selects and why."""
        self.contracts |= ids
        self.explained.append(f"{path}: {why} ({len(ids)} contracts)")

    def none(self, path: str, why: str) -> None:
        """Record a path that changes no installed-host behavior."""
        self.explained.append(f"{path}: {why}")

    def everything(self, path: str, why: str) -> None:
        """Record a path whose reach cannot be traced."""
        self.unknown.append(f"{why}: {path}")
        self.explained.append(f"{path}: {why} (every contract)")


def _spec_contracts(specs: set[str], index: dict[str, list[str]]) -> set[str]:
    """Return the contracts declared by the given spec files."""
    return {
        contract
        for spec in specs
        for contract in index.get(PurePosixPath(spec).name, ())
    }


def _test_change(
    relative: str,
    root: Path,
    dependencies: HostDependencies,
    index: dict[str, list[str]],
    selection: _Selection,
) -> None:
    """Select the scenarios a changed spec, support module or fixture can affect."""
    path = "Sugar/" + relative
    local_proof = not relative.startswith(CONTRACT_TESTS + "/") or (
        relative.startswith(SPECS) and not relative.endswith(".live.ts")
    )
    if local_proof:
        selection.none(path, "local proof, not run on installed hosts")
        return
    every_spec = {SPECS + name for name in index}
    if relative.startswith(SPECS):
        if PurePosixPath(relative).name not in index:
            selection.everything(path, f"Spec missing from {INDEX_NAME}")
            return
        specs = {relative}
        why = "changed spec"
    elif relative.endswith((".ts", ".tsx")):
        specs = {
            caller
            for caller in reachable_modules(relative, dependencies.test_callers)
            if caller in every_spec
        }
        why = f"support imported by {len(specs)} specs"
    else:
        specs = _specs_naming(relative, root, dependencies, every_spec)
        why = f"fixture named by {len(specs)} specs"
    if not specs:
        selection.everything(path, "Support with no spec reaching it")
    elif specs == every_spec:
        selection.everything(path, "Support used by every spec")
    else:
        selection.select(path, _spec_contracts(specs, index), why)
        selection.all_hosts.append(f"Changed installed-host proof: {path}")


def _register_change(
    relative: str,
    root: Path,
    code: ChangedCode | None,
    contracts: list[LiveContract],
    selection: _Selection,
) -> None:
    """Select the contracts a changed register obliges; a register that obliges none selects none."""
    path = "Sugar/" + relative
    change = obligations(relative, code, root, contracts)
    if change.contracts is None:
        selection.everything(path, change.reason)
    elif change.contracts:
        selection.select(path, set(change.contracts), change.reason)
        selection.all_hosts.append(f"Changed installed-host obligation: {path}")
    else:
        selection.none(path, change.reason)


def _specs_naming(
    relative: str, root: Path, dependencies: HostDependencies, every_spec: set[str]
) -> set[str]:
    """Find the specs that load a data fixture by name, directly or through support modules."""
    name = PurePosixPath(relative)
    needles = {name.name}
    if "/reference-images/" in relative:
        needles.add(f"'{name.stem}'")
    readers = {
        source
        for source in dependencies.test_callers.keys()
        | {c for callers in dependencies.test_callers.values() for c in callers}
        | every_spec
        if source.startswith(CONTRACT_TESTS + "/")
        and (root / source).is_file()
        and any(n in (root / source).read_text(encoding="utf-8") for n in needles)
    }
    specs = readers & every_spec
    for reader in readers - every_spec:
        specs |= reachable_modules(reader, dependencies.test_callers) & every_spec
    return specs


def assess(
    paths: tuple[str, ...], root: Path = ROOT, code: ChangedCode | None = None
) -> HostImpact:
    """Select scenarios and hosts for repository paths relative to the monorepo root.

    ``code`` names the revisions the paths changed between; without it no selection narrows to
    the functions a change edits.
    """
    policy = load_test_policy(root / "TEST_POLICY.toml")
    contracts = load_contracts(root / SUPPORT_DIRECTORY)
    coverage = load_coverage(root / SUPPORT_DIRECTORY)
    registered = tuple(load_register(root / SUPPORT_DIRECTORY)["hosts"])
    contract_ids = {c["id"] for c in contracts}
    dependencies = policy.host_dependencies
    if dependencies is None:
        raise ValueError(
            "Installed-host impact requires the reviewed production dependency scope"
        )
    index = (
        load_scenario_files(root / SUPPORT_DIRECTORY)
        if (root / SUPPORT_DIRECTORY / INDEX_NAME).is_file()
        else {}
    )
    reach = dataclasses.replace(
        dependencies, owners=frozenset(o for c in contracts for o in c["owners"])
    ).fixture_owners
    selection = _Selection()
    groups: set[str] = set()
    fixtures: set[str] = set()
    profile_contracts: set[str] = set()
    contracts_by_area: dict[str, set[str]] = {}
    for contract in contracts:
        for area in policy.areas:
            if any(area.owns(owner) for owner in contract["owners"]):
                contracts_by_area.setdefault(area.name, set()).add(contract["id"])
    areas: set[str] = set()
    crossing: list[str] = []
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
            selection.everything(
                f"{dependency} in {entrypoint}", "Installed-host activation changed"
            )
    for path in sorted(set(paths)):
        if not path.startswith("Sugar/"):
            if path in EVIDENCE_JUDGES:
                selection.none(path, "judges evidence without changing it")
            elif path.startswith(REPOSITORY_HARNESS):
                selection.everything(path, "Compatibility harness changed")
            elif path.startswith(UNRELATED_COMPONENTS):
                selection.none(path, "outside SugarCubes")
            else:
                selection.everything(path, "Repository change")
            continue
        relative = path.removeprefix("Sugar/")
        if relative.startswith("tests/"):
            try:
                groups.update(g.name for g in select_paths(policy, (relative,)).groups)
            except (TestSelectionError, KeyError):
                selection.everything(path, "Unknown impact")
                continue
            if relative.removeprefix(SUPPORT_DIRECTORY) in REGISTERS:
                _register_change(relative, root, code, contracts, selection)
            else:
                _test_change(relative, root, dependencies, index, selection)
            continue
        if relative.startswith(HARNESS):
            selection.everything(path, "Compatibility harness or selection changed")
            continue
        try:
            changed = select_paths(policy, (relative,))
        except (TestSelectionError, KeyError):
            selection.everything(path, "Unknown impact")
            continue
        groups.update(group.name for group in changed.groups)
        if (
            policy.fixture_reader(relative)
            and (root / relative).is_file()
            and len(changed.groups) < len(policy.groups)
        ):
            profiles = [
                rule["id"]
                for rule in contracts
                if rule.get("recorded_profile_directory")
                == Path(relative).parent.parent.as_posix()
            ]
            if len(profiles) == 1 and "comfy_contract/integration" in {
                g.name for g in changed.groups
            }:
                profile_contracts.update(profiles)
                fixtures.add(relative)
                selection.select(path, set(profiles), "recorded editor release")
                continue
        fixtures.update(
            reason.fixture.reference for reason in changed.reasons if reason.fixture
        )
        feature_areas = {
            reason.group.area for reason in changed.reasons if reason.fixture is None
        }
        areas.update(feature_areas)
        source = authored_path(relative)
        if not changed.groups or not (root / relative).is_file():
            selection.everything(path, "Shared, removed or unclassified input")
            continue
        if source not in dependencies.scope:
            selection.everything(path, "Outside the reviewed host source scope")
            continue
        if any(
            source == target or source == entry for target, entry in activation_edges
        ):
            selection.everything(path, "Installed-host activation changed")
            continue
        downstream = reachable_modules(
            source, imported_by, excluded_edges=activation_edges
        )
        if runtime_anchors.isdisjoint({source} | downstream):
            selection.everything(
                path, "No caller path to a reviewed installed-host contract"
            )
            continue
        owners = reach.get(source, set()) | {source}
        selection.touched.add(source)
        selection.touched.update(
            m for m, users in imported_by.items() if source in users
        )
        reached = {c["id"] for c in contracts if owners & set(c["owners"])}
        own_area = {
            contract
            for area in feature_areas
            for contract in contracts_by_area.get(area, ())
        }
        covered = (
            covering_contracts(coverage, source, code, registered, contract_ids)
            if code
            else None
        )
        if covered is None:
            selection.select(
                path,
                reached | own_area,
                f"product module on the import chain of {len(reached)} contracts",
            )
        else:
            ran, why = covered
            selection.select(path, ran, why)
            selection.firefox_only |= (reached | own_area) - ran
        callers: set[str] = set()
        for caller in downstream:
            owning = {area.name for area in policy.areas if area.owns(caller)}
            callers.update(owning or {"unclassified"})
        if callers - feature_areas:
            crossing.append(
                f"Shared dependency {relative} reaches {', '.join(sorted(callers))}"
            )
    for fixture in sorted(fixtures):
        path, _, title = fixture.partition("::")
        if path.startswith(SPECS) and path.endswith(".live.ts"):
            matches = [c["id"] for c in contracts if c["test"] in title]
            if len(matches) == 1:
                selection.contracts.update(matches)
            else:
                selection.everything(
                    fixture, "No unique installed-host contract for historical fixture"
                )
    firefox_only = _browser_dependent(
        selection.firefox_only - selection.contracts, contracts, root
    )
    selection.contracts |= firefox_only
    impact = _choose_hosts(
        selection,
        contracts,
        areas,
        contracts_by_area,
        profile_contracts,
        crossing,
        tuple(sorted(groups)),
        tuple(sorted(fixtures)),
    )
    return dataclasses.replace(
        impact,
        browsers=_choose_browsers(impact, contracts, root),
        touched=tuple(sorted(selection.touched)),
        chromium_skips=() if impact.complete else tuple(sorted(firefox_only)),
    )


def _browser_dependent(
    ids: set[str], contracts: list[LiveContract], root: Path
) -> set[str]:
    """Keep the contracts with a scenario tagged as browser-dependent; all without the index."""
    if not ids or not (root / SUPPORT_DIRECTORY / BROWSER_INDEX_NAME).is_file():
        return ids
    tagged = load_browser_scenarios(root / SUPPORT_DIRECTORY)
    return {
        c["id"]
        for c in contracts
        if c["id"] in ids and any(c["test"] in title for title in tagged)
    }


def _choose_browsers(
    impact: HostImpact, contracts: list[LiveContract], root: Path
) -> tuple[str, ...]:
    """Add Firefox when a selected contract has a scenario tagged as browser-dependent."""
    if not impact.contracts:
        return ()
    index = root / SUPPORT_DIRECTORY / BROWSER_INDEX_NAME
    if impact.complete or not index.is_file():
        return BROWSERS
    tagged = load_browser_scenarios(root / SUPPORT_DIRECTORY)
    chosen = set(impact.contracts)
    fragments = [c["test"] for c in contracts if c["id"] in chosen]
    if any(fragment in title for fragment in fragments for title in tagged):
        return BROWSERS
    return ("chromium",)


def _choose_hosts(
    selection: _Selection,
    contracts: list[LiveContract],
    areas: set[str],
    contracts_by_area: dict[str, set[str]],
    profile_contracts: set[str],
    crossing: list[str],
    groups: tuple[str, ...],
    fixtures: tuple[str, ...],
) -> HostImpact:
    """Describe whether the selected scenarios stay in one proof area, or why they cannot be traced."""
    explained = tuple(selection.explained)
    if selection.unknown:
        return HostImpact(
            False,
            selection.unknown[0],
            groups,
            tuple(sorted(c["id"] for c in contracts)),
            fixtures,
            complete=True,
            selections=explained,
        )
    selected = tuple(sorted(selection.contracts))
    if not selected:
        return HostImpact(
            True, "No installed-host impact", groups, (), fixtures, selections=explained
        )
    if selection.all_hosts:
        reason = selection.all_hosts[0]
    elif crossing:
        reason = crossing[0]
    elif profile_contracts and not areas:
        return HostImpact(
            True,
            "Recorded release data reaches its reader and installed editor presentations",
            groups,
            selected,
            fixtures,
            selections=explained,
        )
    elif len(areas) != 1:
        reason = "Change crosses proof areas: " + ", ".join(sorted(areas))
    elif not contracts_by_area.get(next(iter(areas))):
        reason = "No reviewed installed-host contract for " + next(iter(areas))
    else:
        return HostImpact(
            True,
            "Area-local change in " + next(iter(areas)),
            groups,
            selected,
            fixtures,
            selections=explained,
        )
    return HostImpact(False, reason, groups, selected, fixtures, selections=explained)


def selected_contracts(impact: HostImpact, root: Path = ROOT) -> dict[str, str]:
    """Bind selected contracts to the registered Playwright title fragments.

    An empty result means every contract runs.
    """
    if impact.complete:
        return {}
    rules = load_contracts(root / SUPPORT_DIRECTORY)
    by_id = {rule["id"]: rule["test"] for rule in rules}
    return {key: by_id[key] for key in impact.contracts}


def describe(impact: HostImpact) -> str:
    """Explain the selection in the words both the local command and CI print."""
    if impact.complete:
        scope = "Every installed-host scenario"
    elif not impact.contracts:
        scope = "No installed-host scenario"
    else:
        scope = f"{len(impact.contracts)} installed-host contracts"
    hosts = (
        "the pinned control and each host whose adapters take a path the others do not"
    )
    browsers = (
        "Chromium and Firefox; Firefox runs only the selected scenarios tagged @browser"
        if "firefox" in impact.browsers
        else "Chromium; no selected scenario reaches a browser-engine surface"
    )
    skips = (
        [
            f"Chromium skips {len(impact.chromium_skips)} of them: they run only in Firefox,"
            " where function coverage is not measured."
        ]
        if impact.chromium_skips
        else []
    )
    lines = [
        f"{scope} on {hosts}." if impact.contracts else f"{scope}.",
        f"Scope: {impact.reason}.",
        *([f"Browsers: {browsers}."] if impact.contracts else []),
        *skips,
        "",
        "Why:",
        *(f"- {line}" for line in impact.selections),
    ]
    return "\n".join(lines)
