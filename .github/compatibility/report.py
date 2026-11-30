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
"""Turn real-host Playwright results into a reproducible upstream compatibility incident."""

from __future__ import annotations

import argparse
import base64
import difflib
import hashlib
import tomllib
import json
import os
import re
import subprocess
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Iterator

from browser_errors import BrowserError, legacy_console_errors, observed_errors
from presentation import (
    AppearanceStates,
    appearance_differences,
    appearance_states,
    presentation,
    presentation_differences,
    presentation_owners,
    presentation_sources,
    generated_css_locations,
    theme_snapshot_changes,
)
from members import MemberChange, changed_members
from execution_paths import (
    Samples,
    execution_samples,
    execution_deltas,
    repair_execution_excerpt,
)
from host_state import first_measurement_change, measurement_excerpt
from host_errors import sugar_tracebacks

MARKER = "<!-- sugarcubes-upstream-compatibility -->"
BROWSERS = ("chromium", "firefox")


@dataclass(frozen=True)
class Check:
    """Identify the affected user outcome across control and candidate reports."""

    name: str
    browser: str
    source: str
    line: int
    error: str
    attachments: tuple[str, ...]
    assertions: tuple[tuple[str, str], ...]
    browser_errors: tuple[BrowserError, ...] = ()
    measured_browser_errors: bool = False
    host_states: tuple[Any, ...] = ()
    measured_outcomes: tuple[Any, ...] = ()

    @property
    def comparable_states(self) -> tuple[Any, ...]:
        """Use the scenario's declared outcome precision while retaining the complete native measurements."""
        return self.measured_outcomes or self.host_states


MEASURED_DRIFT = "Measured outcome changed with passing assertions"


def setup_incomplete(check: Check) -> bool:
    """Identify browser and fixture acquisition failures before attributing a user outcome."""
    return bool(
        re.search(
            r'while setting up "(?:loaded|unpatchedHost|page|context|browser|backendMeasurement)"'
            r'|Tearing down "(?:context|browser)" exceeded|browserType\.launch:',
            check.error.partition("\n\n")[0],
        )
    )


def outcome_comparison(lane: str, check: Check, control: Check | None) -> str:
    """Classify a terminal observation against the same scenario and browser on the control."""
    if setup_incomplete(check):
        return "Browser or host setup incomplete"
    if lane == "control":
        return "Control failure" if check.error else "Control observation"
    if control is None:
        return "Control unavailable"
    if setup_incomplete(control):
        return (
            "Candidate assertion failed with control setup incomplete"
            if check.error
            else "Control setup incomplete"
        )
    if not check.error:
        if not control.error and first_measurement_change(
            control.comparable_states, check.comparable_states
        ):
            return MEASURED_DRIFT
        return "Recovered" if control.error else "Also passed on the control"
    if not control.error:
        return "New divergence"
    if [value for _, value in control.assertions] == [
        value for _, value in check.assertions
    ] and observed_difference(control.error) == observed_difference(check.error):
        return "Also fails on the control"
    return "Different failure on the candidate and control"


def member_measurements(
    previous: Check,
    current: Check,
    control_dir: Path,
    candidate_dir: Path,
    references: Path,
) -> Iterator[tuple[Path, Path, bool]]:
    """Compare actual member snapshots, using the reviewed fixture when the check passed."""
    for snapshot in (
        "native-members",
        "backend-contract",
        "native-module-exports",
        "native-prototypes",
    ):
        suffix = f"/{snapshot}-actual.json"
        before = next((p for p in previous.attachments if p.endswith(suffix)), None)
        after = next((p for p in current.attachments if p.endswith(suffix)), None)
        if (
            not (before or after)
            or (previous.error and not before)
            or (current.error and not after)
        ):
            continue
        reference = references / current.browser / f"{snapshot}.json"
        yield (
            control_dir / before if before else reference,
            candidate_dir / after if after else reference,
            snapshot == "backend-contract",
        )


def specs(suites: list[dict[str, Any]]) -> Iterator[dict[str, Any]]:
    """Include nested renderer, feature and state groups from Playwright."""
    for suite in suites:
        yield from suite.get("specs", [])
        yield from specs(suite.get("suites", []))


