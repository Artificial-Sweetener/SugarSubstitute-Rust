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
"""Build coverage tables from installed assertions, shipped commands and private interface ownership."""

from __future__ import annotations

import json
from collections import defaultdict
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

from contract_cases import SUPPORT, case_prefixes, contract_for_case, runs_in
from inventory_results import host_behavior_inventory, write_inventory_results

if TYPE_CHECKING:
    from report import Check


def table_row(values: list[str]) -> str:
    """Keep pipes and line breaks within one readable Markdown row."""
    return (
        "| "
        + " | ".join(value.replace("|", r"\|").replace("\n", " ") for value in values)
        + " |"
    )


def write_behavior_review(
    location: Path,
    review: list[dict[str, Any]],
    sites: list[dict[str, Any]],
    scope: dict[str, Any],
) -> None:
    """Group unresolved ownership by product area without crediting an incidental source match."""
    source_sites = {site["path"]: site for site in sites}
    by_area: dict[str, dict[str, set[str]]] = defaultdict(dict)
    for observation in review:
        for path in observation["sites"]:
            site = source_sites[path]
            area = ", ".join(sorted(site["area"])) or "Unassigned area"
            by_area[area].setdefault(path, set()).add(observation["kind"])
    rows = [
        "# Source observations awaiting classification",
        "",
        "The scanner includes SugarCubes, browser, editor and ComfyUI code paths. Only a traced dependency on a Comfy-provided interface or behavior establishes an upstream compatibility obligation. The remaining rows identify expressions to inspect. A neighboring scenario can help locate evidence.",
        "",
    ]
    for label, key in (
        ("SugarCubes CSS", "product_css_observations"),
        ("Browser canvas operations", "browser_canvas_observations"),
        (
            "SugarCubes routes served inside Comfy",
            "installed_product_route_observations",
        ),
        (
            "External editor application members",
            "external_editor_application_observations",
        ),
        ("Awaiting classification", "remaining_observations_for_review"),
    ):
        if key in scope:
            rows.append(f"- {label} — {scope[key]:,} source observations")
    rows += [
        "",
        "| Product area | Sources to review | Sources with a named scenario | Sources without a named scenario |",
        "| --- | ---: | ---: | ---: |",
    ]
    details = []
    for area, paths in sorted(by_area.items()):
        covered_sources = sum(bool(source_sites[path]["contracts"]) for path in paths)
        rows.append(
            table_row(
                [
                    area,
                    str(len(paths)),
                    str(covered_sources),
                    str(len(paths) - covered_sources),
                ]
            )
        )
        details.extend(
            [
                "",
                "## " + area,
                "",
                "| Source | Observed source constructs | Scenarios that name this source |",
                "| --- | --- | --- |",
            ]
        )
        for path, kinds in sorted(paths.items()):
            details.append(
                table_row(
                    [
                        path,
                        ", ".join(sorted(kinds)),
                        ", ".join(sorted(source_sites[path]["contracts"]))
                        or "None assigned",
                    ]
                )
            )
    pending = {
        (path, observation["kind"], observation["expression"], line)
        for observation in review
        for path, lines in observation["sites"].items()
        for line in lines
    }
    matched: set[tuple[str, str, str, int]] = set()
    intents: dict[tuple[str, str], dict[str, set[int]]] = defaultdict(
        lambda: defaultdict(set)
    )
    for site in sites:
        contact = site["path"], site["kind"], site["assumption"], site["line"]
        if contact in pending:
            key = (
                site["path"],
                site["intent"] or "Review the behavior at this call site",
            )
            intents[key][site["kind"] + " " + site["assumption"]].add(site["line"])
            matched.add(contact)
    missing = pending - matched
    if missing:
        raise ValueError(
            f"Review source locations missing from touch-points.json: {sorted(missing)[:3]}"
        )
    details.extend(
        [
            "",
            "## Source expressions by intended operation",
            "",
            "The source description identifies the operation to investigate. Each expression includes its lines in that file. Candidate checks and local test imports are leads for inspecting the exact assertion. Trace who supplies the value or behavior before counting an expression as a ComfyUI dependency.",
            "",
            "| Source and authored intent | Observed expression and source lines | Candidate installed contracts | Local tests importing that source |",
            "| --- | --- | --- | --- |",
        ]
    )
    for (path, intent), expressions in sorted(intents.items()):
        links = []
        for expression, lines in sorted(expressions.items()):
            links.append(expression + " · L" + ", ".join(map(str, sorted(lines))))
        site = source_sites[path]
        details.append(
            table_row(
                [
                    path + " · " + intent,
                    "<br>".join(links),
                    ", ".join(site["contracts"]) or "None assigned",
                    "<br>".join(site.get("direct_local_test_imports", []))
                    or "None indexed",
                ]
            )
        )
    (location / "behavior-review.md").write_text(
        "\n".join(rows + details) + "\n", encoding="utf-8"
    )


