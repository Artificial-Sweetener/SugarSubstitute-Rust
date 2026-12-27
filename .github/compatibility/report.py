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
import hashlib
import tomllib
import json
import os
import re
from collections import Counter
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from source_review import (
    capability_finding,
    change_location,
    comparable_sources,
    definition_changes,
    frontend_location,
    related_core_changes,
    related_frontend_locations,
)
from behavior_coverage import write_behavior_coverage, write_behavior_review
from issue_alert import MARKER, publish, report_excerpt
from qualification import Qualification, Regression
from witness import (
    EXERCISED,
    LIVE,
    UNPROVEN,
    AddressClaim,
    absence_gap,
    address_claim,
    condition_gap,
    evidence_gap,
    measurement_gap,
    exercised_conditions,
    unproven_conditions,
)
from inventory_results import behavior_exceptions, claimed_behaviors
from browser_errors import (
    BrowserError,
    declared_errors,
    legacy_console_errors,
    observed_errors,
    undeclared,
)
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
import reviewed_findings as reviewable
from reviewed_findings import ReviewLedger, load_record
from route_repairs import route_repair_excerpt
from execution_paths import (
    Samples,
    execution_samples,
    execution_deltas,
    repair_execution_excerpt,
)
from host_state import (
    REFERENCE_LINE_ENDINGS,
    first_measurement_change,
    measurement_excerpt,
    artifact_path,
    json_snapshot_summaries,
    screenshot_regions,
)
from host_errors import BackendFrame, backend_error_highlights, sugar_tracebacks
from contract_cases import (
    BROWSERS,
    SUPPORT,
    case_prefixes,
    case_runs_in,
    contract_for_case,
    load_contracts,
    required_contracts,
    runs_in,
    scheduled_browsers,
)
from shards import (
    assemble,
    host_versions,
    lane_contracts,
    partitions,
    restrict_proofs,
    specs,
    valid_sources,
)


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
    valid_measurements: bool = True

    @property
    def reference_format_failure(self) -> bool:
        """Identify a failed snapshot whose attached JSON values all match byte-for-byte after LF normalization."""
        return bool(self.error and self.assertions) and all(
            message.endswith(REFERENCE_LINE_ENDINGS) for _, message in self.assertions
        )

    @staticmethod
    def inventory_observation(message: str) -> bool:
        return message.partition(" — ")[0] in (
            "native-members.json",
            "native-prototypes.json",
            "native-style-selectors.json",
        )

    @property
    def interface_snapshot_only(self) -> bool:
        """An inventory of native members or matching selectors cannot prove a user failure."""
        return bool(self.error and self.assertions) and all(
            self.inventory_observation(message) for _, message in self.assertions
        )

    @property
    def primary_failure(self) -> tuple[str, str]:
        """Lead with the failing behavior even when a host inventory also changed."""
        return min(
            self.failure_observations,
            key=lambda item: self.inventory_observation(item[1]),
        )

    @property
    def installed_assertion(self) -> str:
        """Describe only the behavior reached by this browser on this host."""
        if (
            self.reference_format_failure
            or self.interface_snapshot_only
            or setup_incomplete(self)
            or not self.valid_measurements
        ):
            return "Unverified"
        return "Failed on real Comfy" if self.error else "Passed on real Comfy"

    @property
    def comparable_states(self) -> tuple[Any, ...]:
        """Use the scenario's declared outcome precision while retaining the complete native measurements."""
        return self.measured_outcomes or self.host_states

    @property
    def failure_observations(self) -> tuple[tuple[str, str], ...]:
        """Pair failures with their assertion locations, including runner-level failures."""
        if self.assertions:
            return self.assertions
        if self.error:
            return ((f"{self.source}:{self.line}", observed_difference(self.error)),)
        return ()


MEASURED_DRIFT = "Measured outcome changed with passing assertions"
FAILED_MEASUREMENT_DRIFT = "Measured outcome changed before the same assertion failed"


def scenario_replay(check: Check, *related: Check) -> str:
    """Run related cases once in a single new output directory on the observed browser."""
    expression = "|".join(re.escape(case.name) for case in (check, *related)).replace(
        "'", "''"
    )
    return (
        "python -m tools.compatibility.host --with-manager --comfy $comfy --python $python --output $output "
        rf"-- --project {check.browser} --grep '(?:{expression})(?: @\S+)*$'"
    )


def startup_observation(check: Check) -> dict[str, Any]:
    """Read the installed page's acquisition evidence only when its scenario failed."""
    if check.error:
        for state in check.host_states:
            startup = state.get("startup") if isinstance(state, dict) else None
            if isinstance(startup, dict) and startup.get("outcome") in (
                "failed",
                "unconfirmed",
            ):
                return startup
    return {}


def startup_repair(check: Check) -> list[str]:
    """Describe which parts of the real extension loaded before the user action could run."""
    observed = startup_observation(check)
    if not observed:
        return []
    scripts = observed.get("completedPackScripts", [])
    pending = observed.get("pendingPaths", [])
    errors = observed.get("errors", [])
    if (
        not isinstance(scripts, list)
        or not all(isinstance(path, str) for path in scripts)
        or not isinstance(pending, list)
        or not all(isinstance(path, str) for path in pending)
        or not isinstance(errors, list)
        or not all(
            isinstance(item, dict)
            and isinstance(item.get("problem"), str)
            and isinstance(item.get("path"), str)
            for item in errors
        )
    ):
        return [
            "Frontend startup stopped before the scenario. The captured startup request evidence is malformed.",
            "",
        ]
    lines = [
        "The feature scenario stopped during frontend startup.",
        (
            "SugarCubes.UI explicitly reported failed."
            if observed["outcome"] == "failed"
            else "The browser never confirmed a terminal SugarCubes.UI setup result."
        ),
        f"The browser finished {len(scripts)} distinct local SugarCubes script requests. {len(pending)} distinct local paths were still pending.",
    ]
    for failure in errors[:5]:
        lines.append(f"- {failure['problem']} · `{failure['path']}`")
    if pending:
        lines.append(
            "Pending paths include "
            + ", ".join(f"`{path}`" for path in pending[:5])
            + "."
        )
    lines.extend(
        [
            "Inspect the first module or setup error in browser-errors and the page-load signal in `Sugar/frontend/comfyui/ui/core/updates/PageLoadReport.ts`. The full script list, pending paths and request errors are in the recorded host state.",
            "",
        ]
    )
    return lines


def setup_incomplete(check: Check) -> bool:
    """Identify browser and fixture acquisition failures before attributing a user outcome."""
    return bool(startup_observation(check)) or bool(
        re.search(
            r'while setting up "(?:loaded|unpatchedHost|page|context|browser|backendMeasurement)"'
            r'|Tearing down "(?:context|browser)" exceeded|browserType\.launch:',
            check.error.partition("\n\n")[0],
        )
    )


def shared_failure_measurement(check: Check, control: Check | None) -> str:
    """Compare only captures reached on both hosts before a feature assertion failed."""
    if not control or not (check.error and control.error):
        return ""
    if setup_incomplete(check) or setup_incomplete(control):
        return ""
    if not (check.valid_measurements and control.valid_measurements):
        return ""
    if bool(check.measured_outcomes) != bool(control.measured_outcomes):
        return ""
    shared = min(len(check.comparable_states), len(control.comparable_states))
    return first_measurement_change(
        control.comparable_states[:shared], check.comparable_states[:shared]
    )


@dataclass
class ScenarioFindings:
    """Collect confirmed scenario changes from every completed observation in the run."""

    regressions: dict[tuple[str, str, str], set[str]] = field(default_factory=dict)
    changed_failures: dict[tuple[str, str, str, str], set[str]] = field(
        default_factory=dict
    )
    failure_measurements: dict[tuple[str, str, str], set[str]] = field(
        default_factory=dict
    )

    def record(
        self,
        lane: str,
        check: Check,
        control: Check | None,
        classification: str,
    ) -> str:
        """Group actionable evidence by scenario, difference, assertion source and affected hosts."""
        if control and (
            classification == "New divergence"
            or (
                classification == MEASURED_DRIFT
                and check.measured_outcomes
                and control.measured_outcomes
            )
        ):
            measured = check.failure_observations or (
                (
                    f"{check.source}:{check.line}",
                    first_measurement_change(
                        control.comparable_states, check.comparable_states
                    ),
                ),
            )
            first_field = (
                first_measurement_change(
                    control.comparable_states, check.comparable_states
                )
                if check.failure_observations
                and control.comparable_states
                and check.comparable_states
                else ""
            )
            for index, (source, difference) in enumerate(measured):
                if index == 0 and first_field and first_field not in difference:
                    difference = f"{difference} · {first_field}"
                self.regressions.setdefault(
                    (check.name, difference, source), set()
                ).add(f"{lane} ({check.browser})")
        elif (
            classification == "Different failure on the candidate and control"
            and control
        ):
            before = Counter(control.failure_observations)
            after = Counter(check.failure_observations)
            host = f"{lane} ({check.browser})"
            for side, observations in (
                ("Candidate", after - before),
                ("Control", before - after),
            ):
                for (source, value), count in observations.items():
                    difference = f"{count} × {value}" if count > 1 else value
                    self.changed_failures.setdefault(
                        (check.name, side, difference, source), set()
                    ).add(host)
        difference = (
            shared_failure_measurement(check, control) if lane != "control" else ""
        )
        if difference:
            key = (check.name, difference, f"{check.source}:{check.line}")
            self.failure_measurements.setdefault(key, set()).add(
                f"{lane} ({check.browser})"
            )
        return difference