class InterruptedChecks(ValueError):
    """Carry terminal observations and the identities that the runner never finished."""

    def __init__(
        self,
        outcomes: dict[tuple[str, str], Check],
        unfinished: list[dict[str, str]],
        errors: list[dict[str, Any]],
    ) -> None:
        self.outcomes = outcomes
        self.unfinished = unfinished
        self.messages = [
            re.sub(
                r"\x1b\[[0-9;]*m",
                "",
                str(item.get("message") or item.get("value") or item),
            ).strip()
            for item in errors
        ]
        super().__init__("Playwright stopped before qualification completed")

    def evidence(
        self,
        lane: Path,
        contracts: list[dict[str, Any]],
        baseline: dict[tuple[str, str], Check] | None = None,
        lane_name: str | None = None,
    ) -> list[str]:
        """Keep every completed assertion while identifying unobserved behavior for retry."""
        rows = []
        for check in self.outcomes.values():
            rule = next((c for c in contracts if c["test"] in check.name), {})
            before = (baseline or {}).get((check.name, check.browser))
            comparison = outcome_comparison(lane_name or lane.name, check, before)
            rows.append(
                {
                    "scenario": check.name,
                    "comparison": comparison,
                    "controlAssertions": before.assertions if before else None,
                    "browserErrors": [asdict(error) for error in check.browser_errors],
                    "measuredBrowserErrors": check.measured_browser_errors,
                    "controlHostStates": before.host_states if before else None,
                    "controlOutcomes": before.comparable_states if before else None,
                    "observedOutcomes": check.comparable_states,
                    "browser": check.browser,
                    "status": "failed" if check.error else "passed",
                    "assertions": check.assertions,
                    "error": check.error,
                    "source": f"{check.source}:{check.line}",
                    "hostStates": check.host_states,
                    "intendedBehavior": rule.get("assumption"),
                    "repair": rule.get("repair"),
                    "owners": rule.get("owners", []),
                    "attachments": check.attachments,
                }
            )
        failed = [row for row in rows if row["status"] == "failed"]
        (lane / "partial-outcomes.json").write_text(
            json.dumps(
                {
                    "runnerErrors": self.messages,
                    "completed": rows,
                    "unfinished": self.unfinished,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        lines = [
            f"Recorded outcomes include {len(rows) - len(failed)} passed, {len(failed)} failed and "
            f"{len(self.unfinished)} unfinished. See `{lane.name}/partial-outcomes.json` for every check.",
            observation_marker(
                [
                    sorted(
                        (row["browser"], row["scenario"], row["assertions"])
                        for row in failed
                    ),
                    sorted(
                        (row["browser"], row["scenario"], row["status"])
                        for row in self.unfinished
                    ),
                ]
            ),
            "",
        ]
        for message in self.messages[:2]:
            lines.extend([message.partition("\n")[0][:350], ""])
        drift = [row for row in rows if row["comparison"] == MEASURED_DRIFT]
        if drift:
            lines.extend(
                [
                    f"{len(drift)} completed passing checks changed their measured outcome.",
                    "",
                ]
            )
        for row in (failed + drift)[:4]:
            lines.append(
                f"**{row['comparison']}** · {row['browser']} · {row['scenario']} · `{row['source']}`"
            )
            if row["intendedBehavior"]:
                lines.extend(["", str(row["intendedBehavior"]), ""])
            for location, observation in row["assertions"][:2]:
                lines.append(f"- `{location}` {observation}")
            if row["controlHostStates"] is not None:
                lines.extend(
                    measurement_excerpt(row["controlOutcomes"], row["observedOutcomes"])
                )
            if row["repair"]:
                lines.append(str(row["repair"]))
            lines.append("")
        return lines


def checks(
    path: Path, *, require_browser_errors: bool = False
) -> dict[tuple[str, str], Check]:
    """Require a terminal result for each scheduled behavior and browser."""
    report = json.loads(path.read_text(encoding="utf-8"))
    outcomes = {}
    seen: set[tuple[str, str]] = set()
    unfinished = []
    evidence_errors = []
    for spec in specs(report["suites"]):
        for test in spec["tests"]:
            key = (spec["title"], test["projectName"])
            if key in seen:
                raise ValueError(f"Duplicate check identity: {key}")
            seen.add(key)
            results = test["results"]
            if not results or results[-1]["status"] not in {
                "passed",
                "failed",
                "timedOut",
            }:
                unfinished.append(
                    {
                        "scenario": spec["title"],
                        "browser": test["projectName"],
                        "status": results[-1]["status"] if results else "unstarted",
                    }
                )
                continue
            error = ""
            assertions: list[tuple[str, str]] = []
            if results[-1]["status"] != "passed":
                errors = results[-1].get("errors") or [{}]
                for item in errors:
                    message = re.sub(
                        r"\x1b\[[0-9;]*m",
                        "",
                        str(item.get("message") or results[-1]["status"]),
                    )
                    location = item.get("location") or {}
                    file = str(location.get("file") or "").replace("\\", "/")
                    suite = "tests/comfy_contract/"
                    source = (
                        suite + file.split(suite, 1)[1]
                        if suite in file
                        else "tests/comfy_contract/integration/"
                        + spec["file"].replace("\\", "/")
                    )
                    snapshot = re.search(r"(?m)^\s*Snapshot:\s*([^\n]+)", message)
                    observation = observed_difference(message)
                    if snapshot:
                        observation = f"{snapshot[1].strip()} — {observation}"
                    elif message.startswith("Error: ") and not message.startswith(
                        "Error: expect("
                    ):
                        heading = message.splitlines()[0].removeprefix("Error: ")
                        if heading and heading not in observation:
                            observation = f"{heading} — {observation}"
                    assertions.append(
                        (
                            f"Sugar/{source}:{location.get('line') or spec['line']}",
                            observation,
                        )
                    )
                error = "\n\n".join(
                    str(item.get("message") or results[-1]["status"]) for item in errors
                )
                error = re.sub(r"\x1b\[[0-9;]*m", "", error)
            files = []
            attachments = results[-1].get("attachments", [])
            browser_errors: tuple[BrowserError, ...] = ()
            host_states = []
            measured_outcomes = []
            measured_errors = False
            trace = None
            for attachment in attachments:
                if attachment.get("name") == "browser-errors":
                    browser_errors = observed_errors(
                        json.loads(
                            base64.b64decode(attachment.get("body", ""), validate=True)
                        )
                    )
                    measured_errors = True
                if attachment.get("name") in {
                    "measured-host-state",
                    "measured-host-outcome",
                }:
                    captures = (
                        host_states
                        if attachment["name"] == "measured-host-state"
                        else measured_outcomes
                    )
                    captures.append(
                        json.loads(base64.b64decode(attachment["body"], validate=True))
                    )
                raw = attachment.get("path", "").replace("\\", "/")
                if "/artifacts/" in raw:
                    relative = Path("artifacts") / raw.split("/artifacts/", 1)[1]
                    target = (path.parent / relative).resolve()
                    if target.is_relative_to((path.parent / "artifacts").resolve()):
                        files.append(relative.as_posix())
                        if attachment.get("name") == "trace":
                            trace = target
            if (
                require_browser_errors
                and not measured_errors
                and any(a.get("name") == "browser-diagnostics" for a in attachments)
            ):
                raise ValueError(f"Missing browser error capture: {key}")
            if error and not measured_errors and trace and trace.is_file():
                browser_errors = legacy_console_errors(trace)
            for actual in files:
                if actual.endswith("-actual.json"):
                    reference = actual.replace("-actual.json", "-expected.json")
                    if (
                        reference in files
                        and (path.parent / actual).is_file()
                        and (path.parent / reference).is_file()
                    ):
                        before = (
                            (path.parent / reference)
                            .read_text(encoding="utf-8")
                            .splitlines()
                        )
                        after = (
                            (path.parent / actual)
                            .read_text(encoding="utf-8")
                            .splitlines()
                        )
                        error = (
                            "\n".join(
                                difflib.unified_diff(
                                    before, after, "expected", "actual", n=2
                                )
                            )
                            + "\n"
                            + error
                        )
            if measured_outcomes and len(measured_outcomes) != len(host_states):
                message = (
                    f"{key}: observed {len(measured_outcomes)} outcome projections and "
                    f"{len(host_states)} raw measurements. Attach each projection with its corresponding raw state."
                )
                evidence_errors.append({"message": message})
                unfinished.append(
                    {
                        "scenario": key[0],
                        "browser": key[1],
                        "status": "invalid measurement",
                        "reason": message,
                    }
                )
                if not error:
                    continue
                # A missing measurement cannot erase a terminal assertion that already failed.
                measured_outcomes.clear()
            outcomes[key] = Check(
                *key,
                "Sugar/tests/comfy_contract/integration/"
                + spec["file"].replace("\\", "/"),
                spec["line"],
                error,
                tuple(files),
                tuple(assertions),
                browser_errors,
                measured_errors,
                tuple(host_states),
                tuple(measured_outcomes),
            )
    runner_errors = [*report.get("errors", []), *evidence_errors]
    if unfinished or runner_errors:
        raise InterruptedChecks(outcomes, unfinished, runner_errors)
    if not outcomes:
        raise ValueError("No compatibility outcomes were recorded")
    return outcomes


def verify_contract_cases(
    contracts: list[dict[str, Any]],
    outcomes: dict[tuple[str, str], Check],
    browsers: tuple[str, ...] = BROWSERS,
) -> None:
    """Require the same named case for each declared renderer, transport or source in both browsers."""
    for contract in contracts:
        names = {name for name, _ in outcomes if contract["test"] in name}
        expected: set[str] = set()
        prefixes = contract.get("case_prefixes")
        if source := contract.get("case_prefix_source"):
            support = (
                Path(__file__).resolve().parents[2]
                / "Sugar/tests/comfy_contract/support"
            )
            prefixes = [
                form["case"] for form in json.loads((support / source).read_bytes())
            ]
        if prefixes is not None and (
            not isinstance(prefixes, list)
            or not prefixes
            or not all(
                isinstance(prefix, str) and prefix.strip() for prefix in prefixes
            )
        ):
            raise ValueError(f"Invalid real-host case prefixes for {contract['id']}")
        for prefix in prefixes or [""]:
            cases = {
                name for name in names if not prefix or name.startswith(prefix + " ")
            }
            if len(cases) != 1:
                raise ValueError(
                    f"Missing or ambiguous real-host case for {contract['id']} {prefix}: {sorted(cases)}"
                )
            (name,) = cases
            if name in expected:
                raise ValueError(f"Overlapping real-host case prefixes for {name}")
            expected.add(name)
            for browser in browsers:
                if (name, browser) not in outcomes:
                    raise ValueError(f"Missing real-host proof for {name} ({browser})")
        if extra := names - expected:
            raise ValueError(
                f"Undeclared real-host cases for {contract['id']}: {sorted(extra)}"
            )
    for name, browser in outcomes:
        if browser not in {"chromium", "firefox"}:
            raise ValueError(f"Unexpected real-host project for {name}: {browser}")
        if sum(contract["test"] in name for contract in contracts) != 1:
            raise ValueError(f"Missing or ambiguous repair contract for {name}")


def live_fixture_results(
    fixtures: list[str],
    browser: str,
    baseline: dict[tuple[str, str], Check],
    candidate: dict[tuple[str, str], Check],
) -> list[dict[str, str]]:
    """Find the exact registered live case in each browser's completed reports."""
    rows = []
    for fixture in fixtures:
        path, _, title = fixture.partition("::")
        if (
            not title
            or not path.startswith("tests/comfy_contract/integration/")
            or not path.endswith(".live.ts")
        ):
            continue
        row = {"fixture": fixture}
        for lane, checks_by_name in (("control", baseline), ("candidate", candidate)):
            check = checks_by_name.get((title, browser))
            if check is None or check.source != "Sugar/" + path:
                row[lane] = "unmeasured"
            else:
                row[lane] = "failed" if check.error else "passed"
        rows.append(row)
    return rows


def changed_object_fields(lines: list[str]) -> str:
    """Summarize paired scalar properties in Playwright's expected/received object diff."""
    if not any(line.startswith("- Expected") for line in lines):
        return ""
    fields: dict[str, dict[str, str]] = {"-": {}, "+": {}}
    for line in lines:
        if line.startswith("Call log:") or line.startswith("Call Log:"):
            break
        match = re.fullmatch(r'([-+])\s+"([^"]+)":\s*(.+?),?', line)
        if not match:
            if line.startswith(('- ', '+ ')) and not line.startswith(('- Expected', '+ Received')):
                return ""
            continue
        side, name, value = match.groups()
        try:
            literal = json.loads(value)
        except ValueError:
            return ""
        if isinstance(literal, (list, dict)) or name in fields[side]:
            return ""
        fields[side][name] = value
    expected, received = fields["-"], fields["+"]
    if len(expected) < 2 or expected.keys() != received.keys():
        return ""
    return " · ".join(
        f"{name}: {value} → {received[name]}" for name, value in expected.items()
    )


def observed_difference(error: str) -> str:
    """Prefer a measured size, a changed field, or the host error over a generic assertion header."""
    lines = [line.strip() for line in error.splitlines() if line.strip()]
    for line in lines:
        if "Expected an image" in line or "NativeRendererCompatibilityError:" in line:
            return line[:240]
    if any("NativeRendererCompatibilityError@" in line for line in lines):
        message = next((line for line in lines if line.startswith("Error: ")), None)
        if message:
            return message[:240]
    if field_changes := changed_object_fields(lines):
        return field_changes
    measurements = [
        line
        for line in lines
        if line.startswith(
            ("Expected:", "Received:", "Expected string:", "Received string:")
        )
    ]
    if measurements:
        if len(measurements) == 1 and "Error: element(s) not found" in lines:
            selector = next(
                (
                    line.removeprefix("Locator: ")
                    for line in lines
                    if line.startswith("Locator: ")
                ),
                "the reported selector",
            )
            measurements.append(f"Observed: no element matched {selector}")
        return " ".join(measurements[:2])[:240]
    changes = [
        line
        for line in lines
        if line.startswith(("+", "-"))
        and not line.startswith(
            ("+++", "---", "- Expected", "+ Received", "- Timeout ", "- waiting for ")
        )
    ]
    return (
        " ".join(changes[:2])[:240]
        if changes
        else next(iter(lines), "Unknown failure")[:240]
    )


def observation_marker(values: object) -> str:
    """Identify changed evidence across runs without depending on artifact URLs or commit labels."""
    digest = hashlib.sha256(
        json.dumps(values, sort_keys=True, ensure_ascii=True).encode()
    ).hexdigest()
    return f"<!-- observations:{digest} -->"


def summarize(
    matrix: dict[str, Any],
    evidence: Path,
    run_url: str,
    *,
    require_full_suite: bool = False,
    require_ci_stages: bool = False,
    browser_project: str | None = None,
) -> tuple[str, bool, bool]:
    """Compare like-for-like scenarios, keeping infrastructure failures explicitly unknown."""
    repository = Path(__file__).resolve().parents[2]
    contracts_file = (
        repository / "Sugar/tests/comfy_contract/support/host-contracts.toml"
    )
    contracts = tomllib.loads(contracts_file.read_text(encoding="utf-8"))["contract"]
    lines = [
        MARKER,
        "## SugarCubes upstream compatibility",
        "",
        f"[Run and failure artifacts]({run_url})",
        "",
    ]
    baseline: dict[tuple[str, str], Check] = {}
    planned_control: set[tuple[str, str]] = set()
    overview = ["| Host | Passed | Failed |", "| --- | ---: | ---: |"]
    regressions: dict[tuple[str, str, str], set[str]] = {}
    browser_divergences: dict[BrowserError, set[str]] = {}
    failed_contracts: set[str] = set()
    backend_errors: dict[tuple[str, tuple[str, ...]], list[str]] = {}
    failed = False
    complete = True
    control_sources: dict[str, Any] = {}
    control_exceptions: set[tuple[str, tuple[str, ...]]] | None = None
    control_coverage: dict[str, Any] = {}
    control_digest: dict[str, str] = {}
    control_execution: Samples = {}
    control_appearance: AppearanceStates = {}
    control_presentation: dict[tuple[str, str], dict[str, list[str]]] = {}
    inventory = json.loads(
        (contracts_file.parent / "host-dependencies.json").read_text(encoding="utf-8")
    )
    rules = tomllib.loads(
        (contracts_file.parent / "host-ownership.toml").read_text(encoding="utf-8")
    )["interaction"]
    repair_by_expression = {
        (rule["owner"], dependency): rule
        for rule in rules
        for dependency in rule["dependencies"]
    }
    component_rules = {
        dependency.removeprefix("native component "): rule
        for rule in rules
        for dependency in rule["dependencies"]
        if dependency.startswith("native component ")
    }
    changed_interfaces: dict[str, set[str]] = {}
    fixture_evidence: dict[tuple[str, str, str], set[str]] = {}
    sites: dict[tuple[str, str], list[int]] = {}
    delegated_probes: dict[str, set[str]] = {}
    shared_control = evidence / ("chromium-control" if browser_project else "control")
    runtime_control = evidence / (
        f"{browser_project}-control" if browser_project else "control"
    )
    ledger = shared_control / "touch-points.json"
    if ledger.is_file():
        try:
            for site in json.loads(ledger.read_text(encoding="utf-8")):
                if site["kind"] == "DOM probe" and (
                    owner := site.get("declaration_owner")
                ):
                    delegated_probes.setdefault(owner, set()).add(site["assumption"])
                sites.setdefault(
                    (site["path"], site["kind"] + " " + site["assumption"]), []
                ).append(site["line"])
        except (OSError, ValueError, TypeError, KeyError) as error:
            lines.extend([f"**Source location inventory unavailable.** {error}", ""])
            complete, failed = False, True
    style_rules = presentation_owners(rules, inventory, delegated_probes)
    selectors, visual_sites = presentation_sources(inventory, sites, delegated_probes)
    generated_css = generated_css_locations(selectors, visual_sites)
    provider_sites: dict[str, list[str]] = {}
    for (source, expression), line_numbers in sorted(sites.items()):
        if expression.startswith("product theme role "):
            provider_sites.setdefault(
                expression.removeprefix("product theme role "), []
            ).extend(f"{source}:{line}" for line in sorted(set(line_numbers)))
    for lane in matrix["include"]:
        name = lane["name"]
        location = evidence / (f"{browser_project}-{name}" if browser_project else name)
        (location / "partial-outcomes.json").unlink(missing_ok=True)
        execution_artifact = location / "scenario-execution-changes.json"
        execution_artifact.unlink(missing_ok=True)
        execution_changes = []
        state_artifact = location / "scenario-host-states.json"
        state_artifact.unlink(missing_ok=True)
        state_report = []
        presentation_artifact = location / "presentation-changes.json"
        presentation_artifact.unlink(missing_ok=True)
        theme_artifact = location / "theme-role-changes.json"
        theme_artifact.unlink(missing_ok=True)
        lines.append(
            f"### {name} · ComfyUI `{lane['core']}` · frontend `{lane['frontend']}`"
        )
        lines.append("")
        lines.extend(
            [
                f"[ComfyUI source](https://github.com/Comfy-Org/ComfyUI/tree/{lane['core']}) · [Installed frontend](https://pypi.org/project/comfyui-frontend-package/{lane['frontend']}/)",
                "",
            ]
        )
        stages: dict[str, str] = {}
        stages_file = location / "stages.json"
        try:
            if stages_file.is_file() or require_ci_stages:
                stages = json.loads(stages_file.read_text(encoding="utf-8-sig"))
                if not isinstance(stages, dict):
                    raise ValueError("Qualification stage evidence is malformed")
                if (
                    stages.get("install") != "success"
                    or stages.get("drill") == "failure"
                    or (
                        name == "control"
                        and browser_project != "firefox"
                        and stages.get("inventory") != "success"
                    )
                ):
                    lines.extend(
                        [
                            f"**Qualification infrastructure requires attention.** Installation: {stages.get('install')}. Inventory: {stages.get('inventory')}. Failure drill: {stages.get('drill')}.",
                            "",
                        ]
                    )
                    complete, failed = False, True
            actual = json.loads(
                (location / "versions.json").read_text(encoding="utf-8")
            )
            if any(actual[key] != lane[key] for key in ("core", "frontend")):
                raise ValueError(
                    "Installed core/frontend pair differs from the scheduled pair"
                )
            stamp = location / "pack-source.json"
            if stamp.exists() or require_full_suite:
                fingerprint = json.loads(stamp.read_text(encoding="utf-8"))
                if name == "control":
                    control_digest = fingerprint
                elif control_digest and fingerprint != control_digest:
                    raise ValueError(
                        "Installed pack or test sources differ from the control. Replay the same SugarCubes checkout."
                    )
            outcomes = checks(
                location / "checks.json", require_browser_errors=require_ci_stages
            )
            if browser_project and any(
                project != browser_project for _, project in outcomes
            ):
                raise ValueError(
                    f"Unexpected browser in {location.name}: expected {browser_project}"
                )
            coverage_file = location / "coverage-index.json"
            coverage = None
            if coverage_file.exists() or require_full_suite:
                coverage = json.loads(coverage_file.read_text(encoding="utf-8"))
                if (
                    not isinstance(coverage, dict)
                    or not coverage
                    or any(
                        not isinstance(row, dict)
                        or not isinstance(row.get("reached"), list)
                        or not isinstance(row.get("assertions"), list)
                        for row in coverage.values()
                    )
                ):
                    raise ValueError(
                        "Runtime source measurements unavailable or malformed"
                    )
            theme_changes = [
                row
                for check in outcomes.values()
                for row in theme_snapshot_changes(
                    location,
                    contracts_file.parent / "reference-images",
                    check.name,
                    check.browser,
                    check.attachments,
                    provider_sites,
                )
            ]
            if stages and (
                stages.get("runtime") not in {"success", "failure"}
                or (
                    stages["runtime"] == "failure"
                    and not any(c.error for c in outcomes.values())
                )
            ):
                lines.extend(
                    [
                        "**Host runner did not complete successfully.** Inspect the launcher and teardown logs for this lane.",
                        "",
                    ]
                )
                complete, failed = False, True
            if stamp.exists() and control_digest:
                measured_execution = execution_samples(location, set(inventory))
                if name == "control":
                    control_execution = measured_execution
                else:
                    execution_changes = execution_deltas(
                        control_execution, measured_execution, set(outcomes)
                    )
            scene = presentation(location)
            appearance = appearance_states(location)
            if appearance or require_ci_stages or control_appearance:
                required_states = {
                    (check.name, check.browser, state)
                    for check in outcomes.values()
                    if not check.error
                    for contract in contracts
                    if contract["test"] in check.name
                    for state in contract.get("appearance_states", [])
                }
                if absent_states := required_states - appearance.keys():
                    raise ValueError(
                        f"Missing mounted appearance measurements: {sorted(absent_states)}"
                    )

            if require_full_suite and not scene:
                raise ValueError("Native selector and CSS measurements unavailable")
            if require_full_suite:
                verify_contract_cases(
                    contracts,
                    outcomes,
                    (browser_project,) if browser_project else BROWSERS,
                )
            sources = json.loads(
                (location / "upstream.json").read_text(encoding="utf-8")
            )
            host_exceptions = sugar_tracebacks(location / "comfy.log")
            if name == "control":
                control_exceptions = set(host_exceptions)
                baseline = outcomes
                planned_control = set(outcomes)
                control_sources = sources
                control_presentation = scene
                control_appearance = appearance
                if any(check.error for check in outcomes.values()):
                    complete = False
            elif planned_control and outcomes.keys() != planned_control:
                raise ValueError("Control and candidate collected different checks")
        except (OSError, KeyError, ValueError) as error:
            lines.extend([f"**Run incomplete.** {error}", ""])
            if isinstance(error, InterruptedChecks):
                if browser_project and (
                    any(project != browser_project for _, project in error.outcomes)
                    or any(
                        row["browser"] != browser_project for row in error.unfinished
                    )
                ):
                    lines.append(
                        f"Unexpected browser in {location.name}: expected {browser_project}."
                    )
                    overview.append(f"| {name} | incomplete | incomplete |")
                    complete, failed = False, True
                    continue
                lines.extend(error.evidence(location, contracts, baseline, name))
                if name == "control":
                    baseline = error.outcomes
                    planned_control = set(baseline) | {
                        (item["scenario"], item["browser"]) for item in error.unfinished
                    }
                elif planned_control and planned_control != set(error.outcomes) | {
                    (item["scenario"], item["browser"]) for item in error.unfinished
                }:
                    lines.extend(
                        ["**Control and candidate collected different checks.**", ""]
                    )
            overview.append(f"| {name} | incomplete | incomplete |")
            complete = False
            failed = True
            continue
        if theme_changes:
            theme_artifact.write_text(
                json.dumps(theme_changes, indent=2), encoding="utf-8"
            )
            lines.extend(
                [
                    observation_marker(
                        [
                            [
                                row[k]
                                for k in (
                                    "scenario",
                                    "browser",
                                    "phase",
                                    "role",
                                    "expected",
                                    "actual",
                                )
                            ]
                            for row in theme_changes
                        ]
                    ),
                    f"**{len(theme_changes)} theme measurements differ from the checked-in reference.** The values, matching CSS declarations and authored provider locations are in `{location.name}/theme-role-changes.json`.",
                    "",
                ]
            )
            for row in theme_changes[:4]:
                lines.append(
                    f"- {row['scenario']} ({row['browser']}, {row['phase']}), `{row['role']}` · expected `{row['expected']}`, observed `{row['actual']}`. Reference `{row['reference']}`."
                )
                for css in row.get("matchingDeclarations", []):
                    if 0 in css["matches"] and css["value"] == row["actual"]:
                        declaration = css["value"] + (
                            " !important" if css["priority"] == "important" else ""
                        )
                        lines.append(
                            f"  - Matching declaration on the measured node in `{css['sheet']}` (rule `{css['rule']}`), `{css['selector']}` sets `{row['role']}: {declaration}`."
                        )
                        break
            lines.append("")
            failed = True
        browser_evidence = []
        if execution_changes:
            execution_artifact.write_text(
                json.dumps(execution_changes, separators=(",", ":")), encoding="utf-8"
            )
            lines.extend(
                [
                    f"Paired runtime measurements differed in {len(execution_changes)} scenario/browser/runtime combinations. `{location.name}/scenario-execution-changes.json` lists the exact JavaScript functions and Python lines seen only on each host.",
                    "",
                ]
            )
        for check_key, check in outcomes.items():
            control = baseline.get(check_key)
            if (
                name != "control"
                and control
                and not check.error
                and not control.error
                and check.measured_browser_errors != control.measured_browser_errors
            ):
                lines.extend(
                    [
                        f"**Browser error capture incomplete** · {check.browser} · {check.name}",
                        "",
                    ]
                )
                complete, failed = False, True
            for problem in check.browser_errors:
                if name == "control":
                    comparison = "control observation"
                elif control and problem in control.browser_errors:
                    comparison = "also observed on control"
                elif (
                    not control
                    or control.error
                    or not control.measured_browser_errors
                    or setup_incomplete(check)
                ):
                    comparison = "comparison unavailable"
                else:
                    comparison = "new on candidate"
                source = problem.authored_source(repository)
                contract = next((c for c in contracts if c["test"] in check.name), None)
                browser_evidence.append(
                    {
                        "check": check.name,
                        "browser": check.browser,
                        "kind": problem.kind,
                        "message": problem.message,
                        "location": problem.location,
                        "authoredSource": source,
                        "exceptionFrame": problem.stack_location,
                        "scenario": f"{check.source}:{check.line}",
                        "intendedBehavior": contract["assumption"] if contract else "",
                        "comparison": comparison,
                    }
                )
                if comparison == "new on candidate":
                    browser_divergences.setdefault(problem, set()).add(
                        f"{name} ({check.browser}) · {check.name}"
                    )
                    failed = True
        error_artifact = location / "browser-errors.json"
        if browser_evidence:
            error_artifact.write_text(
                json.dumps(browser_evidence, indent=2), encoding="utf-8"
            )
            lines.extend(
                [
                    f"Browser exceptions, emitting sources, affected checks and intended outcomes are in `{location.name}/browser-errors.json`.",
                    "",
                ]
            )
        elif error_artifact.exists():
            error_artifact.unlink()
        for (exception, frames), log_line in host_exceptions.items():
            backend_errors.setdefault((exception, frames), []).append(name)
            if name == "control":
                classification = "Control backend exception"
                complete = False
            elif control_exceptions is None:
                classification = "Backend exception with unavailable control"
            elif (exception, frames) in control_exceptions:
                classification = "Backend exception also on control"
            else:
                classification = "New backend exception"
            lines.extend(
                [
                    f"**{classification}** · `{exception}`",
                    "",
                    "- **Traceback locations** · "
                    + " → ".join(f"`{frame}`" for frame in frames),
                    f"Inspect `{location.name}/comfy.log:{log_line}` and replay the host with the reported core and frontend. The server raised this exception while running the pack.",
                    "",
                ]
            )
            failed = True
        if sources.get("error"):
            lines.extend([f"**Source inspection incomplete.** {sources['error']}", ""])
            complete, failed = False, True
        if name != "control" and (control_presentation or control_appearance):
            passed = {
                key
                for key, check in outcomes.items()
                if not check.error and key in baseline and not baseline[key].error
            }
            missing_scenes = passed.intersection(control_presentation).difference(scene)
            if missing_scenes:
                lines.extend(
                    [
                        f"**Missing native presentation measurements for {len(missing_scenes)} passing checks.**",
                        "",
                    ]
                )
                complete, failed = False, True
            for scenario, browser, state in sorted(
                control_appearance.keys() - appearance.keys()
            ):
                if (scenario, browser) in passed:
                    lines.extend(
                        [
                            f"**Missing mounted appearance measurement.** {scenario} ({browser}), {state}.",
                            "",
                        ]
                    )
                    complete, failed = False, True
            differences = presentation_differences(
                control_presentation, scene, passed, selectors, style_rules
            )
            differences.extend(
                appearance_differences(
                    control_appearance, appearance, selectors, style_rules
                )
            )
            if differences:
                for change in differences:
                    property_name = str(change["selector"])
                    locations = visual_sites.setdefault(property_name, set())
                    property_sources = set(selectors.get(property_name, []))
                    for pattern, paths, uses in generated_css:
                        if pattern.fullmatch(property_name):
                            property_sources.update(paths)
                            locations.update(uses)
                    change["sugarSources"] = sorted(property_sources)
                    change["sugarLocations"] = [
                        f"{path}:{line}" for path, line in sorted(locations)
                    ]
                    if rule := style_rules.get(property_name):
                        changed_interfaces.setdefault(rule["name"], set()).add(
                            property_name
                        )
                lines.append(observation_marker(differences))
                presentation_artifact.write_text(
                    json.dumps(differences, indent=2), encoding="utf-8"
                )
                lines.extend(
                    [
                        f"**{len(differences)} native selector or CSS changes require review.** Every entry in `{location.name}/presentation-changes.json` names the scene, browser, SugarCubes consumers and expected and actual native state.",
                        "",
                    ]
                )
                for item in differences[:4]:
                    state = f" · {item['state']}" if "state" in item else ""
                    selector = str(item["selector"])
                    interface = style_rules.get(selector)
                    visual_locations = sorted(visual_sites.get(selector, set()))
                    if interface is not None:
                        owner_path = interface["owner"]
                        visual_locations.sort(key=lambda site: site[0] != owner_path)
                    source = (
                        f" SugarCubes: `{visual_locations[0][0]}:{visual_locations[0][1]}`."
                        if visual_locations
                        else ""
                    )
                    lines.append(
                        f"- {item['scenario']}{state} ({item['browser']}), `{item['selector']}`: `{item['expected']}` → `{item['actual']}`.{source}"
                    )
                lines.append("")
                failed = True
        if coverage is not None:
            reachable = {path for path, row in coverage.items() if row["reached"]}
            direct = {path for path, row in coverage.items() if row["assertions"]}
            lines.extend(
                [
                    f"Runtime measurements reached {len(reachable)} of {len(coverage)} indexed source files. {len(direct)} have an explicitly assigned outcome assertion. `{location.name}/coverage-index.json` lists every file, scenario, and coverage gap.",
                    "",
                ]
            )
            if name == "control":
                control_coverage = coverage
            elif control_coverage:
                lost = {
                    path: facts["reached"]
                    for path, facts in control_coverage.items()
                    if facts["reached"] and path not in reachable
                }
                if lost:
                    passing = {
                        f"{check.browser}: {check.name}"
                        for key, check in outcomes.items()
                        if not check.error
                        and key in baseline
                        and not baseline[key].error
                    }
                    unverified_losses = {
                        path
                        for path, scenarios in lost.items()
                        if not control_coverage[path]["assertions"]
                        and passing.intersection(scenarios)
                    }
                    (location / "coverage-changes.json").write_text(
                        json.dumps(lost, indent=2), encoding="utf-8"
                    )
                    lines.extend(
                        [
                            f"{len(lost)} previously exercised files had no measured calls on this host. See `{location.name}/coverage-changes.json` for the control scenarios that reached each file.",
                            "",
                        ]
                    )
                    if unverified_losses:
                        lines.append(observation_marker(sorted(unverified_losses)))
                        failed = True
                        lines.extend(
                            [
                                f"**{len(unverified_losses)} unasserted SugarCubes sources stopped executing despite a passing replay.** Check the recorded control scenarios for a silently bypassed integration.",
                                "",
                            ]
                        )
        elif require_full_suite:
            lines.extend(
                [
                    "**Runtime source measurements unavailable.** Inspect the host log and browser runner status.",
                    "",
                ]
            )
            failed, complete = True, False
        if (
            name != "control"
            and control_sources
            and not sources.get("error")
            and not control_sources.get("error")
        ):
            missing = sorted(
                set(control_sources["frontend"]) - set(sources["frontend"])
            )
            changed = {
                k: (v, sources["core"].get(k))
                for k, v in control_sources["core"].items()
                if sources["core"].get(k) != v
            }
            review = {}
            unverified: set[str] = set()
            for path, before in control_sources.get("definitions", {}).items():
                after = sources.get("definitions", {}).get(path)
                if after and before["sha256"] == after["sha256"]:
                    continue
                owners = sorted(
                    {
                        owner
                        for symbol in before["anchors"].split(", ")
                        for owner in control_sources.get("consumers", {}).get(
                            symbol, []
                        )
                    }
                )
                review[path] = {
                    "control": before,
                    "candidate": after,
                    "sugarSources": owners,
                }
                unverified.update(
                    owner
                    for owner in owners
                    if not control_coverage.get(owner, {}).get("assertions")
                )
            for symbol, original in control_sources.get("coreDefinitions", {}).items():
                candidate = sources.get("coreDefinitions", {}).get(symbol)
                if candidate and original["sha256"] == candidate["sha256"]:
                    continue
                review[symbol] = {
                    "control": original,
                    "candidate": candidate,
                    "sugarSources": original["sugarSources"],
                }
                unverified.update(
                    owner
                    for owner in original["sugarSources"]
                    if not control_coverage.get(owner, {}).get("assertions")
                )
            if review:
                changes = {
                    path: [
                        facts["control"].get("sha256"),
                        (facts["candidate"] or {}).get("sha256"),
                    ]
                    for path, facts in review.items()
                }
                lines.append(observation_marker(changes))
                (location / "upstream-review.json").write_text(
                    json.dumps(review, indent=2), encoding="utf-8"
                )
                lines.extend(
                    [
                        f"**{len(review)} upstream source definitions containing SugarCubes dependencies changed.** See `{location.name}/upstream-review.json` for the files, hashes, native selectors, callables and SugarCubes consumers.",
                        "",
                    ]
                )
                if unverified:
                    lines.extend(
                        [
                            f"**Upstream changes require review in {len(unverified)} SugarCubes files without a directly assigned live assertion.** Inspect the listed source dependencies and replay the relevant scenarios before accepting these changes.",
                            "",
                        ]
                    )
                    failed = True
            if missing or changed:
                lines.extend(
                    [
                        "**Upstream implementation changes requiring review**",
                        "",
                        "Compare these upstream definitions with the SugarCubes call sites in the host dependency inventory.",
                        "",
                    ]
                )
                for symbol in missing:
                    owners = control_sources.get("consumers", {}).get(symbol, [])
                    if rule := component_rules.get(symbol):
                        changed_interfaces.setdefault(rule["name"], set()).add(symbol)
                    definition_locations = []
                    definitions = control_sources.get("definitions", {})
                    for path in control_sources["frontend"][symbol]:
                        numbers = (
                            definitions.get(path, {}).get("lines", {}).get(symbol, [])
                        )
                        if numbers:
                            definition_locations.append(f"{path}:{numbers[0]}")
                    refs = definition_locations or control_sources["frontend"][symbol]
                    lines.append(
                        f"- Frontend source no longer contains `{symbol}`. Control locations "
                        + ", ".join(f"`{path}`" for path in refs[:3])
                        + ". SugarCubes consumers "
                        + ", ".join(f"`{path}`" for path in owners[:3])
                        + "."
                    )
                for key, (before, after) in changed.items():
                    lines.append(
                        f"- Core `{key}`: `{before}` → `{after if after is not None else 'absent'}`."
                    )
                lines.append("")
                failed = True
        failures = [check for check in outcomes.values() if check.error]
        overview.append(
            f"| {name} | {len(outcomes) - len(failures)} | {len(failures)} |"
        )
        lines.extend(
            [f"{len(outcomes) - len(failures)} of {len(outcomes)} checks passed.", ""]
        )
        member_report: dict[str, list[MemberChange]] = {}
        fully_attributed: set[tuple[str, str]] = set()
        for check in outcomes.values():
            previous = baseline.get((check.name, check.browser))
            if name == "control" or not previous:
                continue
            measurements = member_measurements(
                previous,
                check,
                runtime_control,
                location,
                contracts_file.parent / "reference-images",
            )
            try:
                member_changes = [
                    entry
                    for before, after, backend in measurements
                    for entry in changed_members(
                        before, after, inventory, sites, backend=backend
                    )
                ]
            except (OSError, ValueError) as error:
                lines.extend([f"**Native member evidence unavailable.** {error}", ""])
                complete, failed = False, True
                continue
            if member_changes:
                member_report.setdefault(check.browser, []).extend(member_changes)
                for entry in member_changes:
                    locations: dict[str, set[int]] = {}
                    repairs = {}
                    for site in entry["consumers"]:
                        source = site["source"]
                        locations.setdefault(source, set()).update(site["lines"])
                        rule = repair_by_expression.get((source, site["expression"]))
                        if rule:
                            repairs[rule["name"]] = rule
                            changed_interfaces.setdefault(rule["name"], set()).add(
                                entry["member"]
                            )
                    if repairs:
                        entry["repairs"] = []
                        for rule in repairs.values():
                            member_repair = {
                                key: rule[key]
                                for key in ("name", "owner", "behavior", "fixtures")
                            }
                            live = live_fixture_results(
                                rule["fixtures"], check.browser, baseline, outcomes
                            )
                            member_repair["liveOutcomes"] = live
                            for row in live:
                                key = (row["fixture"], row["control"], row["candidate"])
                                fixture_evidence.setdefault(key, set()).add(
                                    f"{name} ({check.browser})"
                                )
                            entry["repairs"].append(member_repair)
                    member_owners = {rule["owner"] for rule in repairs.values()}
                    origin = ", ".join(
                        path + (f":{min(locations[path])}" if locations[path] else "")
                        for path in sorted(
                            locations,
                            key=lambda path: (path not in member_owners, path),
                        )[:3]
                    )
                    old = entry.get(
                        "controlKind", "present" if entry["control"] else "absent"
                    )
                    new = entry.get(
                        "candidateKind", "present" if entry["candidate"] else "absent"
                    )
                    lines.append(
                        f"- Native member `{entry['member']}` ({check.browser}): {old} → {new}. Consumers: {origin or 'see host-dependencies.json'}."
                    )
                if all(entry.get("repairs") for entry in member_changes) and any(
                    path.endswith(
                        (
                            "/native-module-exports-actual.json",
                            "/native-prototypes-actual.json",
                            "/native-members-actual.json",
                        )
                    )
                    for path in check.attachments
                ):
                    fully_attributed.add((check.name, check.browser))
        if member_report:
            (location / "native-member-changes.json").write_text(
                json.dumps(member_report, indent=2), encoding="utf-8"
            )
            lines.extend(
                [
                    "",
                    f"Every matched SugarCubes expression and available line number is in `{location.name}/native-member-changes.json`.",
                    "",
                ]
            )
        incidents = failures + [
            check
            for key, check in outcomes.items()
            if not check.error
            and outcome_comparison(name, check, baseline.get(key)) == MEASURED_DRIFT
        ]
        for check in incidents:
            control = baseline.get((check.name, check.browser))
            classification = outcome_comparison(name, check, control)
            if setup_incomplete(check) or (control and setup_incomplete(control)):
                complete = False
            contract = next((c for c in contracts if c["test"] in check.name), None)
            if (
                contract
                and classification != "Browser or host setup incomplete"
                and (check.name, check.browser) not in fully_attributed
            ):
                failed_contracts.add(contract["id"])
            if classification in {"New divergence", MEASURED_DRIFT} and control:
                observation = (
                    check.name,
                    (
                        observed_difference(check.error)
                        if check.error
                        else first_measurement_change(
                            control.comparable_states, check.comparable_states
                        )
                    ),
                    f"{check.source}:{check.line}",
                )
                regressions.setdefault(observation, set()).add(
                    f"{name} ({check.browser})"
                )
            repair = (
                [
                    contract["assumption"],
                    "",
                    contract["repair"],
                    "",
                    "SugarCubes: "
                    + ", ".join(f"`{owner}`" for owner in contract["owners"]),
                    "",
                ]
                if contract
                else []
            )
            prior_states = control.host_states if control and name != "control" else ()
            if check.host_states or prior_states:
                state_report.append(
                    {
                        "scenario": check.name,
                        "browser": check.browser,
                        "classification": classification,
                        "control": prior_states,
                        "observed": check.host_states,
                        **(
                            {
                                "comparedControl": control.comparable_states,
                                "comparedObserved": check.comparable_states,
                            }
                            if control
                            and (control.measured_outcomes or check.measured_outcomes)
                            else {}
                        ),
                    }
                )
            filter_expression = re.escape(check.name).replace("'", "''")
            lines.extend(
                [
                    f"**{classification} · {check.browser} · {check.name}**",
                    "",
                    *repair,
                    *(
                        [
                            f"Complete captured host state: `{location.name}/scenario-host-states.json`.",
                            "",
                        ]
                        if prior_states or check.host_states
                        else []
                    ),
                    *(
                        measurement_excerpt(
                            control.comparable_states, check.comparable_states
                        )
                        if classification == MEASURED_DRIFT and control
                        else (
                            measurement_excerpt(prior_states, check.host_states)
                            if name != "control"
                            else []
                        )
                    ),
                    *repair_execution_excerpt(
                        execution_changes,
                        check.name,
                        check.browser,
                        contract["owners"] if contract else [],
                    ),
                    *[
                        f"- Browser {problem.kind} · {problem.message[:400]} · `{problem.location or 'source unavailable'}`"
                        for problem in check.browser_errors
                    ],
                    f"Reproduction and assertions: `{check.source}:{check.line}`",
                    "",
                    *[
                        f"- `{where}` · {observation}"
                        for where, observation in check.assertions
                    ],
                    observation_marker(
                        [
                            re.sub(
                                r"\d+ pixels \(ratio ",
                                "pixels (ratio ",
                                re.sub(r"(https?://127\.0\.0\.1):\d+", r"\1", value),
                            )
                            for _, value in check.assertions
                        ]
                    ),
                    "",
                    f"Single-check replay from Sugar with PowerShell: `python -m tools.compatibility.host --comfy $comfy --python $python --output $output -- --project {check.browser} --grep '{filter_expression}'`",
                    "",
                    *(
                        [
                            observation_marker(
                                [control.comparable_states, check.comparable_states]
                            )
                        ]
                        if classification == MEASURED_DRIFT and control
                        else []
                    ),
                    *[f"- `{location.name}/{file}`" for file in check.attachments],
                    "",
                    "````text",
                    (
                        check.error
                        or "Playwright assertions passed. Compare the captured outcomes above."
                    )[:2200].replace("````", "''''"),
                    "````",
                    "",
                ]
            )
            if (
                classification == "Different failure on the candidate and control"
                and control
            ):
                previous_failure = "\n".join(value for _, value in control.assertions)
                lines.extend(
                    [
                        "Control observation:",
                        "",
                        "````text",
                        previous_failure.replace("````", "''''"),
                        "````",
                        "",
                    ]
                )
        if incidents:
            failed = True
            lines.extend(
                [
                    "From Sugar/, with the reported ComfyUI checkout and its Python environment:",
                    "",
                    "```",
                    "python -m tools.compatibility.host --comfy <checkout> --python <host-python> --output <new-results-folder>",
                    "```",
                    "",
                ]
            )
        if state_report:
            state_artifact.write_text(
                json.dumps(state_report, indent=2), encoding="utf-8"
            )
    highlights = []
    if changed_interfaces:
        highlights.extend(["### Repair evidence for changed native interfaces", ""])
        for rule in rules:
            members = changed_interfaces.get(rule["name"])
            if members:
                highlights.extend(
                    [
                        f"- **{rule['name']}** · `{rule['owner']}` · "
                        + ", ".join(f"`{key}`" for key in sorted(members)),
                        f"  {rule['behavior']}",
                        "  " + ", ".join(f"`{case}`" for case in rule["fixtures"]),
                        "",
                    ]
                )
    if fixture_evidence:
        highlights.extend(["### User outcomes measured for changed interfaces", ""])
        for (fixture, control_status, candidate_status), lanes in sorted(
            fixture_evidence.items()
        ):
            highlights.extend(
                [
                    f"- `{fixture}` · control **{control_status}** → candidate **{candidate_status}** · {', '.join(sorted(lanes))}",
                    "",
                ]
            )
    if browser_divergences:
        highlights.extend(["### New SugarCubes browser errors", ""])
        for problem, affected in sorted(browser_divergences.items()):
            highlights.extend(
                [
                    f"- **{problem.kind}** · {problem.message[:400]} · `{problem.location or 'source unavailable'}`",
                    "",
                ]
            )
            if source := problem.authored_source(repository):
                highlights.append(f"  Emitted by `{source}`.")
            if problem.stack_location:
                highlights.append(f"  Exception frame `{problem.stack_location}`.")
            highlights.extend(
                [
                    "  " + ", ".join(sorted(affected)),
                    observation_marker(sorted(affected)),
                    "",
                ]
            )
    if backend_errors:
        highlights.extend(["### Server exceptions involving SugarCubes", ""])
        for (exception, frames), hosts in backend_errors.items():
            owner = next(
                frame for frame in reversed(frames) if frame.startswith("Sugar/")
            )
            highlights.extend(
                [f"- **{', '.join(hosts)}** · `{exception}` · `{owner}`", ""]
            )
    if regressions:
        highlights.extend(["### Checks that diverged from the control", ""])
        for (title, example, source), regression_hosts in regressions.items():
            quoted = example.replace("`", "'")
            highlights.extend(
                [
                    f"- **{title}** — {', '.join(sorted(regression_hosts))}. `{quoted}` (`{source}`)",
                    "",
                ]
            )
    interface_file = shared_control / "host-interfaces.json"
    if interface_file.exists() or require_ci_stages:
        try:
            interfaces = json.loads(interface_file.read_text(encoding="utf-8"))
            if not isinstance(interfaces, list) or not interfaces:
                raise ValueError("Missing reviewed Comfy interface records")
            related = [
                row
                for row in interfaces
                if row["name"] not in changed_interfaces
                and failed_contracts.intersection(row["live_contracts"])
            ]
            if related:
                highlights.extend(["### Historical behavior and repair fixtures", ""])
                for row in related:
                    scenarios = sorted(
                        failed_contracts.intersection(row["live_contracts"])
                    )
                    highlights.extend(
                        [
                            f"- **{row['name']}** · `{row['owner']}` · {', '.join(scenarios)}",
                            f"  {row['behavior']}",
                            "  "
                            + ", ".join(f"`{fixture}`" for fixture in row["fixtures"]),
                            "",
                        ]
                    )
                highlights.extend(
                    [
                        "The control artifact's `host-interfaces.json` lists direct module consumers and proof groups for each interface.",
                        "",
                    ]
                )
        except (OSError, TypeError, ValueError, KeyError) as error:
            highlights.extend(
                [f"**Interface repair evidence unavailable.** {error}", ""]
            )
            failed, complete = True, False
    lines[5:5] = [*overview, "", *highlights]
    return "\n".join(lines), failed, complete


def summarize_browser_runs(
    matrix: dict[str, Any],
    evidence: Path,
    url: str,
    *,
    require_full_suite: bool,
    require_ci_stages: bool,
) -> tuple[str, bool, bool]:
    """Compare each isolated browser to its own control, preserving independent acquisition failures."""
    reports = [
        summarize(
            matrix,
            evidence,
            url,
            require_full_suite=require_full_suite,
            require_ci_stages=require_ci_stages,
            browser_project=browser,
        )
        for browser in BROWSERS
    ]
    parts = [
        MARKER,
        "## SugarCubes upstream compatibility",
        "",
        f"[Run and failure artifacts]({url})",
        "",
    ]
    consistent = True
    for lane in matrix["include"]:
        paths = [
            evidence / f"{browser}-{lane['name']}" / "pack-source.json"
            for browser in BROWSERS
        ]
        if all(path.is_file() for path in paths):
            try:
                stamps = [json.loads(path.read_bytes()) for path in paths]
                if stamps[0] != stamps[1]:
                    raise ValueError("installed product or suite digests differ")
            except (OSError, ValueError) as error:
                parts.extend(
                    [
                        f"**Browser jobs used inconsistent source evidence for {lane['name']}.** {error}",
                        "",
                    ]
                )
                consistent = False
    for browser, (report, _, _) in zip(BROWSERS, reports, strict=True):
        parts.extend([f"## {browser.capitalize()}", "", report.split("\n", 5)[5]])
    return (
        "\n".join(parts),
        not consistent or any(failed for _, failed, _ in reports),
        consistent and all(complete for _, _, complete in reports),
    )


def gh(*arguments: str) -> str:
    """Run the issue API in the reporting job only."""
    return subprocess.check_output(
        ["gh", *arguments], text=True, encoding="utf-8", timeout=60
    )


def notify_issue_change(repo: str, number: int, signature: str, body: str) -> None:
    """Deliver a changed result once even if a previous run stopped before updating the issue."""
    marker = f"<!-- sugarcubes-upstream-change:{signature} -->"
    previous = gh(
        "api",
        "--paginate",
        f"repos/{repo}/issues/{number}/comments?per_page=100",
        "--jq",
        r'.[] | select(.user.login == "github-actions[bot]") | .body | split("\n")[0] | select(startswith("<!-- sugarcubes-upstream-change:"))',
    ).splitlines()
    if previous[-1:] == [marker]:
        return
    run = next(
        (
            line
            for line in body.splitlines()
            if line.startswith("[Run and failure artifacts](")
        ),
        "",
    )
    message = f"{marker}\nThe upstream comparison changed. The run contains the latest failures and replay evidence."
    if run:
        message += f"\n\n{run}"
    gh("issue", "comment", str(number), "--repo", repo, "--body", message)


def report_excerpt(body: str, limit: int) -> str:
    """Keep both browsers visible in size-limited issue and job summaries."""
    encoded = body.encode("utf-8")
    if len(encoded) <= limit:
        return body
    chromium = "\n## Chromium\n"
    firefox = "\n## Firefox\n"
    prefix, separator, sections = body.partition(chromium)
    left, other, right = sections.partition(firefox)
    if not separator or not other:
        return encoded[:limit].decode("utf-8", errors="ignore")
    remaining = limit - len((prefix + chromium + firefox).encode("utf-8"))
    if remaining < 0:
        return encoded[:limit].decode("utf-8", errors="ignore")
    left_bytes, right_bytes = left.encode("utf-8"), right.encode("utf-8")
    left_budget = max(remaining // 2, remaining - len(right_bytes))
    right_budget = remaining - min(left_budget, len(left_bytes))
    return (
        prefix
        + chromium
        + left_bytes[:left_budget].decode("utf-8", errors="ignore")
        + firefox
        + right_bytes[:right_budget].decode("utf-8", errors="ignore")
    )


def publish(body: str, failed: bool, repo: str) -> None:
    """Update the one active incident, or resolve it after a fully green comparison."""
    title = "SugarCubes upstream compatibility needs attention"
    issues = json.loads(
        gh(
            "issue",
            "list",
            "--repo",
            repo,
            "--state",
            "open",
            "--search",
            f'"{title}" in:title',
            "--json",
            "number,title,body,author",
            "--limit",
            "100",
        )
    )
    current = next(
        (
            i
            for i in issues
            if i["title"] == title
            and i["body"].startswith(MARKER)
            and i["author"]["login"] in {"app/github-actions", "github-actions[bot]"}
        ),
        None,
    )
    if not current and not failed:
        return
    comparable = "\n".join(
        line.partition(" · ComfyUI ")[0] if line.startswith("### ") else line
        for line in body.splitlines()
        if line.startswith(
            (
                "### ",
                "**",
                "- **",
                "- Native member ",
                "- Frontend source",
                "- Core",
                "Expected:",
                "Received:",
                "<!-- observations:",
                "Upstream release discovery failed",
            )
        )
    )
    signature = hashlib.sha256(comparable.encode()).hexdigest()
    marker = f"<!-- report:{signature} -->"
    unchanged = bool(current and marker in current["body"])
    clipped = report_excerpt(body, 61000)
    if clipped != body:
        clipped += "\n\nFull comparison and every replay artifact are available from the run linked above."
    issue_body = clipped + "\n" + marker
    if current and current["body"] == issue_body and failed:
        return
    with tempfile.TemporaryDirectory() as temporary:
        file = Path(temporary) / "issue.md"
        file.write_text(issue_body, encoding="utf-8")
        if current:
            if failed and not unchanged:
                notify_issue_change(repo, current["number"], signature, body)
            gh(
                "api",
                "--method",
                "PATCH",
                f"repos/{repo}/issues/{current['number']}",
                "-F",
                f"body=@{file}",
            )
            if not failed:
                gh("issue", "close", str(current["number"]), "--repo", repo)
        else:
            gh(
                "issue",
                "create",
                "--repo",
                repo,
                "--title",
                title,
                "--body-file",
                str(file),
            )


def main() -> None:
    """Save a job summary, publish the incident if authorized, and expose terminal state."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--matrix", help="Exact CI matrix, or omit to compare local lane directories"
    )
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--publish", action="store_true")
    parser.add_argument(
        "--browser-artifacts",
        action="store_true",
        help="Compare independently acquired chromium- and firefox-prefixed host artifacts",
    )
    parser.add_argument(
        "--focused",
        action="store_true",
        help="Compare an explicitly selected subset in a local replay",
    )
    options = parser.parse_args()
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    ci = bool(os.environ.get("GITHUB_RUN_ID"))
    if ci and options.focused:
        parser.error("CI qualification requires the full suite")
    url = (
        f"https://github.com/{repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
        if ci
        else options.evidence.resolve().as_uri()
    )
    if options.browser_artifacts and options.matrix is None:
        parser.error("--browser-artifacts requires the scheduled host matrix")
    if options.matrix is None:
        targets = [
            options.evidence / "control",
            *sorted(
                p
                for p in options.evidence.iterdir()
                if p.name != "control" and (p / "versions.json").is_file()
            ),
        ]
        if len(targets) < 2:
            parser.error(
                "Local comparison requires control/ and at least one candidate with versions.json"
            )
        pairs = []
        for target in targets:
            identity = json.loads(
                (target / "versions.json").read_text(encoding="utf-8")
            )
            pairs.append(
                {
                    "name": target.name,
                    "core": identity["core"],
                    "frontend": identity["frontend"],
                }
            )
        options.matrix = json.dumps({"include": pairs})
    if options.matrix:
        compare_runs = (
            summarize_browser_runs if options.browser_artifacts else summarize
        )
        body, failed, complete = compare_runs(
            json.loads(options.matrix),
            options.evidence,
            url,
            require_full_suite=not options.focused,
            require_ci_stages=ci,
        )
    else:
        body = (
            f"{MARKER}\nUpstream release discovery failed.\n\n[Inspect the run]({url})."
        )
        failed, complete = True, False
    destination = (
        Path("compatibility-report.md")
        if ci
        else options.evidence / "compatibility-report.md"
    )
    destination.write_text(body, encoding="utf-8")
    if not ci:
        print(destination)
        if options.publish:
            parser.error("Issue publication requires the trusted CI reporting job")
        raise SystemExit(int(failed))
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as output:
        output.write(
            report_excerpt(body, 60000)
            + (
                "\n\nFull comparison in compatibility-report.md in the report artifact."
                if len(body) > 60000
                else ""
            )
        )
    if options.publish:
        publish(body, failed, repo)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
        output.write(
            f"complete={str(complete).lower()}\nfailed={str(failed).lower()}\n"
        )


if __name__ == "__main__":
    main()