BROWSER_INDEPENDENT = "Browser-independent · proven in Chromium"


def browser_independent(
    contracts: list[str], browser: str, grouped: dict[str, list[Check]]
) -> bool:
    """Whether every scenario of these contracts stays out of this browser by design."""
    checks = [check for contract in contracts for check in grouped.get(contract, [])]
    return bool(checks) and not any(runs_in(browser, check.name) for check in checks)


def shipped_commands(
    contracts: list[dict[str, Any]],
    browsers: tuple[str, ...],
    grouped: dict[str, list[Check]],
) -> list[str]:
    """Credit only the registered command's checked outcome in the named browser."""
    rows: list[str] = []
    rows.extend(
        [
            "",
            "## Shipped commands",
            "",
            "The control registration snapshot supplies the command list. A registered command needs a scenario that executes it and asserts the result. A completed command checkpoint survives a failure later in the same workflow.",
            "",
            "| Command | Browser | Command scenario result | Behavior contract |",
            "| --- | --- | --- | --- |",
        ]
    )
    for browser in browsers:
        registry = json.loads(
            (
                SUPPORT / "reference-images" / browser / "extension-registration.json"
            ).read_bytes()
        )
        for entry in registry["commands"]:
            command_id = entry["id"]
            claims = [
                rule
                for rule in contracts
                if command_id in rule.get("registered_commands", [])
            ]
            evidence = []
            for rule in claims:
                for check in grouped[rule["id"]]:
                    if check.browser != browser:
                        continue
                    completed = any(
                        isinstance(state, dict)
                        and state.get("verifiedCommand") == command_id
                        for state in check.host_states
                    )
                    if check.installed_assertion == "Passed on real Comfy" or (
                        completed and check.installed_assertion != "Unverified"
                    ):
                        evidence.append(f"Passed · {check.source}:{check.line}")
                    elif (
                        len(rule["registered_commands"]) == 1
                        and check.installed_assertion == "Failed on real Comfy"
                    ):
                        source, difference = check.failure_observations[0]
                        evidence.append(
                            f"Failed command scenario · {difference} · {source}"
                        )
                    else:
                        evidence.append(
                            f"Unverified · {check.installed_assertion} · {check.source}:{check.line}"
                        )
            if not evidence and browser_independent(
                [rule["id"] for rule in claims], browser, grouped
            ):
                evidence.append(BROWSER_INDEPENDENT)
            values = [
                command_id + " · " + entry["label"],
                browser,
                "<br>".join(evidence) or "Unverified",
                ", ".join(rule["id"] for rule in claims)
                or "No execution scenario assigned",
            ]
            rows.append(table_row(values))
    return rows


def registered_behaviors(
    kind: str,
    browsers: tuple[str, ...],
    grouped: dict[str, list[Check]],
) -> list[str]:
    """Report the verified user outcome or the named gap for each registered setting and hook."""
    filename = "extension-hooks.json" if kind == "hooks" else "setting-behaviors.json"
    entries = json.loads((SUPPORT / filename).read_bytes())
    rows = [
        "",
        "## Shipped " + kind,
        "",
        "Results apply to the named behavior. A failure before that behavior leaves it unverified. Fixture references exercise the named behavior outside this installed host.",
        "",
        "| Registration and host condition | Intended behavior | Browser | Evidence | SugarCubes owner |",
        "| --- | --- | --- | --- | --- |",
    ]
    for browser in browsers:
        snapshot = (
            SUPPORT / "reference-images" / browser / "extension-registration.json"
        )
        registry = json.loads(snapshot.read_bytes())
        observed = (
            {
                ext["name"] + "." + hook
                for ext in registry["extensions"]
                for hook in ext["hooks"]
            }
            if kind == "hooks"
            else set(registry["settings"])
        )
        for key in sorted(observed | set(entries)):
            entry = entries.get(key, {})
            contract = entry.get("contract")
            evidence = []
            for check in grouped.get(contract, []):
                if check.browser == browser:
                    status = check.installed_assertion
                    if status == "Failed on real Comfy":
                        status = "Unverified · associated scenario failed"
                    evidence.append(f"{status} · {check.source}:{check.line}")
                    if check.failure_observations:
                        evidence.append(check.failure_observations[0][1])
            if (
                not evidence
                and contract
                and browser_independent([contract], browser, grouped)
            ):
                evidence.append(BROWSER_INDEPENDENT)
            if not evidence and entry.get("fixture"):
                evidence.append("Fixture only · " + entry["fixture"])
            if not evidence:
                evidence.append("Unverified" + (f" · {contract}" if contract else ""))
            rows.append(
                table_row(
                    [
                        key + " · " + entry.get("condition", "Standalone"),
                        entry.get("behavior", "Needs an intended behavior"),
                        browser,
                        "<br>".join(evidence),
                        entry.get("owner", "Unassigned"),
                    ]
                )
            )
    return rows