def outcome_comparison(lane: str, check: Check, control: Check | None) -> str:
    """Classify a terminal observation against the same scenario and browser on the control."""
    if startup_observation(check).get("outcome") == "failed":
        return "SugarCubes frontend setup failed before the scenario"
    if setup_incomplete(check):
        return "Browser or host setup incomplete"
    if check.reference_format_failure:
        return "Reference file line endings differ"
    if check.interface_snapshot_only:
        return "Native interface changed, user impact unverified"
    if control and control.reference_format_failure and not check.error:
        return "Control reference file line endings differ"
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
    if Counter(control.failure_observations) == Counter(check.failure_observations):
        if shared_failure_measurement(check, control):
            return FAILED_MEASUREMENT_DRIFT
        return "Also fails on the control"
    return "Different failure on the candidate and control"


def renderer_repair_evidence(review: dict[str, Any]) -> list[str]:
    """Explain which part of native module acquisition failed in this installed frontend."""
    lines = [
        f"The renderer lookup visited {review['visitedCount']} modules. The shipped frontend contains {review['javascriptFiles']} JavaScript files."
    ]
    for path, outcome in review["componentExports"].items():
        if outcome == "native component export found":
            lines.append(f"- The native component export was found in `{path}`.")
    for name, locations in review["markers"].items():
        if not locations["shipped"]:
            lines.append(f"- No shipped JavaScript file contains the literal `{name}`.")
        elif locations["outsideTraversal"]:
            outside = locations["outsideTraversal"]
            lines.append(
                f"- {len(outside)} unvisited files contain `{name}`, including `{outside[0]}`."
            )
    return [*lines, ""]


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
            rule = contract_for_case(contracts, check.name) or {}
            before = (baseline or {}).get((check.name, check.browser))
            comparison = outcome_comparison(lane_name or lane.name, check, before)
            rows.append(
                {
                    "scenario": check.name,
                    "comparison": comparison,
                    "sharedFailureMeasurement": shared_failure_measurement(
                        check, before
                    ),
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
                    "replay": scenario_replay(check),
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
        drift = [row for row in rows if row["comparison"] == MEASURED_DRIFT]
        lines = [
            f"Recorded outcomes include {len(rows) - len(failed)} passed, {len(failed)} failed and "
            f"{len(self.unfinished)} unfinished. See `{lane.name}/partial-outcomes.json` for every check.",
            observation_marker(
                [
                    sorted(
                        (
                            row["browser"],
                            row["scenario"],
                            row["assertions"],
                            (
                                observation_marker(
                                    [row["controlOutcomes"], row["observedOutcomes"]]
                                )
                                if row["sharedFailureMeasurement"]
                                or row["comparison"] == MEASURED_DRIFT
                                else None
                            ),
                        )
                        for row in failed + drift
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
        if drift:
            lines.extend(
                [
                    f"{len(drift)} completed passing checks changed their measured outcome.",
                    "",
                ]
            )
        changed = [row for row in failed if row["sharedFailureMeasurement"]]
        for row in (
            changed + drift + [r for r in failed if not r["sharedFailureMeasurement"]]
        )[:4]:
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
            if row["owners"]:
                lines.append(
                    "SugarCubes: " + ", ".join(f"`{owner}`" for owner in row["owners"])
                )
            lines.extend(
                [
                    "",
                    f"Single-check replay from Sugar with PowerShell: `{row['replay']}`",
                    "",
                ]
            )
        return lines


def observation_digest(
    lane: dict[str, str], key: tuple[str, str], attachments: list[dict[str, Any]]
) -> str:
    """Recompute the Playwright receipt for this host, scenario, browser and ordered payloads."""
    measurements = [
        [item["name"], item["body"]]
        for item in attachments
        if item.get("name") in {"measured-host-state", "measured-host-outcome"}
    ]
    payload = [lane["core"], lane["frontend"], *key, measurements]
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def checks(
    path: Path,
    *,
    require_browser_errors: bool = False,
    host: dict[str, str] | None = None,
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
            attachments = results[-1].get("attachments", [])
            snapshots = json_snapshot_summaries(path.parent, attachments)
            regions = screenshot_regions(path.parent, attachments)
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
                    scenario_file = spec["file"].replace("\\", "/")
                    source = suite + "integration/" + scenario_file
                    line = spec["line"]
                    if location.get("line"):
                        if suite in file:
                            source = suite + file.split(suite, 1)[1]
                            line = location["line"]
                        elif file == scenario_file:
                            line = location["line"]
                    snapshot = re.search(r"(?m)^\s*Snapshot:\s*([^\n]+)", message)
                    observation = observed_difference(message)
                    if snapshot:
                        label = snapshot[1].strip()
                        observation = f"{label} — {snapshots.get(label, observation)}"
                        if label in regions:
                            region = regions[label]
                            if re.search(r"\b\d+ pixels \(ratio ", observation):
                                region = (
                                    "Changed region " + region.partition(" inside ")[2]
                                )
                            observation = observation.rstrip(".") + ". " + region
                    elif message.startswith("Error: ") and not message.startswith(
                        "Error: expect("
                    ):
                        heading = message.splitlines()[0].removeprefix("Error: ")
                        if heading and heading not in observation:
                            observation = f"{heading} — {observation}"
                    assertions.append(
                        (
                            f"Sugar/{source}:{line}",
                            observation,
                        )
                    )
                error = "\n\n".join(
                    str(item.get("message") or results[-1]["status"]) for item in errors
                )
                error = re.sub(r"\x1b\[[0-9;]*m", "", error)
            files = []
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
                relative = artifact_path(path.parent, attachment.get("path", ""))
                if relative is not None:
                    files.append(relative.as_posix())
                    if attachment.get("name") == "trace":
                        trace = path.parent / relative
            if (
                require_browser_errors
                and not measured_errors
                and any(a.get("name") == "browser-diagnostics" for a in attachments)
            ):
                raise ValueError(f"Missing browser error capture: {key}")
            if error and not measured_errors and trace and trace.is_file():
                browser_errors = legacy_console_errors(trace)
            browser_errors = undeclared(
                browser_errors,
                declared_errors(
                    test.get("annotations"), results[-1].get("annotations")
                ),
            )
            if snapshots and error:
                error = (
                    "\n".join(
                        f"Snapshot difference: {name} — {changes}"
                        for name, changes in snapshots.items()
                    )
                    + "\n"
                    + error
                )
            valid_measurements = not measured_outcomes or len(measured_outcomes) == len(
                host_states
            )
            if host and not error:
                expected = observation_digest(host, key, attachments)
                digests = [
                    base64.b64decode(a["body"], validate=True)
                    for a in attachments
                    if a.get("name") == "observation-digest"
                ]
                if digests != [expected.encode()]:
                    message = f"{key}: missing or mismatched observation digest"
                    evidence_errors.append({"message": message})
                    unfinished.append(
                        {
                            "scenario": key[0],
                            "browser": key[1],
                            "status": "invalid measurement",
                            "reason": message,
                        }
                    )
                    continue
            if not valid_measurements:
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
                valid_measurements,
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
    """Require each declared renderer, transport or source case in every browser that runs it."""
    for contract in contracts:
        names = {name for name, _ in outcomes if contract["test"] in name}
        expected: set[str] = set()
        for prefix in case_prefixes(contract):
            cases = {
                name for name in names if not prefix or name.startswith(prefix + " ")
            }
            if not cases and not any(
                case_runs_in(browser, contract, prefix) for browser in browsers
            ):
                # Firefox runs only browser-dependent scenarios, so it owes no case for this one.
                continue
            if len(cases) != 1:
                raise ValueError(
                    f"Missing or ambiguous real-host case for {contract['id']} {prefix}: {sorted(cases)}"
                )
            (name,) = cases
            if name in expected:
                raise ValueError(f"Overlapping real-host case prefixes for {name}")
            expected.add(name)
            for browser in browsers:
                if runs_in(browser, name) and (name, browser) not in outcomes:
                    raise ValueError(f"Missing real-host proof for {name} ({browser})")
        if extra := names - expected:
            raise ValueError(
                f"Undeclared real-host cases for {contract['id']}: {sorted(extra)}"
            )
    for name, browser in outcomes:
        if browser not in {"chromium", "firefox"}:
            raise ValueError(f"Unexpected real-host project for {name}: {browser}")
        if not contract_for_case(contracts, name):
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


def historical_repair_fixtures(
    interfaces: list[dict[str, Any]],
    failed_contracts: set[str],
    contracts: list[dict[str, Any]],
    changed_interfaces: dict[str, set[str]],
) -> list[str]:
    """Show the failed behavior's declared fixtures and owners before its wider import graph."""
    failures = {
        rule["id"]: rule for rule in contracts if rule["id"] in failed_contracts
    }
    direct = []
    downstream = 0
    for row in interfaces:
        if row["name"] in changed_interfaces:
            continue
        fixture_contracts = set()
        for fixture in row["fixtures"]:
            path, _, title = fixture.partition("::")
            if path.startswith("tests/comfy_contract/integration/") and path.endswith(
                ".live.ts"
            ):
                rule = contract_for_case(contracts, title)
                if rule and rule["id"] in failures:
                    fixture_contracts.add(rule["id"])
        inherited = failed_contracts.intersection(row["live_contracts"])
        owners = {
            key for key, rule in failures.items() if row["owner"] in rule["owners"]
        }
        cases = fixture_contracts | owners
        if not cases and inherited:
            if "live_contract_sources" in row:
                downstream += 1
                continue
            cases = inherited
        if cases:
            direct.append((not fixture_contracts, row["name"], row, cases))
    if not direct and not downstream:
        return []
    lines = ["### Historical behavior and repair fixtures", ""]
    for _, _, row, cases in sorted(direct, key=lambda item: item[:2]):
        lines.extend(
            [
                f"- **{row['name']}** · `{row['owner']}` · {', '.join(sorted(cases))}",
                f"  {row['behavior']}",
                *(
                    f"  - `{probe['query']}` at `Sugar/{probe['query_source']}`. "
                    f"The native search root is acquired at `Sugar/{probe['scope_source']}`."
                    for probe in row.get("scoped_dom_queries", [])
                ),
                "  " + ", ".join(f"`{fixture}`" for fixture in row["fixtures"]),
                "",
            ]
        )
    if downstream:
        lines.extend(
            [
                f"Additional interfaces used by the affected code through module imports ({downstream}). "
                "The control artifact's `host-interfaces.json` lists their downstream consumers, fixtures and proof groups.",
                "",
            ]
        )
    return lines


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
            if line.startswith(("- ", "+ ")) and not line.startswith(
                ("- Expected", "+ Received")
            ):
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
        if (
            "Expected an image" in line
            or "NativeRendererCompatibilityError:" in line
            or re.match(r"^\d+ pixels \(ratio ", line)
        ):
            return line[:240]
    for line in lines:
        if line.startswith("Snapshot difference: "):
            return line.removeprefix("Snapshot difference: ")
    if any("NativeRendererCompatibilityError@" in line for line in lines):
        message = next((line for line in lines if line.startswith("Error: ")), None)
        if message:
            return message[:240]
    timeout = re.search(
        r"(?m)^TimeoutError: apiRequestContext\.\w+: Timeout (\d+)ms exceeded\.", error
    )
    if timeout:
        request = re.search(r"(?m)^\s*-\s*→\s*([A-Z]+)\s+(\S+)", error[timeout.end() :])
        if request:
            target = re.sub(
                r"^https?://(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?=/)",
                "",
                request[2],
            )
            return f"{request[1]} {target} timed out after {timeout[1]} ms"
    action = re.search(
        r"(?m)^TimeoutError: locator\.(\w+): Timeout (\d+)ms exceeded", error
    )
    if action:
        for line in reversed(lines):
            if line.endswith(" intercepts pointer events"):
                blocker = (
                    line.removeprefix("- ")
                    .removesuffix(" intercepts pointer events")
                    .split(" from <", 1)[0]
                )
                target = next(
                    (
                        line.partition("- waiting for ")[2]
                        for line in lines
                        if line.startswith("- waiting for ")
                    ),
                    "the target",
                )
                return f"{action[1]} on {target[:85]} timed out after {action[2]} ms. Pointer intercepted by {blocker[:145]}"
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
        selector = next(
            (
                line.removeprefix("Locator:").strip()
                for line in lines
                if line.startswith("Locator:")
            ),
            "",
        )
        if len(measurements) == 1 and "Error: element(s) not found" in lines:
            measurements.append(
                f"Observed: no element matched {selector or 'the reported selector'}"
            )
            return " ".join(measurements)[:240]
        observed = " ".join(measurements[:2])
        return (f"{observed} on {selector}" if selector else observed)[:240]
    changes = [
        line
        for line in lines
        if line.startswith(("+", "-"))
        and not line.startswith(
            ("+++", "---", "- Expected", "+ Received", "- Timeout ", "- waiting for ")
        )
    ]
    removed = next((line for line in changes if line.startswith("-")), "")
    added = next((line for line in changes if line.startswith("+")), "")
    return (
        " ".join([removed, added] if removed and added else changes[:2])[:240]
        if changes
        else next(iter(lines), "Unknown failure")[:240]
    )


def unreviewed_note(unreviewed: int, found: int) -> list[str]:
    """Say how many of a group's findings the reviewed record does not hold yet."""
    if not found:
        return []
    if not unreviewed:
        return [f"All {found} are in the reviewed record.", ""]
    return [
        f"{unreviewed} of {found} are not in the reviewed record (`{reviewable.FINDINGS_FILE}`).",
        "",
    ]


def observation_marker(values: object) -> str:
    """Identify changed evidence across runs without depending on artifact URLs or commit labels."""
    digest = hashlib.sha256(
        json.dumps(values, sort_keys=True, ensure_ascii=True).encode()
    ).hexdigest()
    return f"<!-- observations:{digest} -->"


def matched_host_changes(
    matched: list[tuple[dict[str, str], dict[tuple[str, str], Check]]],
) -> list[str]:
    """Compare real installations that share a core revision or a frontend version."""
    lines = []
    for index, (candidate, after) in enumerate(matched):
        for reference, before in matched[:index]:
            same_core = candidate["core"] == reference["core"]
            same_frontend = candidate["frontend"] == reference["frontend"]
            if same_core == same_frontend:
                continue
            compared = 0
            differences = []
            for key in sorted(before.keys() & after.keys()):
                prior, current = before[key], after[key]
                if "Unverified" in (
                    prior.installed_assertion,
                    current.installed_assertion,
                ):
                    continue
                compared += 1
                status = outcome_comparison(candidate["name"], current, prior)
                if status in (
                    "Also passed on the control",
                    "Also fails on the control",
                ):
                    continue
                if status == MEASURED_DRIFT:
                    detail = first_measurement_change(
                        prior.comparable_states, current.comparable_states
                    )
                elif status == FAILED_MEASUREMENT_DRIFT:
                    detail = shared_failure_measurement(current, prior)
                elif prior.error and current.error:
                    before_counts = Counter(prior.failure_observations)
                    after_counts = Counter(current.failure_observations)
                    detail = " · ".join(
                        f"{before_counts[observation]} → {after_counts[observation]} "
                        f"occurrences at `{observation[0]}` — {observation[1]}"
                        for observation in (before_counts | after_counts)
                        if before_counts[observation] != after_counts[observation]
                    )
                else:
                    earlier = (
                        " · ".join(value for _, value in prior.failure_observations)
                        or "Passed"
                    )
                    later = (
                        " · ".join(value for _, value in current.failure_observations)
                        or "Passed"
                    )
                    detail = earlier[:260] + " → " + later[:260]
                differences.append(
                    f"- **{current.name}** ({current.browser}) · {detail} (`{current.source}:{current.line}`)"
                )
            fixed = (
                "Same core " + candidate["core"]
                if same_core
                else "Same frontend " + candidate["frontend"]
            )
            changed = "frontend" if same_core else "core"
            lines.extend(
                [
                    f"**{reference['name']} → {candidate['name']}** · {fixed} · {changed} "
                    f"`{reference[changed]}` → `{candidate[changed]}`. "
                    f"{compared} comparable scenarios, {len(differences)} changed, "
                    f"{len(before.keys() | after.keys()) - compared} unverified.",
                    "",
                    *differences,
                    "",
                ]
            )
    return (
        ["### Comparisons holding one host component constant", "", *lines]
        if lines
        else []
    )


def measured_call_refusal(check: Check) -> str:
    """Identify a rejected Python call by its actual provider and signature check."""
    for state in check.host_states:
        if not isinstance(state, dict) or state.get("accepted") is not False:
            continue
        symbol, reason = state.get("nativeSymbol"), state.get("reason")
        if isinstance(symbol, str) and symbol and isinstance(reason, str) and reason:
            return f"{symbol.rsplit('.', 1)[-1]}() {reason}"
    return ""


def owned_divergences(
    frames: tuple[BackendFrame, ...], regressions: list[Regression]
) -> list[str]:
    """Name the host's diverged scenarios owned by a SugarCubes module the traceback passed through."""
    modules = {
        frame.path.removeprefix("Sugar/")
        for frame in frames
        if frame.path.startswith("Sugar/")
    }
    return sorted(
        {item.scenario for item in regressions if modules.intersection(item.owners)}
    )


def failure_against(check: Check, control: Check) -> tuple[str, str]:
    """Use the host's account of a failed action in both early and final notifications."""
    source, observed = check.primary_failure
    if routes := route_repair_excerpt(control.host_states, check.host_states, {}, {}):
        return source, routes[0]
    if refusal := measured_call_refusal(check):
        return source, f"{observed} · {refusal}"
    if check.measured_outcomes and control.measured_outcomes:
        change = first_measurement_change(
            control.measured_outcomes, check.measured_outcomes
        )
        if change and change not in observed:
            observed += f" · {change}"
    return source, observed


def record_startup_failures(
    result: Qualification,
    lane: dict[str, str],
    outcomes: dict[tuple[str, str], Check],
    baseline: dict[tuple[str, str], Check],
) -> None:
    """Separate a repeated extension failure from the feature assertions it prevented."""
    if lane["name"] == "control":
        return
    failures: dict[str, list[Check]] = {}
    for key, check in outcomes.items():
        if startup_observation(check).get("outcome") != "failed":
            continue
        control = baseline.get(key)
        if (
            control
            and control.installed_assertion == "Passed on real Comfy"
            and (control.source, control.line) == (check.source, check.line)
            and not behavior_exceptions(control, "unavailableBehaviors")
            and not behavior_exceptions(control, "unreachedBehaviors")
        ):
            failures.setdefault(check.browser, []).append(check)
    for browser, cases in failures.items():
        if len(cases) < 2:
            continue
        result.regressions.append(
            Regression(
                f"{lane['name']} · {lane['core']} · frontend {lane['frontend']}",
                browser,
                "SugarCubes extension startup",
                f"SugarCubes.UI reported failed on {len(cases)} separate page loads before the feature assertions ran.",
                "data-sugarcubes-setup",
                "The same control pages completed extension setup.",
                [
                    "frontend/comfyui/ui.ts",
                    "frontend/comfyui/ui/core/updates/PageLoadReport.ts",
                ],
                "Inspect the first failed import or setup exception in the browser trace. Replay the affected page loads.",
                scenario_replay(cases[0], cases[1]),
            )
        )


def observation_gap(check: Check, rule: dict[str, Any] | None) -> str | None:
    """Admit a passing observation independently of what its counterpart captured."""
    if check.error:
        return None
    if reason := evidence_gap(check, rule):
        return (
            f"Missing required evidence for {check.name} ({check.browser}) · {reason}"
        )
    if behavior_exceptions(check, "unavailableBehaviors"):
        # The optional path owes its own observations instead of the normal ones.
        return None
    if reason := condition_gap(check, rule):
        return (
            f"Missing condition evidence for {check.name} ({check.browser}) · {reason}"
        )
    claim = address_claim(check, rule)
    if isinstance(claim, str) or (claim is not None and claim.source != LIVE):
        reason = (
            claim if isinstance(claim, str) else "the IDs were not read from the host"
        )
        return f"Missing address evidence for {check.name} ({check.browser}) · {reason}"
    if rule and (proof := rule.get("evidence")):
        if reason := measurement_gap(check.name, check, proof):
            return (
                f"Missing outcome capture for {check.name} ({check.browser}) · {reason}"
            )
    return None


def applicable_control(check: Check, rule: dict[str, Any] | None) -> bool:
    """Require a reached, applicable and independently verified control for attribution."""
    return (
        check.installed_assertion == "Passed on real Comfy"
        and not behavior_exceptions(check, "unavailableBehaviors")
        and not behavior_exceptions(check, "unreachedBehaviors")
        and not observation_gap(check, rule)
    )


def record_claims(
    result: Qualification, name: str, check: Check, rule: dict[str, Any] | None
) -> AddressClaim | None:
    """Record admitted conditions and the actual node IDs the installed host returned."""
    lane = {
        "host": name,
        "browser": check.browser,
        "contract": rule["id"] if rule else "",
    }
    result.claims.extend(
        {**lane, "claim": condition, "mode": EXERCISED}
        for condition in exercised_conditions(rule)
    )
    result.claims.extend(
        {**lane, "claim": condition, "mode": UNPROVEN, "note": owed}
        for condition, owed in unproven_conditions(rule).items()
    )
    claim = address_claim(check, rule)
    if not isinstance(claim, AddressClaim):
        return None
    result.claims.append(
        {
            "host": name,
            "browser": check.browser,
            "contract": rule["id"] if rule else "",
            "claim": "shared local ID",
            "mode": claim.mode,
            "source": claim.source,
            "requested": list(claim.requested),
            "actual": list(claim.actual),
        }
    )
    return claim


def record_behavior(
    result: Qualification,
    lane: dict[str, str],
    check: Check,
    control: Check | None,
    contracts: list[dict[str, Any]],
    ledger: ReviewLedger,
) -> None:
    """Require an equivalent passing control before attributing a behavioral regression."""
    name = lane["name"]
    rule = contract_for_case(contracts, check.name)
    if reason := observation_gap(check, rule):
        result.gap(name, reason)
        return
    addresses = None if check.error else record_claims(result, name, check, rule)
    if skipped := behavior_exceptions(check, "unreachedBehaviors"):
        result.gap(
            name, f"{check.browser} · {check.name} did not reach {sorted(skipped)}"
        )
    if not check.error and (
        absent := behavior_exceptions(check, "unavailableBehaviors")
    ):
        claims = claimed_behaviors(rule["id"]) if rule else frozenset()
        if not absent <= claims:
            result.gap(
                name, f"Unknown unavailable behavior in {check.name} · {sorted(absent)}"
            )
        elif reason := absence_gap(check, rule, absent):
            result.gap(
                name,
                f"Missing absence evidence for {check.name} ({check.browser}) · {reason}",
            )
            return
        elif claims == absent:
            result.unavailable.append(
                f"{name} ({check.browser}) · {check.name} · {sorted(absent)}"
            )
            if control and applicable_control(control, rule):
                # The product takes another path here than on the control: kept for review.
                change = f"{', '.join(sorted(absent))} absent here and present on the control"
                ledger.observe(
                    reviewable.MEASURED_DRIFT,
                    [check.name, check.browser, change],
                    f"{check.name} ({check.browser}) · {change}",
                )
            return
    if name == "control":
        if check.error:
            source, failure = check.primary_failure
            result.gap(
                name,
                f"{check.browser} control failed · {check.name} ({source}) · {failure[:320]}",
            )
        return
    if not control:
        result.gap(name, f"Missing control for {check.name} ({check.browser})")
        return
    if not applicable_control(control, rule):
        if reason := observation_gap(control, rule):
            result.gap(name, reason)
        elif control.error:
            result.gap(name, f"Failed control for {check.name} ({check.browser})")
        elif check.error:
            result.gap(
                name, f"No applicable control for {check.name} ({check.browser})"
            )
        return
    if (control.source, control.line) != (check.source, check.line):
        result.gap(name, f"Assertion sources differ for {check.name} ({check.browser})")
        return
    source = f"{check.source}:{check.line}"
    observed = ""
    if check.error:
        if startup_observation(check).get("outcome") == "failed":
            result.gap(
                name,
                f"{check.name} ({check.browser}) · extension startup failed before the feature ran. "
                f"Inspect the browser trace and replay with {scenario_replay(check)}",
            )
            return
        if check.installed_assertion == "Unverified":
            result.gap(
                name,
                f"{check.name} ({check.browser}) · {check.primary_failure[1]}",
            )
            return
        source, observed = failure_against(check, control)
    elif bool(check.measured_outcomes) != bool(control.measured_outcomes) or (
        control.host_states and not check.host_states
    ):
        result.gap(name, f"Missing outcome capture for {check.name} ({check.browser})")
    elif outcome_comparison(name, check, control) == MEASURED_DRIFT:
        new = ledger.observe(
            reviewable.MEASURED_DRIFT,
            [check.name, check.browser, reviewable.digest(check.comparable_states)],
            f"{check.name} ({check.browser})",
            [check.name, check.browser],
        )
        if new and check.measured_outcomes and control.measured_outcomes:
            observed = first_measurement_change(
                control.measured_outcomes, check.measured_outcomes
            )
    elif isinstance(addresses, AddressClaim):
        before = address_claim(control, rule)
        if isinstance(before, AddressClaim) and before.mode != addresses.mode:
            change = f"node IDs {before.mode} on the control and {addresses.mode} here"
            # No steady key: a review of this scenario's varying values says nothing about
            # which IDs the host kept, so each mode change is reviewed by its own identity.
            if ledger.observe(
                reviewable.MEASURED_DRIFT,
                [check.name, check.browser, change],
                f"{check.name} ({check.browser}) · {change}",
            ):
                observed = f"{change} · {addresses.described()}"
    if observed:
        result.regressions.append(regression(lane, check, contracts, source, observed))


def owned_paint_changes(
    changes: list[dict[str, Any]], passed: set[tuple[str, str]]
) -> Iterator[dict[str, Any]]:
    """Report each distinct SugarCubes paint change once, from a paired passing scene."""
    seen = set()
    for row in changes:
        if (row["scenario"], row["browser"]) not in passed:
            continue
        if not row["selector"].startswith(("--sc-", "--sp-")):
            continue
        key = (
            row["browser"],
            row["selector"],
            row.get("state"),
            str(row["expected"]),
            str(row["actual"]),
        )
        if key not in seen:
            seen.add(key)
            yield row


def regression(
    lane: dict[str, str],
    check: Check,
    contracts: list[dict[str, Any]],
    source: str,
    observed: str,
) -> Regression:
    """Bind a confirmed divergence to its installed scenario and historical repair contract."""
    contract = contract_for_case(contracts, check.name) or {}
    return Regression(
        f"{lane['name']} · {lane['core']} · frontend {lane['frontend']}",
        check.browser,
        check.name,
        observed,
        source,
        contract.get("assumption", "The matching control assertion passed."),
        contract.get("owners", []),
        contract.get(
            "repair",
            "Compare this scenario with the control and inspect the browser trace.",
        ),
        scenario_replay(check),
    )


def summarize(
    matrix: dict[str, Any],
    evidence: Path,
    run_url: str,
    *,
    require_full_suite: bool = False,
    require_ci_stages: bool = False,
    browser_project: str | None = None,
    reviewed: dict[str, str] | None = None,
    qualification: Qualification | None = None,
) -> tuple[str, bool, bool]:
    """Compare installed contracts while retaining native differences for diagnosis."""
    result = qualification or Qualification()
    previous_failures = len(result.regressions)
    previous_gaps = len(result.gaps)
    repository = Path(__file__).resolve().parents[2]
    contracts = load_contracts()
    reviewed = load_record() if reviewed is None else reviewed
    scheduled_contracts = required_contracts(matrix, contracts)
    lines = [
        MARKER,
        "## SugarCubes upstream compatibility",
        "",
        f"[Run and failure artifacts]({run_url})",
        "Open each host’s behavior-coverage.md in the report artifact for intended outcomes, observed assertions, control comparisons and unverified cases.",
        "",
    ]
    if "selected_contracts" in matrix:
        lines.extend(
            [
                f"This selection covers {len(scheduled_contracts)} of {len(contracts)} installed-host contracts, including their declared variants.",
                "Included contracts are "
                + ", ".join(sorted(matrix["selected_contracts"]))
                + ".",
                "",
            ]
        )
    baseline: dict[tuple[str, str], Check] = {}
    control_observations: dict[tuple[str, str], Check] = {}
    matched_hosts: list[tuple[dict[str, str], dict[tuple[str, str], Check]]] = []
    planned_control: set[tuple[str, str]] = set()
    overview = ["| Host | Passed | Failed |", "| --- | ---: | ---: |"]
    findings = ScenarioFindings()
    source_findings: set[str] = set()
    browser_divergences: dict[BrowserError, set[str]] = {}
    failed_contracts: set[str] = set()
    backend_errors: dict[tuple[str, tuple[BackendFrame, ...]], list[str]] = {}
    failed = False
    complete = True
    original_control_sources: dict[str, Any] = {}
    control_exceptions: set[tuple[str, tuple[BackendFrame, ...]]] | None = None
    control_coverage: dict[str, Any] = {}
    control_digest: dict[str, str] = {}
    control_execution: Samples = {}
    control_appearance: AppearanceStates = {}
    control_presentation: dict[tuple[str, str], dict[str, list[str]]] = {}
    inventory = json.loads(
        (SUPPORT / "host-dependencies.json").read_text(encoding="utf-8")
    )
    rules = tomllib.loads(
        (SUPPORT / "host-ownership.toml").read_text(encoding="utf-8")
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
    routing_findings: dict[str, set[str]] = {}
    fixture_evidence: dict[tuple[str, str, str], set[str]] = {}
    sites: dict[tuple[str, str], list[int]] = {}
    delegated_probes: dict[str, set[str]] = {}
    shared_control = evidence / ("chromium-control" if browser_project else "control")
    runtime_control = evidence / (
        f"{browser_project}-control" if browser_project else "control"
    )
    interfaces: list[dict[str, Any]] = []
    interface_file = shared_control / "host-interfaces.json"
    if interface_file.exists() or require_ci_stages:
        try:
            records = json.loads(interface_file.read_bytes())
            if (
                not isinstance(records, list)
                or not records
                or not all(
                    isinstance(row, dict)
                    and all(
                        isinstance(row.get(key), str)
                        for key in ("name", "owner", "behavior")
                    )
                    and isinstance(row.get("fixtures"), list)
                    and all(isinstance(fixture, str) for fixture in row["fixtures"])
                    for row in records
                )
            ):
                raise ValueError("Missing reviewed Comfy interface records")
            interfaces = records
        except (OSError, ValueError) as error:
            result.gap(shared_control.name, f"Missing interface inventory · {error}")
            restrict_proofs(shared_control, inventory=True)
            lines.extend([f"**Interface repair evidence unavailable.** {error}", ""])
            failed, complete = True, False
    bundled_theme_properties: dict[str, list[dict[str, Any]]] = {}
    if browser_project != "firefox":
        (shared_control / "behavior-review.md").unlink(missing_ok=True)
    remaining_review = None
    scope_review = shared_control / "ownership-review.json"
    if scope_review.is_file() or require_ci_stages:
        try:
            scope = json.loads(scope_review.read_bytes())
            bundled_theme_properties = scope.get("bundled_theme_properties", {})
            remaining_review = scope.get("review")
            if not isinstance(bundled_theme_properties, dict):
                raise ValueError("Bundled theme properties must be keyed by CSS name")
        except (OSError, ValueError, AttributeError) as error:
            bundled_theme_properties = {}
            result.gap(shared_control.name, f"Missing theme inventory · {error}")
            restrict_proofs(shared_control, inventory=True)
            lines.extend(
                [f"**Bundled theme source inventory unavailable.** {error}", ""]
            )
            complete, failed = False, True
    ledger = shared_control / "touch-points.json"
    if ledger.is_file() or require_ci_stages:
        try:
            contacts = json.loads(ledger.read_text(encoding="utf-8"))
            if remaining_review is not None and browser_project != "firefox":
                write_behavior_review(shared_control, remaining_review, contacts, scope)
            for site in contacts:
                if site["kind"] == "DOM probe" and (
                    owner := site.get("declaration_owner")
                ):
                    delegated_probes.setdefault(owner, set()).add(site["assumption"])
                sites.setdefault(
                    (site["path"], site["kind"] + " " + site["assumption"]), []
                ).append(site["line"])
        except (OSError, ValueError, TypeError, KeyError) as error:
            result.gap(shared_control.name, f"Missing source inventory · {error}")
            restrict_proofs(shared_control, inventory=True)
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
        lane_rules: list[dict[str, Any]] | None = scheduled_contracts
        if browser_project and "partitions" in matrix:
            # Each host runs its own share of a selection, and some hosts skip a browser.
            lane_rules = lane_contracts(matrix, name, browser_project)
            if lane_rules is None:
                continue
        location = evidence / (f"{browser_project}-{name}" if browser_project else name)
        review_ledger = ReviewLedger(reviewed)
        result.hosts[location.name] = {**lane, "status": "incomplete"}
        lane_gaps = len(result.gaps)
        lane_regressions = len(result.regressions)
        invalid_cases: set[str] = set()
        (location / reviewable.FINDINGS_FILE).unlink(missing_ok=True)
        coverage_browsers = (browser_project,) if browser_project else BROWSERS
        observed_behaviors: dict[tuple[str, str], Check] = {}
        collected = False
        (location / "partial-outcomes.json").unlink(missing_ok=True)
        execution_artifact = location / "scenario-execution-changes.json"
        execution_artifact.unlink(missing_ok=True)
        execution_changes = []
        upstream_artifact = location / "upstream-review.json"
        review: dict[str, dict[str, Any]] = {}
        upstream_artifact.unlink(missing_ok=True)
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
                    result.gap(
                        location.name,
                        f"Installation, inventory or failure drill incomplete · {stages}",
                    )
                    complete, failed = False, True
            actual = host_versions(location, lane)
            stamp = location / "pack-source.json"
            if stamp.exists() or require_full_suite:
                fingerprint = json.loads(stamp.read_text(encoding="utf-8"))
                if require_ci_stages and (
                    not valid_sources(fingerprint)
                    or actual.get("sugar_status")
                    or actual.get("core_status")
                ):
                    raise ValueError(
                        "Clean host, product and suite content identities required"
                    )
                if name == "control":
                    control_digest = fingerprint
                elif control_digest and fingerprint != control_digest:
                    raise ValueError(
                        "Installed pack or test sources differ from the control. Replay the same SugarCubes checkout."
                    )
            outcomes = checks(
                location / "checks.json",
                require_browser_errors=require_ci_stages,
                host=lane if require_ci_stages else None,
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
                    SUPPORT / "reference-images",
                    check.name,
                    check.browser,
                    check.attachments,
                    provider_sites,
                    visual_sites,
                    bundled_theme_properties,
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
                result.gap(
                    location.name, "Runner exited without a terminal assertion failure"
                )
                complete, failed = False, True
            if stamp.exists() and control_digest:
                measured_execution = execution_samples(
                    location, set(coverage or inventory)
                )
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

            if (
                require_full_suite
                and not scene
                and (
                    "selected_contracts" not in matrix
                    or any(
                        c.measured_browser_errors and not c.error
                        for c in outcomes.values()
                    )
                )
            ):
                raise ValueError("Native selector and CSS measurements unavailable")
            if require_full_suite:
                verify_contract_cases(
                    lane_rules,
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
                original_control_sources = sources
                control_presentation = scene
                control_appearance = appearance
                if any(check.error for check in outcomes.values()):
                    complete = False
            elif planned_control and (
                not outcomes.keys() <= planned_control
                or (
                    "selected_contracts" not in matrix
                    and outcomes.keys() != planned_control
                )
            ):
                raise ValueError("Control and candidate collected different checks")
            control_sources, sources = comparable_sources(
                original_control_sources, sources
            )
            if sources.get("frontendMode") == "bundled":
                lines.extend(
                    [
                        "**Installed bundle comparison.** Source maps are unavailable on at least one host. "
                        "Frontend locations refer to shipped JavaScript and CSS on both sides. "
                        "Original source paths and source-only fields cannot be compared.",
                        "",
                    ]
                )
        except (OSError, KeyError, ValueError) as error:
            lines.extend([f"**Run incomplete.** {error}", ""])
            result.gap(location.name, str(error))
            if not isinstance(error, InterruptedChecks):
                restrict_proofs(location)
            if isinstance(error, InterruptedChecks):
                invalid_cases.update(item["scenario"] for item in error.unfinished)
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
                observed_behaviors = error.outcomes
                for key, check in error.outcomes.items():
                    control = baseline.get(key)
                    classification = outcome_comparison(name, check, control)
                    findings.record(name, check, control, classification)
                    if (
                        check.error or classification == MEASURED_DRIFT
                    ) and not setup_incomplete(check):
                        if contract := contract_for_case(contracts, check.name):
                            failed_contracts.add(contract["id"])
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
        else:
            observed_behaviors = outcomes
            collected = True
            if control_digest and stamp.is_file() and fingerprint == control_digest:
                matched_hosts.append((lane, outcomes))
        finally:
            if name == "control":
                # Keep the planned roster separate. A missing witness disqualifies that
                # case for every comparison, including browser and server diagnostics.
                control_observations = baseline
                baseline = {
                    key: check
                    for key, check in control_observations.items()
                    if check.error
                    or applicable_control(
                        check, contract_for_case(contracts, check.name)
                    )
                }
            record_startup_failures(result, lane, observed_behaviors, baseline)
            for key, observed_check in observed_behaviors.items():
                gap_count = len(result.gaps)
                record_behavior(
                    result,
                    lane,
                    observed_check,
                    control_observations.get(key),
                    contracts,
                    review_ledger,
                )
                if len(result.gaps) > gap_count:
                    invalid_cases.add(observed_check.name)
            if not collected:
                restrict_proofs(location, invalid_cases)
                review_ledger.write(location)
            write_behavior_coverage(
                location,
                lane,
                contracts,
                coverage_browsers,
                observed_behaviors,
                {
                    key: outcome_comparison(name, check, baseline.get(key))
                    for key, check in observed_behaviors.items()
                },
                interfaces,
            )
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
                inputs = (
                    row.get("propertyInputs", {}).get(row["role"], {}).get("inputs", [])
                )
                if inputs:
                    lines.append(
                        "  - Matching CSS references "
                        + ", ".join(f"`{name}`" for name in inputs)
                        + ". The evidence includes their computed values, declarations and source locations."
                    )
                    for name in inputs:
                        uses = row["propertyInputs"][name].get("bundledSourceUses", [])
                        if uses:
                            site = uses[0]
                            lines.append(
                                f"  - Bundled {site['use']} of `{name}` in `{site['module']}` "
                                f"({site['version']}), deployed at `{site['asset']}:{site['line']}:{site['column']}`."
                            )
                            break
                for css in row.get("matchingDeclarations", []):
                    if 0 in css["matches"] and css["value"] == row["actual"]:
                        declaration = css["value"] + (
                            " !important" if css["priority"] == "important" else ""
                        )
                        lines.append(
                            f"  - Matching declaration on the measured node in `{css['sheet']}` (rule `{css['rule']}`), `{css['selector']}` sets `{row['role']}: {declaration}`."
                        )
                        break
            unreviewed = [
                row
                for row in theme_changes
                if review_ledger.observe(
                    reviewable.THEME_ROLE,
                    [
                        row[k]
                        for k in ("browser", "phase", "role", "expected", "actual")
                    ],
                    f"{row['role']} ({row['phase']}): {row['expected']} -> {row['actual']}",
                )
            ]
            lines.extend(unreviewed_note(len(unreviewed), len(theme_changes)))
            for change in unreviewed:
                key = change["scenario"], change["browser"]
                if name != "control" and key in baseline and not baseline[key].error:
                    result.regressions.append(
                        regression(
                            lane,
                            outcomes[key],
                            contracts,
                            change["reference"],
                            f"{change['role']} expected {change['expected']}, observed {change['actual']}",
                        )
                    )
                else:
                    result.gap(
                        location.name,
                        f"Unverified theme reference for {change['scenario']}",
                    )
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
                result.gap(
                    location.name, f"Browser error capture incomplete · {check.name}"
                )
                invalid_cases.add(check.name)
                complete, failed = False, True
            for problem in check.browser_errors:
                if name == "control":
                    comparison = "control observation"
                elif control and problem in control.browser_errors:
                    comparison = "also observed on control"
                elif (
                    not control
                    or control.error
                    or (control.source, control.line) != (check.source, check.line)
                    or not control.measured_browser_errors
                    or setup_incomplete(check)
                ):
                    comparison = "comparison unavailable"
                else:
                    comparison = "new on candidate"
                source = problem.authored_source(repository)
                contract = contract_for_case(contracts, check.name)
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
                    result.regressions.append(
                        regression(
                            lane,
                            check,
                            contracts,
                            source or problem.location or check.source,
                            f"{problem.kind} · {problem.message}",
                        )
                    )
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
        rejected_calls = {
            refusal
            for key, check in outcomes.items()
            if name != "control"
            and key in baseline
            and not baseline[key].error
            and check.error
            and (refusal := measured_call_refusal(check))
        }
        for (exception, frames), log_lines in host_exceptions.items():
            log_line = log_lines[0]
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
            if name == "control" or review_ledger.observe(
                reviewable.BACKEND_EXCEPTION,
                [exception, [frame.operation for frame in frames]],
                exception,
            ):
                failed = True
                new = (
                    name != "control"
                    and control_exceptions is not None
                    and (exception, frames) not in control_exceptions
                )
                if new and frames[-1].path.startswith("Sugar/"):
                    result.regressions.append(
                        Regression(
                            name,
                            browser_project or "server",
                            "Server exception involving SugarCubes",
                            exception,
                            str(frames[-1]),
                            "The control completed without this exception.",
                            [],
                            f"Inspect {location.name}/comfy.log at line {log_line} and compare the traceback with the control.",
                            "",
                        )
                    )
                elif any(exception.endswith(reason) for reason in rejected_calls):
                    lines.extend(
                        ["The installed call check reproduced this server error.", ""]
                    )
                    continue
                elif new and (
                    diverged := owned_divergences(
                        frames, result.regressions[lane_regressions:]
                    )
                ):
                    lines.extend(
                        [
                            "A scenario owned by a SugarCubes module in this traceback diverged from the control here: "
                            + ", ".join(f"**{scenario}**" for scenario in diverged)
                            + ".",
                            "",
                        ]
                    )
                else:
                    result.gap(
                        location.name,
                        f"Server exception without a verified SugarCubes failure · {exception}",
                    )
                restrict_proofs(location, log_lines=log_lines)
            else:
                lines.extend(
                    ["This exception is ComfyUI's own, in the reviewed record.", ""]
                )
        if sources.get("error"):
            result.gap(
                location.name, f"Upstream inspection failed · {sources['error']}"
            )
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
                invalid_cases.update(title for title, _ in missing_scenes)
                result.gap(
                    location.name,
                    f"Missing presentation capture for {len(missing_scenes)} scenarios",
                )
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
                    invalid_cases.add(scenario)
                    result.gap(
                        location.name,
                        f"Missing mounted appearance · {scenario} · {state}",
                    )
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
                highlights = sorted(
                    differences,
                    key=lambda change: (
                        not bool(change.get("repair")),
                        bool(change["actual"]) or not change["expected"],
                        "state" not in change,
                        not bool(change.get("sugarLocations")),
                    ),
                )
                for item in highlights[:4]:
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
                unreviewed = [
                    change
                    for change in differences
                    if review_ledger.observe(
                        reviewable.PRESENTATION,
                        [
                            change["browser"],
                            change["selector"],
                            change.get("state"),
                            change["expected"],
                            change["actual"],
                        ],
                        f"{change['selector']}: {change['expected']} -> {change['actual']}",
                        [change["browser"], change["selector"], change.get("state")],
                    )
                ]
                lines.extend(unreviewed_note(len(unreviewed), len(differences)))
                for change in owned_paint_changes(unreviewed, passed):
                    check = outcomes[change["scenario"], change["browser"]]
                    result.regressions.append(
                        regression(
                            lane,
                            check,
                            contracts,
                            f"{location.name}/presentation-changes.json",
                            f"{change['selector']} expected {change['expected']}, observed {change['actual']}",
                        )
                    )
        if coverage is not None:
            reachable = {path for path, row in coverage.items() if row["reached"]}
            direct = {path for path, row in coverage.items() if row["assertions"]}
            lines.extend(
                [
                    f"Runtime measurements reached {len(reachable)} of {len(coverage)} sources in the coverage inventory. {len(direct)} have an explicitly assigned outcome assertion. `{location.name}/coverage-index.json` lists the measured scenarios for each source.",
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
                        if [
                            path
                            for path in sorted(unverified_losses)
                            if review_ledger.observe(
                                reviewable.COVERAGE_LOSS, path, path
                            )
                        ]:
                            result.gap(
                                location.name,
                                "Unasserted integrations lost execution coverage. Inspect coverage-changes.json.",
                            )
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
            previous_symbols = control_sources["frontend"].keys()
            current_symbols = sources["frontend"].keys()
            missing = sorted(previous_symbols - current_symbols)
            added = sorted(current_symbols - previous_symbols)
            old_core, new_core = control_sources["core"], sources["core"]
            changed = {
                key: (old_core.get(key), new_core.get(key))
                for key in sorted(old_core.keys() | new_core.keys())
                if old_core.get(key) != new_core.get(key)
            }
            review = definition_changes(control_sources, sources)
            unverified = {
                owner
                for facts in review.values()
                for owner in facts["sugarSources"]
                if not control_coverage.get(owner, {}).get("assertions")
            }
            if review:
                changes = {
                    path: [
                        (facts["control"] or {}).get("sha256"),
                        (facts["candidate"] or {}).get("sha256"),
                    ]
                    for path, facts in review.items()
                }
                lines.append(observation_marker(changes))
                upstream_artifact.write_text(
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
                    for symbol, facts in review.items():
                        owners = sorted(unverified.intersection(facts["sugarSources"]))
                        if owners:
                            before = change_location(symbol, facts["control"])
                            after = change_location(symbol, facts["candidate"])
                            source_findings.add(
                                f"- **{symbol}** — {name}. Upstream `{before}` → `{after}`. Review `Sugar/{owners[0]}` in `{location.name}/upstream-review.json`."
                            )
                            break
                    unreviewed_sources = [
                        symbol
                        for symbol, facts in review.items()
                        if unverified.intersection(facts["sugarSources"])
                        and review_ledger.observe(
                            reviewable.UPSTREAM_SOURCE,
                            [symbol, (facts["candidate"] or {}).get("sha256")],
                            symbol,
                        )
                    ]
                    lines.extend(
                        unreviewed_note(
                            len(unreviewed_sources),
                            sum(
                                1
                                for facts in review.values()
                                if unverified.intersection(facts["sugarSources"])
                            ),
                        )
                    )
            if missing or added or changed:
                lines.extend(
                    [
                        "**Upstream implementation changes requiring review**",
                        "",
                        "Compare these upstream definitions with the SugarCubes call sites in the host dependency inventory.",
                        "",
                    ]
                )
                for symbol in [*missing, *added]:
                    available = symbol in current_symbols
                    host = sources if available else control_sources
                    owners = host.get("consumers", {}).get(symbol, [])
                    if rule := component_rules.get(symbol):
                        changed_interfaces.setdefault(rule["name"], set()).add(symbol)
                    description = "now contains" if available else "no longer contains"
                    side = "Candidate" if available else "Control"
                    lines.append(
                        f"- Frontend source {description} `{symbol}`. {side} locations "
                        + frontend_location(host, symbol)
                        + ". SugarCubes consumers "
                        + ", ".join(f"`{path}`" for path in owners[:3])
                        + "."
                    )
                for key, (before, after) in changed.items():
                    facts = review.get(key, {})
                    declaration = facts.get("candidate") or facts.get("control")
                    row = f"- Core `{key}`: `{before if before is not None else 'absent'}` → `{after if after is not None else 'absent'}`."
                    if declaration:
                        callers = ", ".join(
                            f"`Sugar/{owner}`" for owner in facts["sugarSources"][:3]
                        )
                        row += f" Inspect `{change_location(key, declaration)}`." + (
                            f" Consumers {callers}." if callers else ""
                        )
                    lines.append(row)
                for symbols, host, observation in (
                    (added, sources, "Previously absent, now present at"),
                    (
                        missing,
                        control_sources,
                        "Previously present here and now absent",
                    ),
                ):
                    if symbols:
                        symbol = symbols[0]
                        source_findings.add(
                            capability_finding(
                                symbol,
                                name,
                                f"{observation} {frontend_location(host, symbol)}",
                                host.get("consumers", {}).get(symbol, []),
                            )
                        )
                if changed:
                    symbol = next(
                        (key for key in changed if key in review), next(iter(changed))
                    )
                    before, after = changed[symbol]
                    facts = review.get(symbol, {})
                    location_on_host = change_location(
                        symbol, facts.get("candidate") or facts.get("control") or {}
                    )
                    source_findings.add(
                        capability_finding(
                            symbol,
                            name,
                            f"Core signature `{before if before is not None else 'absent'}` → `{after if after is not None else 'absent'}` at `{location_on_host}`",
                            facts.get("sugarSources", []),
                        )
                    )
                lines.append("")
                signatures = [
                    *(["missing", symbol] for symbol in missing),
                    *(["added", symbol] for symbol in added),
                    *(["changed", key, *change] for key, change in changed.items()),
                ]
                unreviewed = [
                    signature
                    for signature in signatures
                    if review_ledger.observe(
                        reviewable.CORE_SIGNATURE,
                        signature,
                        " ".join(str(part) for part in signature),
                    )
                ]
                lines.extend(unreviewed_note(len(unreviewed), len(signatures)))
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
                SUPPORT / "reference-images",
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
                result.gap(
                    location.name, f"Missing native member evidence · {check.name}"
                )
                invalid_cases.add(check.name)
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
        renderer_file = location / "renderer-module-review.json"
        renderer_sources = {}
        if renderer_file.is_file():
            try:
                for attachment, renderer_review in json.loads(
                    renderer_file.read_bytes()
                ).items():
                    renderer_sources[attachment] = renderer_repair_evidence(
                        renderer_review
                    )
            except (
                OSError,
                ValueError,
                AttributeError,
                KeyError,
                TypeError,
                IndexError,
            ) as error:
                lines.append(
                    f"**Renderer diagnostic incomplete.** {renderer_file.name}: {error}"
                )
                result.gap(location.name, f"Missing renderer evidence · {error}")
                restrict_proofs(location)
                complete, failed = False, True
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
            contract = contract_for_case(contracts, check.name)
            if (
                contract
                and not setup_incomplete(check)
                and (check.name, check.browser) not in fully_attributed
            ):
                failed_contracts.add(contract["id"])
            frontend_locations = (
                related_frontend_locations(
                    review, control_sources, sources, contract["owners"]
                )
                if review and contract and not setup_incomplete(check)
                else []
            )
            measured_failure = findings.record(name, check, control, classification)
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
                if contract and not setup_incomplete(check)
                else startup_repair(check)
            )
            for attachment in check.attachments:
                if renderer := renderer_sources.get(attachment):
                    repair.extend(renderer)
            if frontend_locations:
                repair.extend(
                    [
                        "Changed upstream locations referenced by the listed SugarCubes owners:",
                        "",
                    ]
                )
                repair.extend(f"- `{item}`" for item in frontend_locations[:3])
                repair.append("")
            related = (
                related_core_changes(review, contract["owners"])
                if contract and not setup_incomplete(check)
                else {}
            )
            if related:
                repair.append(
                    "Changed ComfyUI definitions used by this scenario's SugarCubes owners:"
                )
                repair.append("")
                for index, (symbol, owners) in enumerate(list(related.items())[:3]):
                    change = review[symbol]
                    before = change_location(symbol, change["control"])
                    after = change_location(symbol, change["candidate"])
                    position = (
                        f"`{after}`" if before == after else f"`{before}` → `{after}`"
                    )
                    repair.append(f"- `{symbol}` · {position} · `Sugar/{owners[0]}`")
                    if index == 0 and (
                        classification in {"New divergence", MEASURED_DRIFT}
                        or measured_failure
                    ):
                        source_findings.add(
                            f"- **{symbol}** — {name}. Changed ComfyUI source {position} "
                            f"is used by `Sugar/{owners[0]}`, an owner of **{check.name}**."
                        )
                repair.extend(
                    [
                        f"All {len(related)} matches have source evidence in `{location.name}/upstream-review.json`.",
                        "",
                    ]
                )
            prior_states = control.host_states if control and name != "control" else ()
            if contract and contract["id"] == "public-route-resolution":
                for finding in route_repair_excerpt(
                    prior_states, check.host_states, inventory, sites
                ):
                    mount = "server.PromptServer.add_routes"
                    native_definition = sources.get("coreDefinitions", {}).get(mount)
                    if native_definition:
                        location_on_host = change_location(mount, native_definition)
                        finding += (
                            f" Comfy route mounting: `{location_on_host}` (`{mount}`)."
                        )
                    routing_findings.setdefault(finding, set()).add(
                        f"{name} ({check.browser})"
                    )
            if check.host_states or prior_states:
                state_report.append(
                    {
                        "scenario": check.name,
                        "browser": check.browser,
                        "classification": classification,
                        "control": prior_states,
                        "observed": check.host_states,
                        **(
                            {"changedCoreDefinitionsByOwner": related}
                            if related
                            else {}
                        ),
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
                        if (classification == MEASURED_DRIFT or measured_failure)
                        and control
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
                    f"Single-check replay from Sugar with PowerShell: `{scenario_replay(check)}`",
                    "",
                    *(
                        [
                            observation_marker(
                                [control.comparable_states, check.comparable_states]
                            )
                        ]
                        if (classification == MEASURED_DRIFT or measured_failure)
                        and control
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
        restricted = result.regressions[lane_regressions:]
        invalid_cases.update(item.scenario for item in restricted)
        restrict_proofs(location, invalid_cases)
        result.hosts[location.name].update(
            status=(
                "incompatible"
                if restricted
                else "incomplete" if len(result.gaps) > lane_gaps else "passed"
            ),
            passed=len(outcomes) - len(failures),
            failed=len(failures),
            diagnostics=len(review_ledger.unreviewed()),
        )
        if failures:
            failed = True
        if incidents:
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
        review_ledger.write(location)
    highlights = []
    if findings.regressions:
        highlights.extend(["### Checks that diverged from the control", ""])
        for (title, example, source), regression_hosts in findings.regressions.items():
            quoted = example.replace("`", "'")
            highlights.extend(
                [
                    f"- **{title}** — {', '.join(sorted(regression_hosts))}. `{quoted}` (`{source}`)",
                    "",
                ]
            )
    if routing_findings:
        highlights.extend(["### HTTP route resolution failures", ""])
        for finding, hosts in routing_findings.items():
            highlights.extend([f"- **{', '.join(sorted(hosts))}** — {finding}", ""])
    if findings.changed_failures:
        highlights.extend(
            ["### Changed assertions in checks that already failed on the control", ""]
        )
        for (
            title,
            side,
            difference,
            source,
        ), hosts in findings.changed_failures.items():
            quoted = difference.replace("`", "'")
            highlights.extend(
                [
                    f"- **{title}** — {', '.join(sorted(hosts))}. {side} only: `{quoted}` (`{source}`)",
                    "",
                ]
            )
    if findings.failure_measurements:
        highlights.extend(
            ["### Measured changes in checks that failed on both hosts", ""]
        )
        for (title, difference, source), hosts in findings.failure_measurements.items():
            quoted = difference.replace("`", "'")
            highlights.extend(
                [
                    f"- **{title}** — {', '.join(sorted(hosts))}. `{quoted}` (`{source}`)",
                    "",
                ]
            )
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
    if source_findings:
        highlights.extend(
            [
                "### Upstream changes requiring source review",
                "",
                *sorted(source_findings),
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
        highlights.extend(backend_error_highlights(backend_errors, rules, sites))
    if interfaces:
        try:
            highlights.extend(
                historical_repair_fixtures(
                    interfaces, failed_contracts, contracts, changed_interfaces
                )
            )
        except (OSError, TypeError, ValueError, KeyError) as error:
            highlights.extend(
                [f"**Interface repair evidence unavailable.** {error}", ""]
            )
            failed, complete = True, False
    lines[5:5] = [*overview, "", *highlights, *matched_host_changes(matched_hosts)]
    complete = complete and len(result.gaps) == previous_gaps
    return (
        "\n".join(lines),
        failed or not complete or len(result.regressions) > previous_failures,
        complete,
    )


def summarize_browser_runs(
    matrix: dict[str, Any],
    evidence: Path,
    url: str,
    *,
    require_full_suite: bool,
    require_ci_stages: bool,
    qualification: Qualification | None = None,
) -> tuple[str, bool, bool]:
    """Compare each isolated browser to its own control, preserving independent acquisition failures."""
    browsers = scheduled_browsers(matrix)
    reports = [
        summarize(
            matrix,
            evidence,
            url,
            require_full_suite=require_full_suite,
            require_ci_stages=require_ci_stages,
            browser_project=browser,
            qualification=qualification,
        )
        for browser in browsers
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
            for browser in browsers
        ]
        if len(paths) > 1 and all(path.is_file() for path in paths):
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
                if qualification:
                    qualification.gap(
                        lane["name"], f"Inconsistent browser sources · {error}"
                    )
                for path in paths:
                    restrict_proofs(path.parent)
                consistent = False
    for browser, (report, _, _) in zip(browsers, reports, strict=True):
        parts.extend([f"## {browser.capitalize()}", "", report.split("\n", 5)[5]])
    return (
        "\n".join(parts),
        not consistent or any(failed for _, failed, _ in reports),
        consistent and all(complete for _, _, complete in reports),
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
    parser.add_argument(
        "--shard-artifacts",
        type=Path,
        help="Downloaded per-shard job artifacts to assemble in a fresh evidence directory",
    )
    options = parser.parse_args()
    if options.shard_artifacts and not options.browser_artifacts:
        parser.error("--shard-artifacts requires --browser-artifacts")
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
    qualification = Qualification()
    scoped = options.focused
    if options.matrix:
        compare_runs = (
            summarize_browser_runs if options.browser_artifacts else summarize
        )
        matrix = json.loads(options.matrix)
        scoped = scoped or "selected_contracts" in matrix
        if "selected_contracts" in matrix and (
            options.publish
            or ci
            and os.environ.get("GITHUB_EVENT_NAME") not in {"pull_request", "push"}
        ):
            parser.error(
                "Selected contract matrices are only valid for change previews and local comparisons"
            )
        shard_errors = []
        if options.shard_artifacts:
            options.evidence.mkdir(parents=True, exist_ok=True)
            (options.evidence / "scheduled-matrix.json").write_text(
                json.dumps(matrix, indent=2), encoding="utf-8"
            )
            for lane in matrix["include"]:
                for browser in scheduled_browsers(matrix):
                    if lane_contracts(matrix, lane["name"], browser) is None:
                        continue
                    shard_errors.extend(
                        assemble(
                            options.shard_artifacts,
                            options.evidence,
                            browser,
                            lane,
                            partitions(matrix, lane["name"], browser),
                        )
                    )
        body, failed, complete = compare_runs(
            matrix,
            options.evidence,
            url,
            require_full_suite=not options.focused,
            require_ci_stages=ci or options.shard_artifacts is not None,
            qualification=qualification,
        )
        if options.shard_artifacts:
            body += "\nScreenshots, traces and original Comfy logs are in the per-shard artifacts. Each browser and host’s shard-index.json maps scenario names to the artifact that ran them.\n"
        if shard_errors:
            qualification.gaps.extend(shard_errors)
            body += (
                "\n### Incomplete browser shards\n\n"
                + "\n".join(f"- {message}" for message in shard_errors)
                + "\n"
            )
            failed, complete = True, False
    else:
        qualification.gaps.append("Upstream release discovery failed.")
        body = (
            f"{MARKER}\nUpstream release discovery failed.\n\n[Inspect the run]({url})."
        )
        failed, complete = True, False
    if options.publish and os.environ.get("FIRST_REPORTER_STATUS") in {
        "failure",
        "cancelled",
    }:
        qualification.gaps.append("First-alert delivery needs attention.")
        body += "\n**First-alert delivery needs attention.** Inspect the first-alert job. The full comparison above includes the available browser results.\n"
        failed, complete = True, False
    if failed and not qualification.regressions:
        complete = False
    summary = qualification.summary(url, complete=complete, scoped=scoped)
    details = body.split("\n", 5)[-1] if options.matrix else body.removeprefix(MARKER)
    body = summary + "\n\n" + details
    options.evidence.mkdir(parents=True, exist_ok=True)
    qualification.write(
        options.evidence / "qualification.json", complete=complete, scoped=scoped
    )
    destination = (
        Path("compatibility-report.md")
        if ci
        else options.evidence / "compatibility-report.md"
    )
    destination.parent.mkdir(parents=True, exist_ok=True)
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
        if qualification.regressions or complete:
            publish(summary, bool(qualification.regressions), repo)
        if not complete:
            print(
                "::error title=Incomplete SugarCubes qualification::Inspect qualification.json and the affected jobs. Compatibility evidence is incomplete."
            )
        if discovered := os.environ.get("DISCOVERED_AT"):
            start = datetime.fromisoformat(discovered)
            finished = datetime.now(timezone.utc)
            timing: dict[str, object] = {
                "discoveredAt": discovered,
                "finalReportAt": finished.isoformat(),
                "secondsToFinalReport": round((finished - start).total_seconds(), 1),
                "firstReporter": os.environ.get("FIRST_REPORTER_STATUS"),
            }
            for variable, label in (
                ("FIRST_SEEN_AT", "FirstConfirmedDifference"),
                ("FIRST_PUBLISHED_AT", "FirstIssueNotification"),
            ):
                when = os.environ.get(variable)
                timing[label[0].lower() + label[1:] + "At"] = when or None
                timing["secondsTo" + label] = (
                    round((datetime.fromisoformat(when) - start).total_seconds(), 1)
                    if when
                    else None
                )
            (options.evidence / "alert-timing.json").write_text(
                json.dumps(timing, indent=2) + "\n", encoding="utf-8"
            )
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
        output.write(
            f"complete={str(complete).lower()}\nfailed={str(failed).lower()}\n"
            f"verdict={qualification.verdict(complete)}\n"
        )


if __name__ == "__main__":
    main()