def reviewed_interfaces(
    interfaces: Sequence[dict[str, Any]],
    browsers: tuple[str, ...],
    outcomes: dict[tuple[str, str], Check],
    comparisons: dict[tuple[str, str], str],
) -> list[str]:
    """Match historical fixtures to installed scenarios by exact file, title and browser."""
    if not interfaces:
        return []
    rows: list[str] = []
    rows.extend(
        [
            "",
            "## Reviewed host interactions",
            "",
            "Local fixture references identify historical cases. Installed results are credited only to the exact declared scenario, source file and browser. Importing the same owner does not establish its behavior.",
            "",
            "| Interaction and owner | Intended behavior | Local fixtures | Installed scenario evidence |",
            "| --- | --- | --- | --- |",
        ]
    )
    for interface in interfaces:
        local = []
        installed = []
        for fixture in interface["fixtures"]:
            source, _, title = fixture.partition("::")
            if not source.endswith(".live.ts"):
                local.append(fixture)
                continue
            for browser in browsers:
                check = outcomes.get((title, browser))
                if not runs_in(browser, title):
                    installed.append(f"{title} ({browser}, browser-independent)")
                elif check and check.source == "Sugar/" + source:
                    status = comparisons[title, browser]
                    installed.append(
                        f"{title} ({browser}, {check.installed_assertion}, {status})"
                    )
                else:
                    installed.append(f"{title} ({browser}, unverified)")
        values = [
            interface["name"] + " · " + interface["owner"],
            interface["behavior"],
            "<br>".join(local),
            "<br>".join(installed) or ("Fixture only" if local else "Unverified"),
        ]
        rows.append(table_row(values))
    return rows


def write_behavior_coverage(
    location: Path,
    lane: dict[str, Any],
    contracts: list[dict[str, Any]],
    browsers: tuple[str, ...],
    outcomes: dict[tuple[str, str], Check],
    comparisons: dict[tuple[str, str], str],
    interfaces: Sequence[dict[str, Any]] = (),
) -> None:
    """Show the evidence for each intended behavior and host form on the identified install."""

    grouped: dict[str, list[Check]] = defaultdict(list)
    for check in outcomes.values():
        if rule := contract_for_case(contracts, check.name):
            grouped[rule["id"]].append(check)
    rows = [
        f"# Behavior coverage on {lane['name']}",
        "",
        f"ComfyUI `{lane['core']}`, frontend `{lane['frontend']}`.",
        "Each row describes a SugarCubes outcome exercised on an installed Comfy host. A difference between installations establishes where the outcome diverged. Attribution to ComfyUI requires evidence about the upstream interface involved. Recorded editor profiles exercise the installed Comfy page with a replayed editor peer. Missing observations remain unverified.",
        "",
        "| Intended behavior | Host form | Browser | Installed assertion | Control comparison | Scenario and source | SugarCubes owners |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for rule in contracts:
        for prefix in case_prefixes(rule):
            for browser in browsers:
                matches = [
                    check
                    for check in grouped[rule["id"]]
                    if check.browser == browser
                    and (not prefix or check.name.startswith(prefix + " "))
                ]
                form = prefix or "default"
                if rule.get("recorded_profile_directory"):
                    form += " (recorded editor profile)"
                status, comparison, source = "Unverified", "", rule["test"]
                if len(matches) == 1:
                    check = matches[0]
                    comparison = comparisons[check.name, browser]
                    status = check.installed_assertion
                    source = f"{check.name} · `{check.source}:{check.line}`"
                elif matches:
                    comparison = "Ambiguous scenario identity"
                values = [
                    rule["assumption"],
                    form,
                    browser,
                    status,
                    comparison,
                    source,
                    ", ".join(f"`{owner}`" for owner in rule["owners"]),
                ]
                rows.append(table_row(values))
    location.mkdir(parents=True, exist_ok=True)
    inventory = host_behavior_inventory()
    totals = write_inventory_results(
        location, inventory, contracts, browsers, grouped, comparisons
    )
    rows[4:4] = [
        "Each inventoried SugarCubes behavior has its intended result, host dependency, repair owner and run evidence in [host-behavior-results.json](host-behavior-results.json).",
        "",
        "| Browser | Passed | Failed | Unavailable on this host | Unverified or partly exercised | No check assigned |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        *(
            table_row(
                [
                    browser,
                    *(
                        str(counts[key])
                        for key in (
                            "Passed on real Comfy",
                            "Failed on real Comfy",
                            "Unavailable on this host",
                            "Unverified",
                            "No check assigned",
                        )
                    ),
                ]
            )
            for browser, counts in totals.items()
        ),
        "",
    ]
    rows.extend(shipped_commands(contracts, browsers, grouped))
    for kind in ("settings", "hooks"):
        rows.extend(registered_behaviors(kind, browsers, grouped))
    rows.extend(reviewed_interfaces(interfaces, browsers, outcomes, comparisons))
    (location / "behavior-coverage.md").write_text(
        "\n".join(rows) + "\n", encoding="utf-8"
    )
