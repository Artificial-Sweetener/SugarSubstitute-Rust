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
"""Exercise alert delivery, comparison failures, retries and recovery through the normal report entry points."""

from __future__ import annotations

from typing import Any

import base64
import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from issue_alert import (
    MARKER,
    notification_findings,
    notify_issue_change,
    publish,
    report_excerpt,
)
from browser_errors import observed_errors
from host_errors import BackendFrame, backend_repair_context
from source_review import (
    comparable_sources,
    related_core_changes,
    related_frontend_locations,
)
from route_repairs import route_repair_excerpt
from compare_packs import compare, handler_line_moves
from contract_cases import SUPPORT, load_contracts, required_contracts
from presentation import (
    appearance_differences,
    presentation_differences,
    presentation_owners,
    presentation_sources,
    generated_css_locations,
)
from behavior_coverage import write_behavior_coverage
from report import (
    Check,
    checks,
    live_fixture_results,
    member_measurements,
    observed_difference,
    summarize,
    summarize_browser_runs,
    verify_contract_cases,
    outcome_comparison,
)
from execution_paths import (
    execution_samples,
    execution_deltas,
    repair_execution_excerpt,
)
from drill import (
    inject_fault,
    hide_api_alias,
    rename_native_user_file_keyword,
)
from releases import CONTROL, CORE, plan_matrix, resolve
from shards import SHARD_COUNT, lane_contracts
from members import change_sites, changed_members
from tools.compatibility.scenario_index import load_browser_scenarios
from test_witness import conditions_for


class FailureEvidence(unittest.TestCase):
    """Make missing UI landmarks actionable from the incident summary."""

    def test_behavior_table_separates_passed_assertions_drift_and_unobserved_forms(
        self,
    ) -> None:
        """Keep a changed measured value visible even when the browser assertion passes."""
        rule = {
            "id": "palette",
            "test": "restores native colors",
            "case_prefixes": ["Fluent", "Spectrum"],
            "owners": ["palette.ts"],
            "assumption": "Restore the visible card color.",
        }
        name = "Fluent restores native colors"
        key = (name, "chromium")
        before = Check(
            name,
            "chromium",
            "Sugar/tests/installed/palette.live.ts",
            12,
            "",
            (),
            (),
            host_states=({"color": "red"},),
        )
        after = Check(
            name,
            "chromium",
            "Sugar/tests/installed/palette.live.ts",
            12,
            "",
            (),
            (),
            host_states=({"color": "blue"},),
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            write_behavior_coverage(
                root,
                {"name": "candidate", "core": "abc", "frontend": "1.2.3"},
                [rule],
                ("chromium",),
                {key: after},
                {key: outcome_comparison("candidate", after, before)},
                [
                    {
                        "name": "Local palette fallback",
                        "owner": "palette.ts",
                        "behavior": "Restore a missing role",
                        "fixtures": ["tests/local.ts::fallback"],
                    },
                    {
                        "name": "Installed color",
                        "owner": "palette.ts",
                        "behavior": "Read a mounted card",
                        "fixtures": ["tests/installed/palette.live.ts::" + name],
                    },
                    {
                        "name": "Another palette reader",
                        "owner": "palette.ts",
                        "behavior": "Read another surface",
                        "fixtures": ["tests/installed/other.live.ts::" + name],
                    },
                ],
            )
            rows = (root / "behavior-coverage.md").read_text("utf-8").splitlines()
        observed = next(row for row in rows if "| Fluent |" in row)
        self.assertIn("Passed on real Comfy", observed)
        self.assertIn("Measured outcome changed", observed)
        self.assertIn("palette.live.ts:12", observed)
        missing = next(row for row in rows if "| Spectrum |" in row)
        self.assertIn("Unverified", missing)
        self.assertNotIn("Passed on real Comfy", missing)
        self.assertIn(
            "Fixture only", next(row for row in rows if "Local palette fallback" in row)
        )
        self.assertIn(
            "Passed on real Comfy",
            next(row for row in rows if "Installed color" in row),
        )
        self.assertIn(
            "unverified", next(row for row in rows if "Another palette reader" in row)
        )

    def test_area_review_counts_a_source_once_and_keeps_incidental_coverage_visible(
        self,
    ) -> None:
        """Keep a source with two listed assumptions separate from a proven outcome."""
        from behavior_coverage import write_behavior_review

        observations = [
            {
                "kind": "DOM lookup",
                "expression": ".row",
                "sites": {"frame.ts": [1, 2], "menu.ts": [3]},
            },
            {
                "kind": "CSS custom property",
                "expression": "--rail",
                "sites": {"frame.ts": [4]},
            },
        ]
        sites = [
            {
                "path": path,
                "area": ["surface"],
                "contracts": contracts,
                "line": line,
                "kind": kind,
                "assumption": expression,
                "intent": "Place the visible row",
            }
            for path, contracts, line, kind, expression in [
                ("frame.ts", ["frame-menu"], 1, "DOM lookup", ".row"),
                ("frame.ts", ["frame-menu"], 2, "DOM lookup", ".row"),
                ("frame.ts", ["frame-menu"], 4, "CSS custom property", "--rail"),
                ("menu.ts", [], 3, "DOM lookup", ".row"),
            ]
        ]
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            write_behavior_review(
                root,
                observations,
                sites,
                {"observations_by_class": {"product-presentation": 12}},
            )
            rows = (root / "behavior-review.md").read_text("utf-8").splitlines()
        self.assertIn("- product-presentation — 12 source observations", rows)
        self.assertIn("| surface | 2 | 1 | 1 |", rows)
        self.assertIn(
            "| frame.ts | CSS custom property, DOM lookup | frame-menu |", rows
        )
        self.assertIn("| menu.ts | DOM lookup | None assigned |", rows)
        operation = next(row for row in rows if row.startswith("| frame.ts · Place"))
        self.assertIn("DOM lookup .row · L1, 2", operation)
        self.assertIn("CSS custom property --rail · L4", operation)

    def test_completed_project_command_survives_a_later_failed_save(self) -> None:
        """Keep a successful open, an unproved save and an unassigned command distinct."""
        from behavior_coverage import shipped_commands

        opened, saved = "SugarCubes.OpenSugarScript", "SugarCubes.SaveSugarScript"
        check = Check(
            "project actions",
            "chromium",
            "projects.live.ts",
            12,
            "Save did not write the new file",
            (),
            (),
            host_states=({"verifiedCommand": opened},),
        )
        rows = shipped_commands(
            [{"id": "project", "registered_commands": [opened, saved]}],
            ("chromium",),
            {"project": [check]},
        )
        self.assertIn(
            "Passed", next(row for row in rows if row.startswith("| " + opened + " ·"))
        )
        self.assertIn(
            "Unverified",
            next(row for row in rows if row.startswith("| " + saved + " ·")),
        )
        self.assertTrue(any("No execution scenario assigned" in row for row in rows))

    def test_firefox_rows_name_browser_independent_scenarios(self) -> None:
        """A scenario Firefox does not run is reported as such, never as unverified."""
        from behavior_coverage import reviewed_interfaces, shipped_commands

        command = "SugarCubes.OpenSugarScript"
        check = Check(
            "project actions", "chromium", "Sugar/projects.live.ts", 12, "", (), ()
        )
        rows = shipped_commands(
            [{"id": "project", "registered_commands": [command]}],
            ("chromium", "firefox"),
            {"project": [check]},
        )
        firefox = next(
            row
            for row in rows
            if row.startswith("| " + command + " ·") and "| firefox |" in row
        )
        self.assertIn("Browser-independent · proven in Chromium", firefox)
        interface = {
            "name": "Projects",
            "owner": "projects.ts",
            "behavior": "Opens a script",
            "fixtures": [
                "tests/comfy_contract/integration/projects.live.ts::project actions"
            ],
        }
        (row,) = reviewed_interfaces(
            [interface],
            ("chromium", "firefox"),
            {("project actions", "chromium"): check},
            {("project actions", "chromium"): "Passed on both"},
        )[-1:]
        self.assertIn("project actions (firefox, browser-independent)", row)

    def test_frontend_repair_locations_match_the_incident_owner_and_unique_symbol(
        self,
    ) -> None:
        def host(lines: list[int]) -> dict[str, Any]:
            return {
                "consumers": {
                    "restore": ["a.ts"],
                    "other": ["b.ts"],
                    "common": ["a.ts"],
                },
                "frontend": {
                    "restore": ["node.ts"],
                    "other": ["node.ts"],
                    "common": ["node.ts", "ui.ts"],
                },
                "definitions": {
                    "node.ts": {
                        "lines": {"restore": lines, "other": lines, "common": lines}
                    }
                },
            }

        self.assertEqual(
            related_frontend_locations(
                {"node.ts": {}}, host([5]), host([27, 29]), ["a.ts"]
            ),
            ["restore (node.ts:5 → node.ts:27,29)"],
        )
        self.assertFalse(
            related_frontend_locations({}, host([5]), host([27]), ["a.ts"])
        )

    def test_changed_core_definitions_match_only_the_incident_owners(self) -> None:
        changes = {
            "worker": {
                "candidate": {"sugarSources": ["queue.py"]},
                "control": None,
                "sugarSources": ["queue.py", "elsewhere.py"],
            },
            "removed": {
                "candidate": None,
                "control": {"sugarSources": ["queue.py"]},
                "sugarSources": ["queue.py"],
            },
            "other": {
                "candidate": {"sugarSources": ["elsewhere.py"]},
                "control": None,
                "sugarSources": ["elsewhere.py"],
            },
            "bundle.js": {
                "candidate": {"anchors": "queue"},
                "control": None,
                "sugarSources": ["queue.py"],
            },
        }
        self.assertEqual(
            related_core_changes(changes, ["queue.py"]),
            {"worker": ["queue.py"], "removed": ["queue.py"]},
        )

    def test_backend_repair_uses_exact_stack_sites_before_module_context(self) -> None:
        rules = [
            {
                "name": name,
                "owner": "queue.py",
                "behavior": behavior,
                "dependencies": [name],
                "fixtures": [fixture],
            }
            for name, behavior, fixture in [
                ("lookup", "Return the current queue.", "test.py::lookup"),
                ("release", "Retire the owned job.", "test.py::release"),
            ]
        ]
        frames = (
            BackendFrame("Sugar/queue.py", 19, "cleanup"),
            BackendFrame("ComfyUI/execution.py", 42, "delete_history_item"),
        )
        sites = {("queue.py", "release"): [19]}
        detail = "\n".join(backend_repair_context(frames, rules, sites))
        self.assertIn("Inventoried operation", detail)
        self.assertIn("queue.py:19 in cleanup", detail)
        self.assertIn("Retire the owned job.", detail)
        self.assertIn("test.py::release", detail)
        self.assertNotIn("test.py::lookup", detail)
        self.assertFalse(backend_repair_context(frames, rules, {}))
        self.assertIn(
            "innermost SugarCubes module",
            backend_repair_context(frames, rules[1:], {})[0],
        )

    def test_matching_assertion_failures_compare_shared_projected_outcomes(
        self,
    ) -> None:
        from dataclasses import replace
        from report import FAILED_MEASUREMENT_DRIFT, outcome_comparison

        before = Check(
            "mode",
            "chromium",
            "mode.ts",
            9,
            "expected active",
            (),
            (),
            host_states=({"privateId": "old"},),
            measured_outcomes=({"mode": 0},),
        )
        after = replace(before, host_states=({"privateId": "new"},))
        self.assertEqual(
            outcome_comparison("new", after, before), "Also fails on the control"
        )
        later_capture = replace(
            after,
            measured_outcomes=({"mode": 0}, {"mode": 4}),
            host_states=({"privateId": "new"}, {"privateId": "later"}),
        )
        self.assertEqual(
            outcome_comparison("new", later_capture, before),
            "Also fails on the control",
        )
        changed = replace(after, measured_outcomes=({"mode": False},))
        self.assertEqual(
            outcome_comparison("new", changed, before), FAILED_MEASUREMENT_DRIFT
        )
        for unusable in (
            replace(changed, valid_measurements=False),
            replace(changed, measured_outcomes=()),
        ):
            self.assertEqual(
                outcome_comparison("new", unusable, before), "Also fails on the control"
            )
        setup = replace(changed, error='Test timeout while setting up "loaded".')
        self.assertEqual(
            outcome_comparison("new", setup, before), "Browser or host setup incomplete"
        )

    def test_startup_failure_is_distinct_from_missing_setup_and_an_unexercised_feature(
        self,
    ) -> None:
        from report import outcome_comparison, setup_incomplete, startup_repair

        case = dict(
            name="read staged image",
            browser="firefox",
            source="case.ts",
            line=4,
            error="not reached",
            attachments=(),
            assertions=(),
        )
        snapshot = {
            "outcome": "failed",
            "completedPackScripts": ["/extensions/SugarCubes/index.js"],
            "pendingPaths": ["/object_info"],
            "errors": [{"path": "/assets/graph.js", "problem": "HTTP 404"}],
        }
        check = Check(**case, host_states=({"startup": snapshot},))
        self.assertTrue(setup_incomplete(check))
        self.assertEqual(
            outcome_comparison("new", check, None),
            "SugarCubes frontend setup failed before the scenario",
        )
        evidence = "\n".join(startup_repair(check))
        for fragment in (
            "explicitly reported failed",
            "1 distinct local SugarCubes",
            "/object_info",
            "/assets/graph.js",
            "HTTP 404",
            "PageLoadReport.ts",
        ):
            self.assertIn(fragment, evidence)
        snapshot["outcome"] = "unconfirmed"
        self.assertEqual(
            outcome_comparison("new", check, None), "Browser or host setup incomplete"
        )
        self.assertIn("never confirmed", "\n".join(startup_repair(check)))
        snapshot["errors"] = [None]
        self.assertIn("malformed", "\n".join(startup_repair(check)))

    def test_missing_measurement_keeps_other_results_and_the_original_assertion(
        self,
    ) -> None:
        from report import checks, InterruptedChecks

        def case(name, status, attachments):
            return {
                "title": name,
                "file": "queue.live.ts",
                "line": 42,
                "tests": [
                    {
                        "projectName": "firefox",
                        "results": [
                            {
                                "status": status,
                                "errors": (
                                    [{"message": "Missing finished workflow"}]
                                    if status == "failed"
                                    else []
                                ),
                                "attachments": attachments,
                            }
                        ],
                    }
                ],
            }

        orphan = [{"name": "measured-host-outcome", "body": "e30="}]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "checks.json"
            path.write_text(
                json.dumps(
                    {
                        "suites": [
                            {
                                "specs": [
                                    case("good", "passed", []),
                                    case("missing raw", "passed", orphan),
                                    case("failed job", "failed", orphan),
                                ]
                            }
                        ]
                    }
                )
            )
            with self.assertRaises(InterruptedChecks) as caught:
                checks(path)
            partial = caught.exception
            self.assertEqual(
                set(partial.outcomes), {("good", "firefox"), ("failed job", "firefox")}
            )
            self.assertIn(
                "Missing finished workflow",
                partial.outcomes["failed job", "firefox"].error,
            )
            self.assertEqual(
                [v["status"] for v in partial.unfinished], ["invalid measurement"] * 2
            )
            self.assertIn("0 raw measurements", partial.unfinished[0]["reason"])

    def test_interruption_retains_finished_assertions_and_lists_unobserved_cases(
        self,
    ) -> None:
        from report import checks, InterruptedChecks

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root / "checks.json"

            def case(name: str, result: list[dict[str, object]]) -> dict[str, object]:
                return {
                    "title": name,
                    "file": "media.live.ts",
                    "line": 27,
                    "tests": [{"projectName": "firefox", "results": result}],
                }

            path.write_text(
                json.dumps(
                    {
                        "errors": [
                            {"message": "Timed out waiting for the test suite to run"}
                        ],
                        "suites": [
                            {
                                "specs": [
                                    case("thumbnail decoded", [{"status": "passed"}]),
                                    case(
                                        "thumbnail position",
                                        [
                                            {
                                                "status": "failed",
                                                "errors": [
                                                    {
                                                        "message": "Expected: 12px\nReceived: 44px"
                                                    }
                                                ],
                                            }
                                        ],
                                    ),
                                    case(
                                        "refreshed thumbnail",
                                        [{"status": "interrupted"}],
                                    ),
                                    case("saved thumbnail", []),
                                ]
                            }
                        ],
                    }
                )
            )
            with self.assertRaises(InterruptedChecks) as raised:
                checks(path)
            summary = "\n".join(
                raised.exception.evidence(
                    root,
                    [
                        {
                            "test": "thumbnail position",
                            "assumption": "12px from the edge",
                            "repair": "Inspect the native row offset",
                            "owners": ["Frame.ts"],
                        }
                    ],
                )
            )
            self.assertIn("1 passed, 1 failed and 2 unfinished", summary)
            self.assertIn("Inspect the native row offset", summary)
            self.assertIn("12px from the edge", summary)
            receipt = json.loads((root / "partial-outcomes.json").read_text())
            self.assertEqual(
                [x["status"] for x in receipt["unfinished"]],
                ["interrupted", "unstarted"],
            )
            self.assertEqual(receipt["completed"][1]["owners"], ["Frame.ts"])
            self.assertIn("44px", str(receipt["completed"][1]["assertions"]))

    def test_same_host_pack_comparison_retains_changed_passing_values_and_rejects_different_hosts(
        self,
    ) -> None:
        """Equal test counts can conceal a changed measurement or a missing browser."""
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            original, candidate = root / "old", root / "new"
            for label, directory in (("old", original), ("new", candidate)):
                directory.mkdir()
                (directory / "versions.json").write_text(
                    json.dumps({"core_status": "", "core": "pin", "frontend": "one"})
                )
                (directory / "pack-source.json").write_text(
                    json.dumps({"suite": "same", "product": label})
                )
                (directory / "packages.txt").write_text("dependency==1")
                measured = base64.b64encode(
                    json.dumps({"width": 12 if label == "old" else 44}).encode()
                ).decode()
                result = {
                    "status": "passed",
                    "attachments": [{"name": "measured-host-state", "body": measured}],
                }
                spec = {
                    "file": "frame.live.ts",
                    "line": 8,
                    "title": "frame",
                    "tests": [{"projectName": "chromium", "results": [result]}],
                }
                (directory / "checks.json").write_text(
                    json.dumps(
                        {"config": {"version": "same"}, "suites": [{"specs": [spec]}]}
                    )
                )
            receipt = compare(original, candidate)
            self.assertTrue(receipt["requiresReview"])
            self.assertEqual(
                receipt["checks"][0]["differences"]["hostStates"],
                {"original": ({"width": 12},), "candidate": ({"width": 44},)},
            )
            (candidate / "checks.json").write_bytes(
                (original / "checks.json").read_bytes()
            )
            self.assertFalse(compare(original, candidate)["requiresReview"])
            (candidate / "packages.txt").write_text("dependency==2")
            with self.assertRaisesRegex(ValueError, "Different packages"):
                compare(original, candidate)

    def test_browser_jobs_compare_only_their_own_control_and_keep_both_in_the_incident(
        self,
    ) -> None:
        """A missing Firefox candidate cannot hide a separately observed Chromium regression."""
        matrix = {
            "include": [
                {"name": name, "core": name, "frontend": "1"}
                for name in ("control", "new")
            ]
        }
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for browser in ("chromium", "firefox"):
                for lane in matrix["include"]:
                    path = root / (browser + "-" + lane["name"])
                    path.mkdir()
                    (path / "versions.json").write_text(json.dumps(lane))
                    (path / "upstream.json").write_text('{"core": {}, "frontend": {}}')
                    (path / "comfy.log").touch()
                    result = (
                        {"status": "passed"}
                        if lane["name"] == "control"
                        else {
                            "status": "failed",
                            "errors": [{"message": "Expected: 12px\nReceived: 44px"}],
                        }
                    )
                    spec = {
                        "title": "fixture",
                        "file": "frame.live.ts",
                        "line": 4,
                        "tests": [{"projectName": browser, "results": [result]}],
                    }
                    if path.name != "firefox-new":
                        (path / "checks.json").write_text(
                            json.dumps({"suites": [{"specs": [spec]}]})
                        )
            body, failed, complete = summarize_browser_runs(
                matrix, root, "test", require_full_suite=False, require_ci_stages=False
            )
            self.assertTrue(failed)
            self.assertFalse(complete)
            chromium, firefox = body.split("## Firefox")
            self.assertIn("New divergence", chromium)
            self.assertIn("44px", chromium)
            self.assertIn("Run incomplete", firefox)
            self.assertNotIn("New divergence", firefox)
            misplaced = root / "firefox-new/checks.json"
            misplaced.write_bytes((root / "chromium-new/checks.json").read_bytes())
            body, _, complete = summarize_browser_runs(
                matrix, root, "test", require_full_suite=False, require_ci_stages=False
            )
            self.assertFalse(complete)
            self.assertIn("Unexpected browser in firefox-new", body)
            for browser in ("chromium", "firefox"):
                (root / (browser + "-control") / "pack-source.json").write_text(
                    json.dumps({"product": browser, "suite": "same"})
                )
            body, failed, complete = summarize_browser_runs(
                matrix, root, "test", require_full_suite=False, require_ci_stages=False
            )
            self.assertTrue(failed)
            self.assertFalse(complete)
            self.assertIn("inconsistent source evidence for control", body)
            long = (
                "header\n## Chromium\nfirst failure "
                + "a" * 1000
                + "\n## Firefox\nsecond failure "
                + "b" * 1000
            )
            excerpt = report_excerpt(long, 200)
            self.assertLessEqual(len(excerpt.encode()), 200)
            self.assertIn("first failure", excerpt)
            self.assertIn("second failure", excerpt)

    def test_bundle_comparison_matches_evidence_on_both_sides_without_changing_control(
        self,
    ):
        bundle = {"frontend": {"key": ["app.js"]}, "definitions": {"app.js": {}}}
        mapped = {
            "frontendMode": "mapped",
            "frontend": {"key": ["app.ts"]},
            "bundled": bundle,
            "core": {"route": "signature"},
        }
        deployed = {**bundle, "frontendMode": "bundled"}
        for pair in ((mapped, deployed), (deployed, mapped)):
            before, after = comparable_sources(*pair)
            self.assertEqual(before["frontend"], after["frontend"])
            self.assertEqual(before["definitions"], after["definitions"])
            self.assertEqual(before.get("core"), pair[0].get("core"))
        self.assertEqual(
            comparable_sources(mapped, mapped)[0]["frontend"]["key"], ["app.ts"]
        )
        with self.assertRaisesRegex(ValueError, "bundle inventory"):
            comparable_sources({"frontendMode": "mapped"}, deployed)

    def test_summary_keeps_whole_findings_and_run_link(self) -> None:
        link = "[Run and failure artifacts](https://example.test)"
        finding = (
            "- **first** — measured\n\x60\x60\x60powershell\nreplay\n\x60\x60\x60\n"
        )
        partial = (
            "- **next** — broken\n\x60\x60\x60powershell\n"
            + "é" * 300
            + "\n\x60\x60\x60\n"
        )
        clipped = report_excerpt(finding + partial + link.replace("[", "\n["), 170)
        self.assertIn(link, clipped)
        self.assertIn(finding, clipped)
        self.assertNotIn("next", clipped)
        self.assertLessEqual(len(clipped.encode()), 170)
        hostile = partial.replace(
            "powershell\n", "powershell\n## Chromium\n## Firefox\n- **nested**\n"
        )
        clipped = report_excerpt(MARKER + "\n" + finding + hostile + "\n" + link, 210)
        self.assertTrue(clipped.startswith(MARKER + "\n"))
        self.assertIn(link, clipped)
        self.assertIn(finding, clipped)
        self.assertNotIn("next", clipped)
        self.assertEqual(clipped.count("\x60\x60\x60"), 2)

    def test_runtime_paths_compare_paired_scenarios_and_preserve_exact_calls_and_lines(
        self,
    ) -> None:
        """An active file can skip its feature's call in one replay while a different case still reaches it."""
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for side in ("control", "new"):
                directory = root / side / "source-coverage"
                directory.mkdir(parents=True)
                samples = [
                    (
                        "edit",
                        "chromium",
                        "javascript",
                        {
                            "ui.ts": (
                                ["setup", "apply"] if side == "control" else ["setup"]
                            ),
                            "external.ts": ["other"],
                        },
                    ),
                    ("open", "chromium", "javascript", {"ui.ts": ["apply"]}),
                    (
                        "edit",
                        "firefox",
                        "python",
                        {"host.py": [3, 7, 8] if side == "control" else [3, 9]},
                    ),
                ]
                if side == "control":
                    samples.append(("open", "firefox", "python", {"host.py": [99]}))
                # The function ranges a module ran differ between replays without being calls.
                samples.append(
                    (
                        "edit",
                        "chromium",
                        "javascript-paths",
                        {"ui.ts": {"0-90": [] if side == "control" else ["12-30"]}},
                    )
                )
                for index, (scenario, browser, runtime, observed) in enumerate(samples):
                    (directory / f"{index}.json").write_text(
                        json.dumps(
                            dict(
                                scenario=scenario,
                                browser=browser,
                                runtime=runtime,
                                observed=observed,
                            )
                        )
                    )
            indexed = {"ui.ts", "host.py"}
            cases = {
                (case, browser)
                for case in ("edit", "open")
                for browser in ("chromium", "firefox")
            }
            changes = execution_deltas(
                execution_samples(root / "control", indexed),
                execution_samples(root / "new", indexed),
                cases,
            )
            self.assertEqual(
                [(row["scenario"], row["browser"], row["sources"]) for row in changes],
                [
                    (
                        "edit",
                        "chromium",
                        [
                            {
                                "source": "ui.ts",
                                "control_only": ["apply"],
                                "candidate_only": [],
                            }
                        ],
                    ),
                    (
                        "edit",
                        "firefox",
                        [
                            {
                                "source": "host.py",
                                "control_only": [7, 8],
                                "candidate_only": [9],
                            }
                        ],
                    ),
                ],
            )
            self.assertIn(
                "control only: 7, 8",
                repair_execution_excerpt(changes, "edit", "firefox", ["host.py"])[0],
            )
            self.assertEqual(
                repair_execution_excerpt(changes, "edit", "chromium", ["host.py"]), []
            )
            (root / "new/source-coverage/0.json").write_text(
                json.dumps(
                    dict(
                        scenario="edit",
                        browser="firefox",
                        runtime="python",
                        observed={"host.py": [True]},
                    )
                )
            )
            with self.assertRaisesRegex(
                ValueError, "Invalid python source measurement"
            ):
                execution_samples(root / "new", indexed)

    def test_browser_sources_distinguish_pack_exceptions_resources_and_unrelated_noise(
        self,
    ) -> None:
        with self.assertRaisesRegex(ValueError, "Malformed browser error location"):
            observed_errors([{"kind": "exception", "message": "failure", "stack": 4}])
        url = "http://localhost:4888/extensions/SugarCubes/comfyui/panel.js"
        problems = observed_errors(
            [
                {
                    "kind": "exception",
                    "message": "format changed",
                    "stack": f"render@{url}?build=abc:29:3",
                },
                {
                    "kind": "console",
                    "message": "network warning",
                    "url": "http://localhost:4888/core.js",
                },
                {"kind": "resource", "message": "HTTP 404", "url": url + "?v=a"},
                {
                    "kind": "console",
                    "message": "SugarCubes failed to mount a Cube node surface: Missing. JSHandle@object",
                    "url": url,
                    "lineNumber": 4,
                },
                {
                    "kind": "console",
                    "message": "SugarCubes failed to mount a Cube node surface: Missing. {nodeId: random, reason: Missing.}",
                    "url": url,
                    "lineNumber": 4,
                },
            ]
        )
        self.assertEqual(
            [(e.kind, e.location) for e in problems],
            [
                ("console", "Sugar/web/comfyui/panel.js:5"),
                ("exception", "Sugar/web/comfyui/panel.js:29"),
                ("resource", "Sugar/web/comfyui/panel.js"),
            ],
        )
        self.assertEqual(
            problems[0].message,
            "SugarCubes failed to mount a Cube node surface: Missing.",
        )

    def test_selector_repair_distinguishes_an_id_from_a_tag_and_ambiguous_owners(
        self,
    ) -> None:
        rules = [
            {
                "name": "workspace",
                "owner": "layout.ts",
                "dependencies": [
                    "DOM selector declaration main",
                    "DOM selector declaration #main",
                    "host selector or token .shared",
                ],
            },
            {
                "name": "menu",
                "owner": "menu.ts",
                "dependencies": ["host selector or token .shared"],
            },
        ]
        mapped = presentation_owners(rules, {"layout.ts": ["DOM probe ID=main"]}, {})
        self.assertEqual(mapped, {"ID=main": rules[0], "#main": rules[0]})
        mapped = presentation_owners(
            rules, {"layout.ts": ["DOM probe main", "DOM probe ID=main"]}, {}
        )
        self.assertEqual(
            mapped, {"main": rules[0], "ID=main": rules[0], "#main": rules[0]}
        )

    def test_imported_selector_keeps_the_owner_of_the_exact_query(self) -> None:
        """A consuming file can query an exported selector without the declaring file mounting the control."""
        value = 'button[aria-label="Cancel current run"]'
        rule = {
            "name": "native queue controls",
            "owner": "landmarks.ts",
            "dependencies": ["DOM selector declaration " + value],
        }
        inventory = {
            "landmarks.ts": ["DOM selector declaration " + value],
            "queue.ts": ["DOM probe " + value],
        }
        self.assertEqual(
            presentation_owners([rule], inventory, {"unrelated.ts": {value}}), {}
        )
        self.assertEqual(
            presentation_owners([rule], inventory, {"landmarks.ts": {value}}),
            {value: rule},
        )

    def test_product_and_vendor_theme_changes_retain_all_authored_sources_and_exact_lines(
        self,
    ) -> None:
        key = "--spectrum-gray-900"
        own = "--sc-brand-fill"
        entries = {
            "theme.ts": [
                "CSS custom property " + key,
                "product CSS custom property " + own,
            ],
            "panel.css": ["CSS custom property " + key],
        }
        locations = {
            ("theme.ts", "CSS custom property " + key): [21, 88],
            ("theme.ts", "product CSS custom property " + own): [97],
            ("panel.css", "CSS custom property " + key): [46],
        }
        sources, sites = presentation_sources(entries, locations, {})
        self.assertEqual(
            sites[key], {("theme.ts", 21), ("theme.ts", 88), ("panel.css", 46)}
        )
        self.assertEqual(sites[own], {("theme.ts", 97)})
        identity = ("photopro card", "firefox", "native-card")
        diffs = appearance_differences(
            {identity: {key: ["#f0f0f0"], own: ["#000"]}},
            {identity: {key: ["#aaa"], own: ["#111"]}},
            sources,
            {},
        )
        self.assertEqual(
            [(row["selector"], row["expected"], row["actual"]) for row in diffs],
            [(own, ["#000"], ["#111"]), (key, ["#f0f0f0"], ["#aaa"])],
        )
        self.assertEqual(set(sources[key]), {"theme.ts", "panel.css"})

    def test_generated_prompt_paint_names_resolve_their_own_index_count_and_suffix(
        self,
    ) -> None:
        first = "--sp-reorder-native-{number}-outline"
        active = "--sp-reorder-native-{number}-{number|null}-outline"
        fill = "--sp-reorder-native-{number}-{number}-fill"
        names = {first: ["target.ts"], active: ["paint.ts"], fill: ["other.ts"]}
        locations = {key: {(name[0], 17)} for key, name in names.items()}
        families = generated_css_locations(names, locations)
        self.assertEqual(
            [
                (sources, sites)
                for pattern, sources, sites in families
                if pattern.fullmatch("--sp-reorder-native-4-18-outline")
            ],
            [(["paint.ts"], {("paint.ts", 17)})],
        )
        self.assertEqual(
            [
                sites
                for pattern, _, sites in families
                if pattern.fullmatch("--sp-reorder-native-4-null-outline")
            ],
            [{("paint.ts", 17)}],
        )
        self.assertFalse(
            any(
                p.fullmatch("--sp-reorder-native-test-18-outline")
                for p, _, _ in families
            )
        )

    def test_mounted_states_compare_browser_specific_appearance_after_a_dialog_opens(
        self,
    ) -> None:
        """One browser can lose a native field or gain a style while the other browser stays unchanged."""
        firefox = ("dialog returns to graph", "firefox", "dialog-keyboard")
        chromium = (firefox[0], "chromium", firefox[2])
        before = {
            firefox: {'[role="searchbox"]': ["input"], "--p-color": ["red"]},
            chromium: {},
        }
        after = {
            firefox: {"--p-color": ["blue"], "ID=native.close": ["button"]},
            chromium: {},
        }
        changes = appearance_differences(before, after, {"--p-color": ["theme.ts"]}, {})
        self.assertEqual(
            [(item["selector"], item["expected"], item["actual"]) for item in changes],
            [
                ("--p-color", ["red"], ["blue"]),
                ("ID=native.close", [], ["button"]),
                ('[role="searchbox"]', ["input"], []),
            ],
        )
        self.assertTrue(
            all(
                item["state"] == firefox[2] and item["browser"] == "firefox"
                for item in changes
            )
        )
        self.assertEqual(changes[0]["sugarSources"], ["theme.ts"])

    def test_changed_interface_lists_only_exact_live_outcomes_for_the_recorded_browser(
        self,
    ) -> None:
        source = "tests/comfy_contract/integration/host-storage.live.ts"
        fixture = source + "::saved project"

        def outcome(path: str, browser: str, error: str = "") -> Check:
            return Check("saved project", browser, "Sugar/" + path, 10, error, (), ())

        baseline = {("saved project", "chromium"): outcome(source, "chromium")}
        candidate = {
            ("saved project", "chromium"): outcome(source, "chromium", "file missing"),
            ("saved project", "firefox"): outcome(source + ".wrong", "firefox"),
        }
        fixtures = [fixture, "tests/backend_api/unit/test_paths.py::saved project"]
        self.assertEqual(
            live_fixture_results(fixtures, "chromium", baseline, candidate),
            [{"fixture": fixture, "control": "passed", "candidate": "failed"}],
        )
        self.assertEqual(
            live_fixture_results(fixtures, "firefox", baseline, candidate),
            [{"fixture": fixture, "control": "unmeasured", "candidate": "unmeasured"}],
        )

    def test_pristine_prototype_change_identifies_the_hook_and_preserves_optional_absence(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            before, after = (
                root / "native-prototypes.json",
                root / "native-prototypes-actual.json",
            )
            before.write_text(
                json.dumps(
                    {
                        "LGraphGroup": {
                            "draw": "own function writable configurable nonenumerable"
                        },
                        "LGraphCanvas": {"drawForeground": "absent member"},
                    }
                )
            )
            after.write_text(
                json.dumps(
                    {
                        "LGraphGroup": {"draw": "absent member"},
                        "LGraphCanvas": {"drawForeground": "absent member"},
                    }
                )
            )
            expression = "host prototype member LGraphGroup.draw"
            [change] = changed_members(
                before,
                after,
                {"group.ts": [expression]},
                {("group.ts", expression): [52]},
            )
            self.assertEqual(change["member"], "LGraphGroup.draw")
            self.assertTrue(change["control"])
            self.assertFalse(change["candidate"])
            self.assertEqual(change["candidateKind"], "absent member")
            self.assertEqual(
                change["consumers"],
                [{"source": "group.ts", "expression": expression, "lines": [52]}],
            )

    def test_head_only_alias_failure_points_to_head_callers(self) -> None:
        name = "GET /sugarcubes/status"
        findings = route_repair_excerpt(
            (),
            (
                {
                    "registrations": {name: "status"},
                    "differences": {
                        f"{name} | HEAD /api/sugarcubes/status": {
                            "shouldReachRegistration": True,
                            "registeredHandler": "status",
                            "resolvedHandler": "static",
                        }
                    },
                },
            ),
            {
                "status-get.ts": ["extension request path GET /sugarcubes/status"],
                "status-head.ts": ["extension request path HEAD /sugarcubes/status"],
            },
            {},
        )
        [finding] = findings
        self.assertIn("status-head.ts", finding)
        self.assertNotIn("status-get.ts", finding)

    def test_swapped_registered_handler_reports_target_even_if_both_prefixes_reach_it(
        self,
    ) -> None:
        route = "GET /sugarcubes/example"
        expected = "sugarcubes/routes.py#read_current"
        observed = "sugarcubes/routes.py:82 (read_previous)"
        [finding] = route_repair_excerpt(
            (),
            (
                {
                    "registrations": {route: observed},
                    "differences": {},
                    "registrationChanges": {
                        route: {
                            "expected": expected,
                            "observed": "sugarcubes/routes.py#read_previous",
                        }
                    },
                },
            ),
            {"client.ts": ["extension request path GET /sugarcubes/example"]},
            {("client.ts", "extension request path GET /sugarcubes/example"): [5]},
        )
        self.assertIn(expected, finding)
        self.assertIn(observed, finding)
        self.assertIn("client.ts:5", finding)

    def test_only_handler_line_metadata_moves_without_requiring_pack_review(
        self,
    ) -> None:
        from dataclasses import replace

        before = Check("routing", "chromium", "routing.live.ts", 1, "", (), ())
        route = "GET /sugarcubes/revisions"

        def state(location: str, **extra: object) -> Check:
            return replace(
                before,
                host_states=(
                    {
                        "registrations": {route: location},
                        "registrationChanges": {},
                        "differences": {},
                        **extra,
                    },
                ),
            )

        original = state("routes.py:12 (list_revisions)", examined=2)
        moved = state("routes.py:30 (list_revisions)", examined=2)
        self.assertEqual(set(handler_line_moves(original, moved)), {route})
        self.assertFalse(
            handler_line_moves(
                original, state("routes.py:30 (list_revisions)", examined=1)
            )
        )
        self.assertFalse(
            handler_line_moves(original, state("routes.py:30 (read_other)", examined=2))
        )
        self.assertFalse(
            handler_line_moves(
                original,
                replace(moved, host_states=(*moved.host_states, {"changed": True})),
            )
        )

    def test_disappearing_route_identifies_control_handler_and_matching_client_methods(
        self,
    ) -> None:
        route = "POST /sugarcubes/actions/{item}"
        origin = "sugarcubes/routes.py:37 (activate)"
        exact = "extension request path POST /sugarcubes/actions/{}?wait=1"
        dynamic = "extension request path * /sugarcubes/actions/{}"
        unrelated = "extension request path GET /sugarcubes/actions/{}"
        findings = route_repair_excerpt(
            ({"registrations": {route: origin}},),
            ({"registrations": {}, "differences": {}},),
            {"actions.ts": [exact, dynamic, unrelated]},
            {
                ("actions.ts", exact): [9, 11],
                ("actions.ts", dynamic): [11, 13],
                ("actions.ts", unrelated): [20],
            },
        )
        self.assertEqual(len(findings), 1)
        self.assertIn(origin, findings[0])
        self.assertIn("Request source: `actions.ts:9`", findings[0])
        self.assertIn(
            "Request source with caller-selectable method: `actions.ts:11`", findings[0]
        )
        self.assertIn("Method unresolved at this call", findings[0])
        self.assertIn("actions.ts:13", findings[0])
        self.assertNotIn("actions.ts:20", findings[0])
        self.assertTrue(
            notification_findings(
                "### HTTP route resolution failures\n- **latest (chromium)** — "
                + findings[0]
            )
        )

    def test_backend_member_diff_uses_measured_control_even_when_both_checks_fail(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for lane, keys in (
                ("control", ["annotated_filepath", "get_user_directory"]),
                ("candidate", []),
            ):
                target = root / lane / "artifacts/backend-contract-actual.json"
                target.parent.mkdir(parents=True)
                target.write_text(
                    json.dumps({"routes": [], "members": {"folder_paths": keys}})
                )
            check = Check(
                "backend",
                "chromium",
                "backend-shapes.live.ts",
                22,
                "snapshot mismatch",
                ("artifacts/backend-contract-actual.json",),
                (),
            )
            before, after, backend = next(
                member_measurements(
                    check,
                    check,
                    root / "control",
                    root / "candidate",
                    root / "references",
                )
            )
            inventory = {
                "directories.py": [
                    "host import target folder_paths.annotated_filepath",
                    "host directory getter get_user_directory",
                ],
                "unrelated.ts": ["typed host member ComfyNode.annotated_filepath"],
            }
            sites = {
                ("directories.py", dep): [i]
                for i, dep in enumerate(inventory["directories.py"], 20)
            }
            changes = changed_members(before, after, inventory, sites, backend=backend)
            self.assertEqual(
                [
                    (
                        entry["member"],
                        entry["control"],
                        entry["candidate"],
                        [c["lines"] for c in entry["consumers"]],
                    )
                    for entry in changes
                ],
                [
                    ("folder_paths.annotated_filepath", True, False, [[20]]),
                    ("folder_paths.get_user_directory", True, False, [[21]]),
                ],
            )
            missing = Check(
                "backend",
                "chromium",
                "backend-shapes.live.ts",
                22,
                "host did not start",
                (),
                (),
            )
            self.assertEqual(
                list(member_measurements(missing, check, root, root, root)), []
            )
            passed = Check(
                "backend", "chromium", "backend-shapes.live.ts", 22, "", (), ()
            )
            self.assertEqual(
                next(member_measurements(check, passed, root, root, root))[1],
                root / "chromium/backend-contract.json",
            )

    def test_firefox_native_renderer_reports_reason_independently_of_probe_port(
        self,
    ) -> None:
        heading = "Error: page.evaluate: Comfy frontend module discovery exceeded its bounded fetch count."
        for port in (62109, 62798):
            trace = f"NativeRendererCompatibilityError@http://127.0.0.1:{port}/ComfyRuntimeModuleLoader.js:47:9"
            self.assertEqual(observed_difference(f"{heading}\n{trace}"), heading)

    def test_member_shape_change_identifies_a_present_but_uncallable_method(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            before, after = root / "before.json", root / "after.json"
            for backend, receiver, method, dependency in (
                (
                    False,
                    "settings",
                    "getSettingValue",
                    "host settings operation getSettingValue",
                ),
                (
                    True,
                    "folder_paths",
                    "get_input_directory",
                    "host directory getter get_input_directory",
                ),
            ):
                with self.subTest(receiver=receiver):
                    for path, kind in ((before, "callable"), (after, "object")):
                        observed = {receiver: {method: kind, "stable": "string"}}
                        path.write_text(
                            json.dumps({"members": observed} if backend else observed)
                        )
                    [change] = changed_members(
                        before,
                        after,
                        {"owner": [dependency]},
                        {("owner", dependency): [42]},
                        backend=backend,
                    )
                    self.assertEqual(change["member"], f"{receiver}.{method}")
                    self.assertTrue(change["control"] and change["candidate"])
                    self.assertEqual(
                        (change["controlKind"], change["candidateKind"]),
                        ("callable", "object"),
                    )
                    self.assertEqual(change["consumers"][0]["lines"], [42])
                    old = {receiver: [method, "stable"]}
                    before.write_text(json.dumps({"members": old} if backend else old))
                    self.assertEqual(
                        changed_members(before, after, {}, {}, backend=backend), []
                    )

    def test_missing_graph_member_locates_its_consumers(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            control, latest = root / "control.json", root / "candidate.json"
            control.write_text('{"graph":["_links"],"widget":["_links"]}')
            latest.write_text('{"graph":[],"widget":["_links"]}')
            expression = "typed host member ComfyGraph._links"
            changes = changed_members(
                control,
                latest,
                {
                    "graph.ts": [expression],
                    "widget.ts": ["typed host member ComfyWidget._links"],
                },
                {("graph.ts", expression): [12]},
            )
            self.assertEqual(
                changes,
                [
                    {
                        "member": "graph._links",
                        "control": True,
                        "candidate": False,
                        "consumers": [
                            {
                                "source": "graph.ts",
                                "lines": [12],
                                "expression": expression,
                            }
                        ],
                    }
                ],
            )

    def test_missing_frontend_export_names_only_its_consuming_binding(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            before, after = [
                root / f"native-module-exports-{side}.json"
                for side in ("expected", "actual")
            ]
            symbol = "/scripts/ui.js#$el"
            expression = "host module export " + symbol
            before.write_text(
                json.dumps({symbol: "function", "/scripts/api.js#api": "object"})
            )
            after.write_text(
                json.dumps({symbol: "missing export", "/scripts/api.js#api": "object"})
            )
            self.assertEqual(
                changed_members(
                    before,
                    after,
                    {
                        "dialog.ts": [expression],
                        "client.ts": ["host module export /scripts/api.js#api"],
                    },
                    {("dialog.ts", expression): [17]},
                ),
                [
                    {
                        "member": symbol,
                        "control": True,
                        "candidate": False,
                        "controlKind": "function",
                        "consumers": [
                            {
                                "source": "dialog.ts",
                                "lines": [17],
                                "expression": expression,
                            }
                        ],
                    }
                ],
            )

    def test_theme_drill_alters_the_mounted_native_node_in_the_upstream_frontend(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            index = root / "index.html"
            index.write_text("<html><head></head><body>Comfy</body></html>")
            broken, scenario, expected = inject_fault(root, "theme-role")
            self.assertEqual(broken, "deliberate-theme-role")
            self.assertIn("fluent native node", scenario)
            self.assertIn("150ms", expected)
            self.assertIn(
                '.lg-node[data-node-id="1"]{--sc-motion-fast:471ms!important}',
                index.read_text(),
            )
            self.assertTrue(
                index.read_text().endswith("</head><body>Comfy</body></html>")
            )

    def test_frame_drill_outlines_the_frame_buttons_in_the_upstream_frontend(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            index = root / "index.html"
            index.write_text("<html><head></head><body>Comfy</body></html>")
            broken, scenario, expected = inject_fault(root, "frame-look")
            self.assertEqual(broken, "deliberate-frame-outline")
            self.assertIn("Substitute Frame keeps the control look", scenario)
            self.assertIn("Frame look drift in frameButtonsWithVisibleBorder", expected)
            self.assertIn(
                ".sc-orb-actions [data-sc-button]{border-color:#494a50!important}",
                index.read_text(),
            )
            self.assertTrue(
                index.read_text().endswith("</head><body>Comfy</body></html>")
            )

    def test_module_drill_removes_only_the_reviewed_export(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            scripts = root / "scripts"
            scripts.mkdir()
            shim = scripts / "ui.js"
            shim.write_text(
                "export const $el = factory;\nexport const ComfyDialog = dialog;\n"
            )
            broken, scenario, evidence = inject_fault(root, "module-export")
            self.assertEqual(broken, "deliberate-missing-export")
            self.assertIn("installed frontend modules", scenario)
            self.assertIn("/scripts/ui.js#$el", evidence)
            self.assertEqual(
                shim.read_text(),
                "const $el = factory;\nexport const ComfyDialog = dialog;\n",
            )
            with self.assertRaisesRegex(ValueError, "single"):
                inject_fault(root, "module-export")

    def test_native_members_report_the_owner_specific_to_each_receiver(self) -> None:
        inventory = {
            "node.ts": ["host node attachment subgraph", "host node identity id"],
            "canvas.ts": ["host editor canvas subgraph"],
            "connected-input.ts": ["typed host member ComfyInput.type"],
            "socket.ts": [
                "host socket link field link",
                "host socket link field links",
            ],
            "spatial.py": [
                "host protocol SpatialNativeQueue.get_history(self, prompt_id: str)"
            ],
            "group.ts": ["typed host member ComfyGroup.title"],
            "api.ts": ["typed host member ComfyHostApi.fetchApi"],
            "graph.ts": ["host graph hook getLink", "typed host member ComfyGraph.id"],
            "link.ts": ["host link endpoint target_id"],
            "widget-list.ts": ["host node widget list widgets"],
            "widget.ts": [
                "host widget identity name",
                "typed host member ComfyWidget.type",
            ],
            "class.ts": ["host node class type", "host node class class_type"],
            "position.ts": ["host node position pos"],
            "size.ts": ["host node size renderingSize"],
            "serialized.ts": ["typed host member WorkflowNode.pos"],
            "disclosure.ts": ["host widget flag advanced"],
            "field.ts": ["host widget flag hidden"],
            "http.py": ["host server resource app", "host server resource routes"],
            "files.py": ["host user file operation get_request_user_filepath"],
            "button.ts": ["typed host member HTMLButtonElement.hidden"],
            "prompt.ts": ["typed host member SerializedNode.class_type"],
            "ui.ts": ["host UI registry settings"],
            "registry.ts": ["host settings operation addSetting"],
            "workflow.ts": ["typed host member WorkflowStore.settings"],
        }
        sites = {
            (path, entry): [17]
            for path, entries in inventory.items()
            for entry in entries
        }
        for receiver, member, expected in (
            ("node", "subgraph", "node.ts"),
            ("canvas", "subgraph", "canvas.ts"),
            ("input", "type", "connected-input.ts"),
            ("input", "link", "socket.ts"),
            ("queue", "get_history", "spatial.py"),
            ("output", "link", "socket.ts"),
            ("input", "links", "socket.ts"),
            ("output", "links", "socket.ts"),
            ("group", "title", "group.ts"),
            ("api", "fetchApi", "api.ts"),
            ("graph", "getLink", "graph.ts"),
            ("link", "target_id", "link.ts"),
            ("node", "widgets", "widget-list.ts"),
            ("widget", "name", "widget.ts"),
            ("node", "type", "class.ts"),
            ("node", "pos", "position.ts"),
            ("node", "renderingSize", "size.ts"),
            ("node", "class_type", "class.ts"),
            ("widget", "type", "widget.ts"),
            ("widget", "advanced", "disclosure.ts"),
            ("widget", "hidden", "field.ts"),
            ("server", "app", "http.py"),
            ("server", "routes", "http.py"),
            ("userFiles", "get_request_user_filepath", "files.py"),
            ("ui", "settings", "ui.ts"),
            ("settings", "addSetting", "registry.ts"),
            ("workflow", "settings", "workflow.ts"),
            ("node", "id", "node.ts"),
            ("graph", "id", "graph.ts"),
        ):
            with self.subTest(receiver=receiver, member=member):
                evidence = change_sites(receiver, member, inventory, sites)
                self.assertEqual(
                    [(item["source"], item["lines"]) for item in evidence],
                    [(expected, [17])],
                )

    def test_json_assertions_show_exact_fields_from_the_downloaded_playwright_pair(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            case = root / "artifacts" / "case"
            case.mkdir(parents=True)
            before = [
                {"name": "Save", "box": [32, 32]},
                {"name": "Previous scroll step"},
            ]
            after = [{"name": "Save", "box": [32, 18]}]
            for side, data in (("expected", before), ("actual", after)):
                (case / f"form-{side}.json").write_text(json.dumps(data))
            actual = {
                "name": "form-actual.json",
                "path": "Z:/runner/artifacts/case/form-actual.json",
            }
            # The reporter lists the runner's checkout for the expectation. The copied pair is portable.
            expected = {
                "name": "form-expected.json",
                "path": "Z:/checkout/reference-images/chromium/form.json",
            }
            message = "Snapshot: form.json\n-  },\n-  {"
            entry = {
                "status": "failed",
                "errors": [{"message": message}],
                "attachments": [actual, expected],
            }
            spec = {
                "title": "form",
                "file": "form.live.ts",
                "line": 20,
                "tests": [{"projectName": "chromium", "results": [entry]}],
            }
            report = root / "checks.json"
            report.write_text(json.dumps({"suites": [{"specs": [spec]}]}))

            def observed() -> Check:
                return checks(report)["form", "chromium"]

            check = observed()
            self.assertIn("/0/box/1 32 → 18", check.assertions[0][1])
            self.assertIn(
                '/1 {"name": "Previous scroll step"} → <absent>', check.assertions[0][1]
            )
            self.assertEqual(observed_difference(check.error), check.assertions[0][1])
            (case / "form-expected.json").unlink()
            self.assertNotIn("32 → 18", observed().assertions[0][1])
            (root / "form-actual.json").write_text(json.dumps(after))
            (root / "form-expected.json").write_text(json.dumps(before))
            actual["path"] = "Z:/runner/artifacts/../form-actual.json"
            report.write_text(json.dumps({"suites": [{"specs": [spec]}]}))
            self.assertNotIn("32 → 18", observed().assertions[0][1])

    def test_native_request_timeouts_name_the_endpoint_across_ephemeral_ports(
        self,
    ) -> None:
        for port in (64593, 5043):
            message = (
                "TimeoutError: apiRequestContext.post: Timeout 12000ms exceeded.\nCall log:\n"
                f" - → POST http://127.0.0.1:{port}/upload/image\n - user-agent: Playwright"
            )
            self.assertEqual(
                observed_difference(message),
                "POST /upload/image timed out after 12000 ms",
            )

    def test_missing_element_names_both_expectation_and_selector(self) -> None:
        message = (
            "Locator: locator('#toolbar')\nExpected: 44px\nError: element(s) not found"
        )
        self.assertEqual(
            observed_difference(message),
            "Expected: 44px Observed: no element matched locator('#toolbar')",
        )

    def test_fixed_component_comparison_counts_repeated_assertions_at_their_source(
        self,
    ):
        from report import matched_host_changes

        location = "registration.live.ts:19"
        error = "Timeout waiting for registration"
        repeated = Check(
            "Registration", "firefox", "registration.live.ts", 12, error, (), ()
        )
        old = replace(repeated, assertions=((location, error), (location, error)))
        new = replace(repeated, assertions=((location, error),))
        key = ("Registration", "firefox")
        lines = matched_host_changes(
            [
                ({"name": "release", "core": "a", "frontend": "1"}, {key: old}),
                ({"name": "latest", "core": "a", "frontend": "2"}, {key: new}),
            ]
        )
        self.assertIn(
            "2 → 1 occurrences at `registration.live.ts:19` — Timeout waiting for registration",
            "\n".join(lines),
        )

    def test_fixed_component_comparison_distinguishes_measured_drift_and_missing_evidence(
        self,
    ) -> None:
        """Localize observed differences between two frontends installed on the same core."""
        from report import matched_host_changes

        sample = Check(
            "Card width",
            "chromium",
            "card.live.ts",
            42,
            "",
            (),
            (),
            host_states=({"width": 44},),
        )
        unknown = replace(sample, name="Dialog", valid_measurements=False)
        old = {("Card width", "chromium"): sample, ("Dialog", "chromium"): unknown}
        new = {
            **old,
            ("Card width", "chromium"): replace(sample, host_states=({"width": 52},)),
        }
        lines = matched_host_changes(
            [
                ({"name": "release", "core": "a", "frontend": "1"}, old),
                ({"name": "unrelated", "core": "b", "frontend": "3"}, old),
                ({"name": "standalone-frontend", "core": "a", "frontend": "2"}, new),
            ]
        )
        message = "\n".join(lines)
        self.assertIn("Same core a", message)
        self.assertIn("1 comparable scenarios, 1 changed, 1 unverified", message)
        self.assertIn("44", message)
        self.assertIn("52", message)
        self.assertIn("card.live.ts:42", message)
        self.assertNotIn("unrelated", message)

    def test_snapshot_line_endings_identify_the_checkout_and_keep_numeric_differences(
        self,
    ) -> None:
        """Require equal bytes after LF normalization before assigning a reference format failure."""
        from host_state import REFERENCE_LINE_ENDINGS, json_snapshot_summaries
        from report import outcome_comparison

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "artifacts" / "geometry"
            folder.mkdir(parents=True)
            actual = folder / "sockets-actual.json"
            expected = folder / "sockets-expected.json"
            expected.write_bytes(b'{\r\n  "x": 112\r\n}')
            actual.write_bytes(b'{\n  "x": 112\n}')
            attachments = [{"path": str(actual)}]
            message = json_snapshot_summaries(root, attachments)["sockets.json"]
            self.assertEqual(message, REFERENCE_LINE_ENDINGS)
            failed = Check(
                "Geometry",
                "chromium",
                "sockets.ts",
                4,
                "Snapshot mismatch",
                (),
                (("sockets.ts:4", message),),
            )
            self.assertEqual(failed.installed_assertion, "Unverified")
            self.assertEqual(
                outcome_comparison("release", failed, None),
                "Reference file line endings differ",
            )
            actual.write_bytes(b'{\n  "x": 114\n}')
            observed = json_snapshot_summaries(root, attachments)["sockets.json"]
            self.assertIn("112", observed)
            self.assertIn("114", observed)
            self.assertNotEqual(observed, message)
            self.assertFalse(
                replace(
                    failed,
                    assertions=((*failed.assertions, ("sockets.ts:5", observed))),
                ).reference_format_failure
            )

    def test_changed_count_identifies_which_mounted_surface_was_measured(self) -> None:
        """Keep the editor and its parent selector with zero-versus-two evidence in the alert."""
        locator = (
            "locator('.sugarcubes-workflow-masonry').locator('.cm-content:visible')"
        )
        message = f"Locator:  {locator}\nExpected: 2\nReceived: 0\nTimeout: 12000ms"
        self.assertEqual(
            observed_difference(message), f"Expected: 2 Received: 0 on {locator}"
        )

    def test_screenshot_summary_reports_inclusive_coordinates_and_preserves_old_artifacts(
        self,
    ) -> None:
        """Only attribute geometry measured inside the dimensions of the recorded image."""
        from host_state import screenshot_regions

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            part = root / "artifacts" / "case"
            part.mkdir(parents=True)
            attachments = [{"path": "Z:/host/artifacts/case/card-diff.png"}]
            receipt = part / "card-diff.json"
            self.assertEqual(screenshot_regions(root, attachments), {})
            data = {"bounds": [1, 2, 4, 6], "highlightPixels": 4, "diffSize": [10, 12]}
            receipt.write_text(json.dumps(data))
            self.assertIn(
                "x=1..3, y=2..5", screenshot_regions(root, attachments)["card.png"]
            )
            receipt.write_text(json.dumps({**data, "bounds": [1, 2, 14, 6]}))
            self.assertEqual(screenshot_regions(root, attachments), {})

    def test_click_timeout_names_the_blocker_and_the_button_that_was_visible(
        self,
    ) -> None:
        """Expose hit testing failures even when the locator resolved successfully."""
        message = "\n".join(
            [
                "TimeoutError: locator.click: Timeout 12000ms exceeded.",
                "  - waiting for getByTestId('queue-overlay-toggle')",
                '  - locator resolved to <button data-testid="queue-overlay-toggle">',
                '  - <div class="opening"></div> intercepts pointer events',
                '  - <span class="sc-generation-queue-slot"></span> from <header class="sc-substitute-frame">…</header> subtree intercepts pointer events',
            ]
        )
        self.assertEqual(
            observed_difference(message),
            "click on getByTestId('queue-overlay-toggle') timed out after 12000 ms. Pointer intercepted by "
            + '<span class="sc-generation-queue-slot"></span>',
        )

    def test_visible_field_differences_report_expected_and_observed_spelling(
        self,
    ) -> None:
        """Keep literal user-facing labels when polling reports a timeout after its value diff."""
        error = 'EmptyImage must show all four authored fields\n- Expected  - 1\n+ Received  + 1\n-   "Color",\n+   "color",\n- Timeout 12000ms exceeded'
        self.assertEqual(observed_difference(error), '-   "Color", +   "color",')
        self.assertEqual(
            observed_difference(
                '- Expected  - 2\n+ Received  + 2\n-   "last",\n-   "middle",\n+   "middle",\n+   "last",'
            ),
            '-   "last", +   "middle",',
        )
        self.assertEqual(
            observed_difference(error.replace('+   "color",\n', "")), '-   "Color",'
        )


class AssertionMeasurements(unittest.TestCase):
    def test_layout_summary_keeps_each_changed_dimension(self):
        message = (
            "- Expected  - 2\n+ Received  + 2\n"
            '-   "radius": "8px",\n+   "radius": "12px",\n'
            '-   "width": 253,\n+   "width": 244,'
        )
        self.assertEqual(
            observed_difference(message), 'radius: "8px" → "12px" · width: 253 → 244'
        )


class IssueLifecycle(unittest.TestCase):
    """Drive the GitHub CLI boundary while observing the actual issue body and incident identity."""

    def test_notification_names_new_measured_divergence_and_its_replay(self) -> None:
        """An existing failure remains visible while the changed field reaches subscribers."""
        prior = (
            "### Checks that diverged from the control\n- **Old failure** — unchanged."
        )
        change = "- **Rollback** — candidate (chromium). /0/exactRollback true → false (case.ts:7)"
        report = (
            "[Run and failure artifacts](run-link)\n"
            + prior
            + "\n### Measured changes in checks that failed on both hosts\n"
            + change
        )
        messages: list[str] = []

        def capture(*args: str) -> str:
            if args[:2] == ("issue", "comment"):
                messages.append(Path(args[-1]).read_text(encoding="utf-8"))
            return ""

        rule = {
            "id": "rollback",
            "test": "Rollback",
            "assumption": "Restore prior metadata.",
            "repair": "Inspect the native setter.",
            "owners": ["graph/Extra.ts"],
        }
        with (
            patch("issue_alert.gh", capture),
            patch("issue_alert.load_contracts", return_value=[rule]),
        ):
            notify_issue_change("test/repo", 7, "changed", report, prior)
        self.assertEqual(len(messages), 1)
        self.assertIn(change, messages[0])
        self.assertIn("[Run and failure artifacts](run-link)", messages[0])
        self.assertNotIn("Old failure", messages[0])
        self.assertIn("Restore prior metadata.", messages[0])
        self.assertIn("Inspect the native setter.", messages[0])
        self.assertIn("Sugar/graph/Extra.ts", messages[0])

    def test_changed_secondary_capability_reaches_the_issue_comment(self) -> None:
        """Keep later source changes visible when the browser result and first example match."""
        first = "### Upstream changes requiring source review\n- **first** — unchanged"
        header = "## Chromium\n### stable · ComfyUI `abc` · frontend `1`\n"
        old = first + "\n" + header + "- Core `first`: `old` → `new`.\n"
        change = "- Core `second`: `absent` → `self`. Inspect `server.py:42`. Consumers `Sugar/reader.py`."
        messages = []

        def capture(*args: str) -> str:
            if args[:2] == ("issue", "comment"):
                messages.append(Path(args[-1]).read_text(encoding="utf-8"))
            return ""

        with patch("issue_alert.gh", capture):
            notify_issue_change("fixture/repo", 1, "new", old + change, old)
        self.assertEqual(len(messages), 1)
        self.assertIn("**Chromium stable** — Core `second`", messages[0])
        self.assertIn("server.py:42", messages[0])
        self.assertNotIn("Core `first`", messages[0])

    def test_create_repeat_change_and_recover(self) -> None:
        """Notify once per new incident state and close a recovered incident."""
        issues: list[dict[str, object]] = []
        events: list[str] = []

        comments: list[str] = []
        fail_edit = False
        fail_comment = False

        def github(*args: str) -> str:
            if args[:2] == ("api", "--paginate") and "issues?state=open" in args[2]:
                return "\n".join(json.dumps(issue) for issue in issues)
            if args[:2] == ("issue", "create"):
                issues.append(
                    {
                        "number": 17,
                        "author": {"login": "github-actions[bot]"},
                        "title": args[args.index("--title") + 1],
                        "body": Path(args[-1]).read_text(encoding="utf-8"),
                    }
                )
                events.append("create")
            elif args[:2] == ("api", "--paginate"):
                return "\n".join(comments)
            elif args[:2] == ("issue", "comment"):
                if fail_comment:
                    raise RuntimeError("comment unavailable")
                comments.append(
                    Path(args[-1]).read_text(encoding="utf-8").splitlines()[0]
                )
                events.append("comment")
            elif args[0] == "api":
                if fail_edit:
                    raise RuntimeError("edit unavailable")
                issues[0]["body"] = Path(args[-1].removeprefix("body=@")).read_text(
                    encoding="utf-8"
                )
                events.append("edit")
            else:
                events.append(args[1])
            return ""

        first = (
            MARKER
            + "\n### candidate · ComfyUI `old` · frontend `1`\n**New divergence · toolbar**\nExpected: 44px\nReceived: 52px"
        )
        changed = first.replace("52px", "60px")
        with patch("issue_alert.gh", github):
            publish(first, True, "test/repo")
            publish(first, True, "test/repo")
            publish(first.replace("`old`", "`next`"), True, "test/repo")
            fail_comment = True
            with self.assertRaisesRegex(RuntimeError, "comment unavailable"):
                publish(changed, True, "test/repo")
            fail_comment, fail_edit = False, True
            with self.assertRaisesRegex(RuntimeError, "edit unavailable"):
                publish(changed, True, "test/repo")
            fail_edit = False
            publish(changed, True, "test/repo")
            member = (
                changed
                + "\n- Native member `graph._links` (chromium): present → absent."
            )
            publish(member, True, "test/repo")
            publish(member.replace("graph._links", "graph.links"), True, "test/repo")
            publish(
                MARKER + "\n### candidate\n2 of 2 checks passed.", False, "test/repo"
            )
        self.assertEqual(
            events,
            [
                "create",
                "edit",
                "comment",
                "edit",
                "comment",
                "edit",
                "comment",
                "edit",
                "edit",
                "close",
            ],
        )


class ReleaseDiscovery(unittest.TestCase):
    """Select distinct recent stable releases and independently updated host components."""

    def test_discovery_orders_published_releases_and_avoids_redundant_pairs(
        self,
    ) -> None:
        """A draft or prerelease must never displace an installed stable ComfyUI release."""
        releases = [
            {
                "tag_name": f"v0.{n}.0",
                "published_at": str(n),
                "draft": n == 5,
                "prerelease": n == 4,
            }
            for n in (2, 0, 5, 3, 1, 4)
        ]

        def lane(ref: str, name: str) -> dict[str, str]:
            return {
                "name": name,
                "core": "v0.3.0" if ref == "HEAD" else ref,
                "frontend": "1.2.3",
            }

        def response(url: str) -> object:
            return releases if url.startswith(CORE) else {"info": {"version": "1.2.4"}}

        with (
            patch("releases.fetch", side_effect=response),
            patch("releases.core_lane", side_effect=lane),
        ):
            matrix = resolve()
        self.assertEqual(
            [entry["name"] for entry in matrix],
            ["control", "v0.3.0", "v0.2.0", "v0.1.0", "standalone-frontend"],
        )
        self.assertEqual(
            matrix[-1],
            {"name": "standalone-frontend", "core": "v0.3.0", "frontend": "1.2.4"},
        )

    def test_each_host_runs_its_own_share_of_a_selection(self) -> None:
        """A host runs what select_proof assigns it, in the browsers its share needs."""
        lanes = [
            {"name": "control", **json.loads(CONTROL.read_text(encoding="utf-8"))},
            {"name": "v0.3.0", "core": "v0.3.0", "frontend": "1.2.3"},
            {"name": "v0.2.0", "core": "v0.2.0", "frontend": "1.2.3"},
            {"name": "v0.1.0", "core": "v0.1.0", "frontend": "1.2.3"},
            {"name": "standalone-frontend", "core": "v0.3.0", "frontend": "1.2.4"},
        ]
        rules = load_contracts()
        tagged = load_browser_scenarios(SUPPORT)
        dependent = next(r for r in rules if any(r["test"] in t for t in tagged))
        independent = next(r for r in rules if not any(r["test"] in t for t in tagged))
        selection = {
            "host_proof": "required",
            "browsers": ["chromium", "firefox"],
            "selected_contracts": {
                r["id"]: r["test"] for r in (dependent, independent)
            },
            "hosts": {"v0.2.0@1.2.3": [], "v0.1.0@1.2.3": [independent["id"]]},
        }
        plan = plan_matrix(lanes, selection)
        # The control and the hosts the register does not know, v0.3.0 and the standalone
        # frontend, run everything; v0.2.0 runs nothing and v0.1.0 only a browser-independent
        # contract.
        self.assertEqual(
            [lane["name"] for lane in plan["include"]],
            ["control", "v0.3.0", "v0.1.0", "standalone-frontend"],
        )
        self.assertEqual(
            {
                r["id"]
                for r in lane_contracts(plan, "standalone-frontend", "firefox") or []
            },
            {dependent["id"], independent["id"]},
        )
        # Once recorded, the standalone frontend runs the share its record assigns it.
        recorded = {**selection, "hosts": {**selection["hosts"], "v0.3.0@1.2.4": []}}
        self.assertEqual(
            [lane["name"] for lane in plan_matrix(lanes, recorded)["include"]],
            ["control", "v0.3.0", "v0.1.0"],
        )
        self.assertEqual(sorted(plan["partitions"]["v0.1.0"]), ["chromium"])
        self.assertEqual(
            [r["id"] for r in lane_contracts(plan, "v0.1.0", "chromium") or []],
            [independent["id"]],
        )
        self.assertEqual(
            {r["id"] for r in lane_contracts(plan, "v0.3.0", "firefox") or []},
            {dependent["id"], independent["id"]},
        )
        self.assertIsNone(lane_contracts(plan, "v0.2.0", "chromium"))
        # A selection that needs no host proof schedules no host; its plan is scoped, which is
        # what keeps the run from reusing kept evidence or marking anything as proven.
        nothing = {**selection, "host_proof": "none", "selected_contracts": None}
        empty = plan_matrix(lanes, nothing)
        self.assertEqual((empty["include"], empty["partitions"]), ([], {}))
        self.assertIn("selected_contracts", empty)
        with self.assertRaisesRegex(ValueError, "Unknown host proof"):
            plan_matrix(lanes, {**selection, "host_proof": "maybe"})
        full = plan_matrix(lanes, None)
        self.assertEqual(full["include"], lanes)
        self.assertNotIn("shares", full)
        self.assertEqual(
            {count for lane in full["partitions"].values() for count in lane.values()},
            {SHARD_COUNT},
        )


def states(*observations):
    """Attach raw host readings in their scenario order."""
    return [
        {
            "name": "measured-host-state",
            "body": base64.b64encode(json.dumps(value).encode()).decode(),
        }
        for value in observations
    ]


class Qualification(unittest.TestCase):
    """Exercise green, broken and incomplete comparisons using actual reporter-format files."""

    def test_renderer_issue_identifies_the_component_and_missing_shipped_helper(
        self,
    ) -> None:
        scenario = "projected cards can acquire the real native component and its matching Vue runtime"
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            matrix = {
                "include": [
                    {"name": lane, "core": "abc", "frontend": "1"}
                    for lane in ("control", "new")
                ]
            }
            asset = "artifacts/renderer/attachments/native-module-discovery-copy.json"
            for lane in matrix["include"]:
                directory = root / lane["name"]
                directory.mkdir()
                (directory / "versions.json").write_text(json.dumps(lane))
                (directory / "upstream.json").write_text('{"core":{},"frontend":{}}')
                (directory / "comfy.log").write_text("")
                result = {"status": "passed", "attachments": []}
                if lane["name"] == "new":
                    result.update(
                        status="failed",
                        error={"message": "missing capabilities"},
                        attachments=[
                            {
                                "name": "native-module-discovery",
                                "path": "C:/run/" + asset,
                            }
                        ],
                    )
                    (directory / "renderer-module-review.json").write_text(
                        json.dumps(
                            {
                                asset: {
                                    "visitedCount": 128,
                                    "javascriptFiles": 1128,
                                    "componentExports": {
                                        "/assets/GraphView.js": "native component export found"
                                    },
                                    "markers": {
                                        "extractVueNodeData": {
                                            "shipped": [],
                                            "outsideTraversal": [],
                                        },
                                        "optional": {
                                            "shipped": ["/lazy.js"],
                                            "outsideTraversal": ["/lazy.js"],
                                        },
                                    },
                                }
                            }
                        )
                    )
                (directory / "checks.json").write_text(
                    json.dumps(
                        {
                            "suites": [
                                {
                                    "specs": [
                                        {
                                            "title": scenario,
                                            "file": "native-host.live.ts",
                                            "line": 70,
                                            "tests": [
                                                {
                                                    "projectName": "chromium",
                                                    "results": [result],
                                                }
                                            ],
                                        }
                                    ]
                                }
                            ]
                        }
                    )
                )
            body, failed, _ = summarize(matrix, root, "test-run")
            self.assertTrue(failed)
            for value in (
                "visited 128 modules",
                "1128 JavaScript files",
                "/assets/GraphView.js",
                "No shipped JavaScript file contains the literal `extractVueNodeData`",
                "/lazy.js",
                "ComfyRuntimeModuleLoader.ts",
            ):
                self.assertIn(value, body)

    def test_console_error_alerts_on_passing_scenario_with_its_source_and_intended_behavior(
        self,
    ) -> None:
        title = "opening a masonry Cube suspends root presentation and Back restores the same native workflow"
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            matrix = {
                "include": [
                    {"name": name, "core": "abc", "frontend": "test"}
                    for name in ("control", "new")
                ]
            }
            for lane in matrix["include"]:
                directory = root / lane["name"]
                directory.mkdir()
                (directory / "versions.json").write_text(json.dumps(lane))
                (directory / "upstream.json").write_text('{"core":{},"frontend":{}}')
                (directory / "comfy.log").touch()

            def record(
                lane: str,
                events: list[dict[str, object]],
                status: str = "passed",
                error: str = "",
                declared: tuple[str, ...] = (),
            ) -> None:
                attachment = {
                    "name": "browser-errors",
                    "body": base64.b64encode(json.dumps(events).encode()).decode(),
                }
                annotations = [
                    {"type": "expected-browser-error", "description": fragment}
                    for fragment in declared
                ]
                result = {
                    "status": status,
                    "errors": [{"message": error}],
                    "attachments": [
                        attachment,
                        *states(
                            {"graph": {"root": 1}, "breadcrumbs": "root"},
                            {"enteredCube": {"id": "cube"}},
                            {"returnedToRoot": {"root": 1}},
                        ),
                    ],
                    "annotations": annotations,
                }
                spec = {
                    "file": "editor-navigation.live.ts",
                    "line": 24,
                    "title": title,
                    "tests": [
                        {
                            "projectName": "chromium",
                            "annotations": annotations,
                            "results": [result],
                        }
                    ],
                }
                (root / lane / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]})
                )

            emitter = "http://localhost:4901/extensions/SugarCubes/comfyui/ui/surface/CubeSurfacePresenter.js"
            event = {
                "kind": "console",
                "message": "SugarCubes failed to mount a Cube node surface: discovery stopped. JSHandle@object",
                "url": emitter,
                "lineNumber": 386,
            }
            record("control", [])
            record("new", [event, event])
            body, failed, complete = summarize(matrix, root, "run")
            self.assertTrue(failed and complete)
            self.assertIn("New SugarCubes browser errors", body)
            evidence = json.loads((root / "new/browser-errors.json").read_text())
            self.assertEqual(len(evidence), 1)
            self.assertEqual(
                evidence[0]["authoredSource"],
                "Sugar/frontend/comfyui/ui/surface/CubeSurfacePresenter.ts",
            )
            self.assertIn("Swatch", evidence[0]["intendedBehavior"])
            self.assertIn("CubeSurfacePresenter.js:387", body)
            record("control", [{**event, "url": emitter.replace("4901", "4825")}])
            self.assertEqual(summarize(matrix, root, "run")[1:], (False, True))
            record("control", [])
            record("new", [event], "timedOut", 'Timed out while setting up "loaded"')
            body, failed, complete = summarize(matrix, root, "run")
            self.assertTrue(failed and not complete)
            self.assertNotIn("New SugarCubes browser errors", body)
            self.assertIn("discovery stopped", body)
            record("new", [])
            self.assertEqual(summarize(matrix, root, "run")[1:], (False, True))
            self.assertFalse((root / "new/browser-errors.json").exists())
            # Taking the browser offline fails whichever pack asset loads then, on some hosts only.
            offline = {
                "kind": "console",
                "message": "Failed to load resource: net::ERR_INTERNET_DISCONNECTED",
                "url": "http://localhost:4901/extensions/SugarCubes/icons/seed/locked.svg",
            }
            record("control", [], declared=("net::ERR_INTERNET_DISCONNECTED",))
            record("new", [offline], declared=("net::ERR_INTERNET_DISCONNECTED",))
            body, failed, complete = summarize(matrix, root, "run")
            self.assertEqual((failed, complete), (False, True))
            self.assertNotIn("New SugarCubes browser errors", body)
            record(
                "new", [offline, event], declared=("net::ERR_INTERNET_DISCONNECTED",)
            )
            body, failed, _ = summarize(matrix, root, "run")
            self.assertTrue(failed)
            self.assertIn("discovery stopped", body)
            self.assertNotIn("ERR_INTERNET_DISCONNECTED", body)

    def test_callable_regression_names_the_registry_owner_location_and_historical_cases(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            matrix: dict[str, list[dict[str, str]]] = {"include": []}
            owner = "frontend/comfyui/ui/core/ComfyUiSettings.ts"
            title = "live host members consumed by SugarCubes remain reachable on the representative graph"
            for lane, kind in (("control", "callable"), ("new", "object")):
                directory = root / lane
                artifacts = directory / "artifacts"
                artifacts.mkdir(parents=True)
                versions = {"name": lane, "core": lane, "frontend": "test"}
                matrix["include"].append(versions)
                (directory / "versions.json").write_text(json.dumps(versions))
                (directory / "comfy.log").touch()
                (directory / "upstream.json").write_text('{"core":{},"frontend":{}}')
                snapshot = artifacts / "native-members-actual.json"
                snapshot.write_text(json.dumps({"settings": {"getSettingValue": kind}}))
                test = {
                    "projectName": "chromium",
                    "results": [
                        {
                            "status": "failed",
                            "errors": [{"message": "Snapshot differs"}],
                            "attachments": [{"path": str(snapshot)}],
                        }
                    ],
                }
                spec = {
                    "title": title,
                    "file": "host-members.live.ts",
                    "line": 91,
                    "tests": [test],
                }
                (directory / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]})
                )
            (root / "control/touch-points.json").write_text(
                json.dumps(
                    [
                        {
                            "path": owner,
                            "kind": "host settings operation",
                            "assumption": "getSettingValue",
                            "line": 82,
                        }
                    ]
                )
            )
            body, failed, _ = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertIn("callable → object", body)
            self.assertIn(owner + ":82", body)
            self.assertIn("Captured writers survive later replacements", body)
            changes = json.loads((root / "new/native-member-changes.json").read_bytes())
            [repair] = changes["chromium"][0]["repairs"]
            self.assertEqual(repair["owner"], owner)
            self.assertTrue(
                any("cube_stack_preferences" in case for case in repair["fixtures"])
            )

    def test_scoped_pr_requires_every_variant_and_upstream_requires_every_contract(
        self,
    ) -> None:
        """A complete PR receipt can still be incomplete for the scheduled upstream monitor."""
        rules = [
            {"id": "modes", "test": "mounted card", "case_prefixes": ["legacy", "vue"]},
            {"id": "queue", "test": "saved output"},
        ]
        selection = {"selected_contracts": {"modes": "mounted card"}}
        chosen = required_contracts(selection, rules)
        outcomes = {
            (name, "chromium"): Check(name, "chromium", "card.live.ts", 1, "", (), ())
            for name in ("legacy mounted card", "vue mounted card")
        }
        verify_contract_cases(chosen, outcomes, ("chromium",))
        with self.assertRaisesRegex(ValueError, "queue"):
            verify_contract_cases(
                required_contracts({}, rules), outcomes, ("chromium",)
            )
        del outcomes["vue mounted card", "chromium"]
        with self.assertRaisesRegex(ValueError, "modes vue"):
            verify_contract_cases(chosen, outcomes, ("chromium",))
        for invalid in ({}, {"unknown": "mounted card"}, {"modes": "renamed"}):
            with self.assertRaises(ValueError):
                required_contracts({"selected_contracts": invalid}, rules)

    def test_full_qualification_requires_each_named_case_in_each_browser(self) -> None:
        contract = {
            "id": "renderers",
            "test": "card survives",
            "case_prefixes": ["fluent", "gimp"],
        }
        outcomes = {}
        for style in contract["case_prefixes"]:
            for browser in ("chromium", "firefox"):
                name = style + " card survives"
                outcomes[name, browser] = Check(
                    name, browser, "renderers.live.ts", 1, "", (), ()
                )
        verify_contract_cases([contract], outcomes)
        with self.assertRaisesRegex(ValueError, "Unexpected real-host project"):
            verify_contract_cases(
                [contract],
                {
                    **outcomes,
                    ("gimp card survives", "other"): outcomes[
                        "gimp card survives", "firefox"
                    ],
                },
            )
        with self.assertRaisesRegex(ValueError, "Undeclared real-host cases"):
            verify_contract_cases(
                [contract],
                {
                    **outcomes,
                    ("other card survives", "chromium"): outcomes[
                        "gimp card survives", "chromium"
                    ],
                },
            )
        del outcomes["gimp card survives", "firefox"]
        with patch("report.runs_in", return_value=True):
            with self.assertRaisesRegex(ValueError, "gimp card survives .*firefox"):
                verify_contract_cases([contract], outcomes)
        # Firefox owes no proof for a scenario that reaches no browser-engine surface.
        verify_contract_cases([contract], outcomes)
        del outcomes["gimp card survives", "chromium"]
        with self.assertRaisesRegex(ValueError, "renderers gimp"):
            verify_contract_cases([contract], outcomes)

    def test_a_firefox_lane_owes_only_the_browser_dependent_cases(self) -> None:
        contracts = [
            {
                "id": "renderers",
                "test": "card survives",
                "case_prefixes": ["fluent", "gimp"],
            },
            {"id": "restore", "test": "reloading restores inputs"},
        ]
        tagged = {"fluent card survives"}
        outcomes = {
            ("fluent card survives", "firefox"): Check(
                "fluent card survives", "firefox", "renderers.live.ts", 1, "", (), ()
            )
        }
        with patch("contract_cases.load_browser_scenarios", return_value=tagged):
            # Neither the untagged gimp case nor the untagged restore scenario runs in Firefox.
            verify_contract_cases(contracts, outcomes, ("firefox",))
            with self.assertRaisesRegex(ValueError, "renderers fluent"):
                verify_contract_cases(contracts, {}, ("firefox",))
            # Chromium runs every scenario, so its lane still owes each case.
            with self.assertRaisesRegex(
                ValueError, "Missing or ambiguous real-host case"
            ):
                verify_contract_cases(contracts, {}, ("chromium",))

    def test_route_drill_preserves_unprefixed_handlers_and_other_methods(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            core = Path(temp)
            server = core / "server.py"
            server.write_text(
                '    api_routes.route(route.method, "/api" + route.path)(route.handler, **route.kwargs)\n'
                "    self.app.add_routes(self.routes)\n"
            )
            hide_api_alias(core, "GET", "/sugarcubes/identity_policy")
            changed = server.read_text()
            self.assertIn(
                'route.method == "GET" and route.path == "/sugarcubes/identity_policy"',
                changed,
            )
            self.assertIn('else "/api" + route.path', changed)
            self.assertIn("self.app.add_routes(self.routes)", changed)
            with self.assertRaises(ValueError):
                hide_api_alias(core, "GET", "/sugarcubes/identity_policy")

    def test_native_keyword_drill_changes_only_the_callers_keyword(self) -> None:
        """The upstream method still executes with the replacement keyword."""
        with tempfile.TemporaryDirectory() as tmp:
            core = Path(tmp)
            (core / "app").mkdir()
            path = core / "app/user_manager.py"
            path.write_text(
                'class UserManager:\n    def get_request_user_filepath(self, request, file, type="userdata", create_dir=True):\n        return create_dir\n'
            )
            rename_native_user_file_keyword(core)
            namespace: dict = {}
            exec(compile(path.read_text(), str(path), "exec"), namespace)
            resolve = namespace["UserManager"]().get_request_user_filepath
            self.assertFalse(resolve(None, "path", make_dir=False))
            with self.assertRaisesRegex(TypeError, "create_dir"):
                resolve(None, "path", create_dir=False)
            with self.assertRaisesRegex(ValueError, "pinned"):
                rename_native_user_file_keyword(core)

    def test_qualification_requires_every_recorded_editor_release(self) -> None:
        from contract_cases import SUPPORT, case_prefixes

        contract = {
            "id": "recorded-editor-presentation",
            "test": "recorded editor presentation survives Comfy startup",
            "recorded_profile_directory": "integrations/shared/conformance/profiles",
        }
        profiles = SUPPORT.parents[2] / contract["recorded_profile_directory"]
        names = [f"{p.parent.name} {p.stem}" for p in sorted(profiles.glob("*/*.json"))]
        self.assertIn("substitute 0.1.0", names)
        self.assertEqual(case_prefixes(contract), names)
        outcomes = {}
        for prefix in names:
            title = prefix + " " + contract["test"]
            outcomes[title, "chromium"] = Check(
                title, "chromium", "editor-panel.live.ts", 1, "", (), ()
            )
        verify_contract_cases([contract], outcomes, browsers=("chromium",))
        del outcomes[names[0] + " " + contract["test"], "chromium"]
        with self.assertRaisesRegex(ValueError, "Missing or ambiguous real-host case"):
            verify_contract_cases([contract], outcomes, browsers=("chromium",))

    def test_python_call_form_qualification_requires_each_native_signature(
        self,
    ) -> None:
        """Dropping one form must leave the run incomplete even if other methods pass."""
        support = (
            Path(__file__).resolve().parents[2] / "Sugar/tests/comfy_contract/support"
        )
        contract = {
            "id": "native-python-call-forms",
            "test": "accepts native call",
            "case_prefix_source": "backend-call-forms.json",
        }
        names = [
            form["case"] + " accepts native call"
            for form in json.loads(
                (support / contract["case_prefix_source"]).read_bytes()
            )
        ]
        outcomes = {
            (name, browser): Check(
                name, browser, "backend-shapes.live.ts", 1, "", (), ()
            )
            for name in names
            for browser in ("chromium", "firefox")
        }
        verify_contract_cases([contract], outcomes)
        del outcomes[names[-1], "chromium"]
        with self.assertRaisesRegex(ValueError, "Missing real-host proof.*chromium"):
            verify_contract_cases([contract], outcomes)

    def test_theme_snapshot_alert_uses_the_portable_reference_and_provider_lines(
        self,
    ) -> None:
        """A changed role remains diagnosable even if the control has exactly the same failure."""
        title = (
            "fluent native node survives Nodes 2.0 to 1.0 and back with authored values"
        )
        provider = "frontend/comfyui/ui/surface/appearance/FluentThemeTokens.ts"
        role = "--sc-control-radius"
        reference = (
            Path(__file__).resolve().parents[2]
            / "Sugar/tests/comfy_contract/support/reference-images/chromium/fluent-native-theme.json"
        )
        native = json.loads(reference.read_bytes())
        matrix = {
            "include": [
                {"name": name, "core": name, "frontend": "test"}
                for name in ("control", "next")
            ]
        }
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for lane in matrix["include"]:
                directory = root / lane["name"]
                raw = (
                    directory / "artifacts" / "case" / "fluent-native-theme-actual.json"
                )
                raw.parent.mkdir(parents=True)
                raw.write_text(json.dumps({**native, role: "123px"}))
                (directory / "versions.json").write_text(json.dumps(lane))
                (directory / "upstream.json").write_text('{"core":{},"frontend":{}}')
                (directory / "comfy.log").touch()
                result = {
                    "status": "failed",
                    "attachments": [{"name": "actual", "path": str(raw)}],
                }
                spec = {
                    "title": title,
                    "file": "renderers.live.ts",
                    "line": 50,
                    "tests": [{"projectName": "chromium", "results": [result]}],
                }
                (directory / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]})
                )
            (root / "control/touch-points.json").write_text(
                json.dumps(
                    [
                        {
                            "path": provider,
                            "kind": "product theme role",
                            "assumption": role,
                            "line": 42,
                        }
                    ]
                )
            )
            body, failed, _ = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertIn("123px", body)
            for name in ("control", "next"):
                artifact = root / name / "theme-role-changes.json"
                [change] = json.loads(artifact.read_bytes())
                self.assertEqual(
                    (change["role"], change["expected"], change["actual"]),
                    (role, native[role], "123px"),
                )
                self.assertEqual(change["providerLocations"], [provider + ":42"])
                self.assertTrue(
                    change["reference"].endswith("chromium/fluent-native-theme.json")
                )
                (root / name / change["measurement"]).write_text(json.dumps(native))
            summarize(matrix, root, "test-url")
            self.assertFalse((root / "next/theme-role-changes.json").exists())

    def test_remounted_theme_evidence_reports_matching_css_and_keeps_missing_sheets(
        self,
    ) -> None:
        """A remount-only change names its actual rule even when the first card matched the reference."""
        from presentation import theme_snapshot_changes

        role = "--sc-motion-fast"
        refs = (
            Path(__file__).resolve().parents[2]
            / "Sugar/tests/comfy_contract/support/reference-images"
        )
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            name = "theme-role-evidence-remounted-abc123.json"
            css = {
                "sheet": "/style.css",
                "rule": "4.1",
                "selector": ".lg-node",
                "matches": [0],
                "value": "471ms",
                "priority": "important",
                "conditions": ["@media screen"],
            }
            (root / name).write_text(
                json.dumps(
                    {
                        "style": "fluent",
                        "phase": "remounted",
                        "values": {role: "471ms"},
                        "declarations": {role: [css]},
                        "inputs": {
                            role: ["--duration", "--fallback"],
                            "--duration": [role],
                            "--fallback": [],
                        },
                        "computed": {
                            role: "471ms",
                            "--duration": "",
                            "--fallback": "471ms",
                        },
                        "ancestors": [{"tag": "article"}],
                        "unreadableSheets": ["/external.css"],
                    }
                )
            )
            [change] = theme_snapshot_changes(
                root,
                refs,
                "native card",
                "chromium",
                (name,),
                {role: ["FluentThemeTokens.ts:107"]},
                {"--duration": {("styles.ts", 9)}},
                {
                    "--duration": [
                        {
                            "module": "node_modules/tokens/duration.js",
                            "version": "1.2.0",
                            "use": "reference",
                            "asset": "web/runtime.js",
                            "line": 7,
                            "column": 22,
                        }
                    ]
                },
            )
            self.assertEqual(
                (change["phase"], change["expected"], change["actual"]),
                ("remounted", "150ms", "471ms"),
            )
            self.assertEqual(change["matchingDeclarations"], [css])
            self.assertEqual(change["unreadableSheets"], ["/external.css"])
            self.assertEqual(change["declarationEvidence"], name)
            chain = change["propertyInputs"]
            self.assertEqual(set(chain), {role, "--duration", "--fallback"})
            self.assertEqual(chain["--duration"]["sourceLocations"], ["styles.ts:9"])
            self.assertEqual(chain["--fallback"]["computedOnNode"], "471ms")
            self.assertEqual(
                chain["--duration"]["bundledSourceUses"][0]["module"],
                "node_modules/tokens/duration.js",
            )
            self.assertNotIn("bundledSourceUses", chain["--fallback"])

    def test_changed_graph_container_reports_its_declaration_and_missing_capture(
        self,
    ) -> None:
        """Distinguish an altered rendered container from unavailable candidate evidence."""
        owner = "frontend/comfyui/ui/core/ComfyGraphContainer.ts"
        key = "ID=graph-canvas-container"
        title = "output canvas stays flush with the graph panel through a resize and releases the viewport"
        state = {"scenario": title, "browser": "chromium", "state": "output-pane"}
        matrix = {
            "include": [
                {"name": name, "core": name, "frontend": "test"}
                for name in ("control", "next")
            ]
        }
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for lane in matrix["include"]:
                directory = root / lane["name"]
                (directory / "appearance").mkdir(parents=True)
                (directory / "versions.json").write_text(json.dumps(lane))
                (directory / "comfy.log").touch()
                (directory / "upstream.json").write_text('{"core":{},"frontend":{}}')
                spec = {
                    "title": title,
                    "file": "workspace.live.ts",
                    "line": 1,
                    "tests": [
                        {
                            "projectName": "chromium",
                            "results": [
                                {
                                    "status": "passed",
                                    "attachments": states(
                                        {
                                            "layoutElement": "div",
                                            "canvasInContainer": True,
                                            "pointerAncestor": "canvas",
                                        },
                                        *(
                                            {
                                                "viewport": width,
                                                "state": "output-pane",
                                                "graph": [1, 2],
                                                "output": [3, 4],
                                                "chromeLayers": 1,
                                            }
                                            for width in (800, 900, 800)
                                        ),
                                    ),
                                }
                            ],
                        }
                    ],
                }
                (directory / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]})
                )
                value = "div" if lane["name"] == "control" else "section[role=region]"
                (directory / "appearance/output.json").write_text(
                    json.dumps({**state, "observed": {key: [value]}})
                )
            sites = [
                {
                    "path": owner,
                    "kind": "DOM selector declaration",
                    "assumption": "graph-canvas-container",
                    "line": 21,
                },
                {"path": owner, "kind": "DOM probe", "assumption": key, "line": 28},
            ]
            (root / "control/touch-points.json").write_text(json.dumps(sites))
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(complete and not failed)
            [change] = json.loads(
                (root / "next/presentation-changes.json").read_bytes()
            )
            self.assertEqual(change["sugarLocations"], [owner + ":21", owner + ":28"])
            self.assertEqual(change["expected"], ["div"])
            self.assertEqual(change["actual"], ["section[role=region]"])
            self.assertEqual(change["repair"]["owner"], owner)
            self.assertIn("native ID identifies", change["repair"]["behavior"])
            self.assertTrue(
                any(
                    "comfy_graph_container.test.ts" in f
                    for f in change["repair"]["fixtures"]
                )
            )
            self.assertIn(owner + ":21", body)
            (root / "next/appearance/output.json").unlink()
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertFalse((root / "next/presentation-changes.json").exists())
            self.assertIn("Missing mounted appearance measurement", body)
            self.assertIn("output-pane", body)

    def test_passing_scene_compares_its_own_browser_with_partial_shard_evidence(
        self,
    ) -> None:
        """An independently arriving sibling cannot suppress or change another browser's result."""
        key = ("workflow actions", "chromium")
        sibling = (key[0], "firefox")
        control = {key: {".actions": ["button"], "--accent": ["red"], ".tab": ["div"]}}
        candidate = {
            key: {
                ".actions": ["button", "div[role=group]"],
                "--accent": ["red"],
                ".extra": ["span"],
            }
        }
        owners = {".actions": ["frontend/toolbar.ts"]}
        self.assertEqual(
            presentation_differences(control, candidate, set(), owners), []
        )
        changes = presentation_differences(control, candidate, {key}, owners)
        self.assertEqual(
            [
                (entry["selector"], entry["expected"], entry["actual"])
                for entry in changes
            ],
            [
                (".actions", ["button"], ["button", "div[role=group]"]),
                (".extra", [], ["span"]),
                (".tab", ["div"], []),
            ],
        )
        self.assertEqual(changes[0]["sugarSources"], owners[".actions"])
        control[sibling] = {"--accent": ["blue"]}
        candidate[sibling] = control[sibling]
        self.assertEqual(
            presentation_differences(control, candidate, {sibling, key}, owners),
            changes,
        )

    def test_scoped_color_change_identifies_its_property_owner_and_specific_callers(
        self,
    ) -> None:
        key = ("Cube on the graph", "chromium")
        expected = {"--fg-color": ["#333", "node 1: #666"]}
        control = {key: expected, (key[0], "firefox"): expected}
        candidate = {key: {"--fg-color": ["#333", "node 1: #999"]}}
        rule = {
            "name": "graph theme",
            "owner": "properties.ts",
            "behavior": "inherit the graph foreground",
            "fixtures": ["colors.ts::host accent"],
        }
        changes = presentation_differences(
            control,
            candidate,
            {key},
            {"--fg-color": ["properties.ts", "canvas.ts"]},
            {"--fg-color": rule},
        )
        [change] = changes
        self.assertEqual(change["repair"], rule)
        self.assertEqual(change["sugarSources"], ["properties.ts", "canvas.ts"])
        self.assertEqual(change["expected"], ["#333", "node 1: #666"])
        self.assertEqual(change["actual"], ["#333", "node 1: #999"])

    def test_failed_scenario_retains_all_capture_points_from_both_hosts(self) -> None:
        """Show exact changed fields, preserve raw values, and distinguish a missing capture."""
        matrix = {
            "include": [
                {"name": name, "core": "a", "frontend": "1"}
                for name in ("control", "new")
            ]
        }
        checks = {}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for lane in matrix["include"]:
                folder = root / lane["name"]
                folder.mkdir()
                (folder / "comfy.log").touch()
                (folder / "versions.json").write_text(json.dumps(lane))
                (folder / "upstream.json").write_text('{"core":{},"frontend":{}}')
                before = lane["name"] == "control"
                values = [
                    {"event": "press", "captured": True},
                    {
                        "node": {"a/b": None} if before else {"enabled": False},
                        "state": "x" * 2400,
                    },
                ]
                result = {
                    "status": "passed" if before else "failed",
                    "errors": (
                        [] if before else [{"message": "The node lost its field"}]
                    ),
                    "attachments": [
                        {
                            "name": "measured-host-state",
                            "body": base64.b64encode(
                                json.dumps(value).encode()
                            ).decode(),
                        }
                        for value in values
                    ],
                }
                spec = {
                    "title": "native field press",
                    "file": "native.live.ts",
                    "line": 4,
                    "tests": [{"projectName": "chromium", "results": [result]}],
                }
                checks[lane["name"]] = spec
                (folder / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]})
                )
            report, failed, _ = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertIn("/1/node/a~1b  null → <absent>", report)
            self.assertIn("/1/node/enabled  <absent> → false", report)
            artifact = root / "new/scenario-host-states.json"
            row = json.loads(artifact.read_bytes())[0]
            self.assertEqual(row["control"][0], row["observed"][0])
            self.assertEqual(row["control"][1]["state"], "x" * 2400)
            original = checks["control"]["tests"][0]["results"][0]
            original["attachments"].append(original["attachments"][0])
            (root / "control/checks.json").write_text(
                json.dumps({"suites": [{"specs": [checks["control"]]}]})
            )
            partial, _, _ = summarize(matrix, root, "test-url")
            self.assertIn("control 3, candidate 2", partial)
            self.assertIn("/1/node/a~1b  null → <absent>", partial)
            self.assertNotIn("/2  ", partial)
            spec = checks["new"]
            result = spec["tests"][0]["results"][0]
            result["attachments"].clear()
            (root / "new/checks.json").write_text(
                json.dumps({"suites": [{"specs": [spec]}]})
            )
            report, _, _ = summarize(matrix, root, "test-url")
            self.assertIn("control 3, candidate 0", report)
            result["status"] = "passed"
            result["errors"].clear()
            (root / "new/checks.json").write_text(
                json.dumps({"suites": [{"specs": [spec]}]})
            )
            report, drift, complete = summarize(matrix, root, "test-url")
            self.assertTrue(drift)
            self.assertFalse(complete)
            self.assertIn("Measured outcome changed with passing assertions", report)
            self.assertIn("control 3, candidate 0", report)
            result["attachments"] = original["attachments"].copy()
            (root / "new/checks.json").write_text(
                json.dumps({"suites": [{"specs": [spec]}]})
            )
            self.assertFalse(summarize(matrix, root, "test-url")[1])
            self.assertFalse(artifact.exists())

    def test_outcome_precision_keeps_diagnostic_locations_without_paging_for_line_numbers(
        self,
    ) -> None:
        """Alert for a changed public result even when both assertions are green."""
        matrix = {
            "include": [
                {"name": lane, "core": lane, "frontend": "test"}
                for lane in ("control", "new")
            ]
        }
        title = "native dialog elements preserve confirmation appearance, text, focus and cancellation"
        rules = load_contracts()
        next(rule for rule in rules if rule["test"] in title)["evidence"] = {
            "kind": "measured",
            "states": [{"width": "number", "nativeDefinition": "string"}],
            "outcomes": [{"width": "number"}],
        }
        self.enterContext(patch("report.load_contracts", return_value=rules))
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def write(lane: str, width: int) -> None:
                folder = root / lane
                folder.mkdir(exist_ok=True)
                (folder / "comfy.log").touch()
                (folder / "versions.json").write_text(
                    json.dumps(next(t for t in matrix["include"] if t["name"] == lane))
                )
                (folder / "upstream.json").write_text('{"core":{},"frontend":{}}')
                result = {
                    "status": "passed",
                    "attachments": [
                        {
                            "name": name,
                            "body": base64.b64encode(
                                json.dumps(value).encode()
                            ).decode(),
                        }
                        for name, value in [
                            (
                                "measured-host-state",
                                {
                                    "width": width,
                                    "nativeDefinition": "dialog.py:"
                                    + ("100" if lane == "control" else "90"),
                                },
                            ),
                            ("measured-host-outcome", {"width": width}),
                        ]
                    ],
                }
                spec = {
                    "title": title,
                    "file": "native.live.ts",
                    "line": 4,
                    "tests": [{"projectName": "chromium", "results": [result]}],
                }
                (folder / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]})
                )

            write("control", 12)
            write("new", 12)
            self.assertFalse(summarize(matrix, root, "url")[1])
            write("new", 44)
            report, failed, complete = summarize(matrix, root, "url")
            self.assertTrue(complete and failed)
            self.assertIn("Measured outcome changed with passing assertions", report)
            self.assertIn("/0/width  12 → 44", report)
            self.assertIn("Single-check replay", report)
            row = json.loads((root / "new/scenario-host-states.json").read_bytes())[0]
            self.assertEqual(row["control"][0]["nativeDefinition"], "dialog.py:100")
            self.assertEqual(row["observed"][0]["nativeDefinition"], "dialog.py:90")
            self.assertEqual(row["comparedObserved"], [{"width": 44}])

            candidate = root / "new/checks.json"
            receipt = json.loads(candidate.read_bytes())
            receipt["errors"] = [{"message": "Runner stopped after the dialog check"}]
            candidate.write_text(json.dumps(receipt))
            partial_report, failed, complete = summarize(matrix, root, "url")
            self.assertTrue(failed)
            self.assertFalse(complete)
            self.assertIn(
                f"- **{title}** — new (chromium). `/0/width  12 → 44`", partial_report
            )
            self.assertIn("Single-check replay", partial_report)
            self.assertNotIn("/0/nativeDefinition", partial_report)
            write("new", 44)

            for lane in ("control", "new"):
                path = root / lane / "checks.json"
                receipt = json.loads(path.read_bytes())
                observed = receipt["suites"][0]["specs"][0]["tests"][0]["results"][0]
                observed.update(
                    status="failed", errors=[{"message": "shared assertion failed"}]
                )
                path.write_text(json.dumps(receipt))
            report, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertFalse(complete)
            self.assertIn(
                "### Measured changes in checks that failed on both hosts", report
            )
            self.assertIn(
                "Measured outcome changed before the same assertion failed", report
            )
            self.assertIn("/0/width  12 → 44", report)
            self.assertIn("Single-check replay", report)
            self.assertNotIn("/0/nativeDefinition", report)

    def test_classifies_candidate_control_and_missing_results(self) -> None:
        """Never classify a missing control or runtime artifact as a passing comparison."""
        matrix = {
            "include": [
                {"name": name, "core": "abc", "frontend": "1.2.3"}
                for name in ("control", "new")
            ]
        }
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def record(
                name: str,
                status: str,
                error: str = "Expected: 44px\nReceived: 52px",
                title: str = "Substitute frame retains a 44px toolbar row on the live graph",
            ) -> None:
                lane = root / name
                lane.mkdir(exist_ok=True)
                (lane / "comfy.log").touch()
                (lane / "versions.json").write_text(
                    json.dumps(matrix["include"][0]), encoding="utf-8"
                )
                (lane / "upstream.json").write_text(
                    '{"core":{},"frontend":{}}', encoding="utf-8"
                )
                rule = next(r for r in load_contracts() if r["test"] == title)
                # A pass carries the scenario's record of the languages it went through.
                state = json.dumps(
                    {
                        "result": {"width": 8},
                        "unrelatedRetained": True,
                        "removed": ["probe"],
                        "added": ["probe"],
                    }
                    if title == "spatial scale discovery measures native image sizes"
                    else {"landmarks": {"top": 44}, "conditions": conditions_for(rule)}
                ).encode()
                attached = {
                    "name": "measured-host-state",
                    "contentType": "application/json",
                    "body": base64.b64encode(state).decode(),
                }
                test = {
                    "projectName": "chromium",
                    "results": [
                        {
                            "status": status,
                            "errors": [{"message": error}],
                            "attachments": [attached] if status == "passed" else [],
                        }
                    ],
                }
                spec = {
                    "title": title,
                    "file": "host.live.ts",
                    "line": 14,
                    "tests": [test],
                }
                (lane / "checks.json").write_text(
                    json.dumps({"suites": [{"specs": [spec]}]}), encoding="utf-8"
                )

            record("control", "passed")
            record("new", "failed")
            for name in ("control", "new"):
                path = root / name / "checks.json"
                data = json.loads(path.read_text())
                data["errors"] = [{"message": "Interrupted after the toolbar check"}]
                path.write_text(json.dumps(data))
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertFalse(complete)
            self.assertIn("New divergence", body)
            partial = json.loads((root / "new/partial-outcomes.json").read_bytes())
            self.assertEqual(partial["completed"][0]["comparison"], "New divergence")
            finding = "- **Substitute frame retains a 44px toolbar row on the live graph** — new (chromium)"
            self.assertIn(finding, body)
            self.assertIn("### Checks that diverged from the control", body)
            record("new", "failed")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertFalse(complete)
            self.assertIn("New divergence", body)
            self.assertNotIn("Control unavailable", body)
            record("control", "timedOut", 'Test timeout while setting up "loaded".')
            record("new", "failed")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed)
            self.assertFalse(complete)
            self.assertIn(
                "Candidate assertion failed with control setup incomplete", body
            )
            self.assertNotIn("Different failure on the candidate and control", body)
            record("control", "passed")
            record("new", "passed")
            self.assertEqual(summarize(matrix, root, "test-url")[1:], (False, True))
            record("new", "failed")
            record("newer", "failed", "Expected: 44px\nReceived: 61px")
            additional = {**matrix["include"][1], "name": "newer"}
            report, failed, complete = summarize(
                {"include": [*matrix["include"], additional]}, root, "test-url"
            )
            self.assertTrue(failed and complete)
            highlights = [
                line
                for line in report.splitlines()
                if line.startswith("- **Substitute frame retains")
            ]
            self.assertEqual(len(highlights), 2)
            self.assertTrue(
                any(
                    "new (chromium)" in row and "52px" in row and "newer" not in row
                    for row in highlights
                )
            )
            self.assertTrue(
                any(
                    "newer (chromium)" in row and "61px" in row and "52px" not in row
                    for row in highlights
                )
            )
            record("new", "passed")
            trace = root / "control/upstream.json"
            original = trace.read_text()
            sources = json.loads(original)
            sources["frontend"] = {
                "WidgetSelectDefault": ["src/components/WidgetSelectDefault.vue"]
            }
            sources["consumers"] = {
                "WidgetSelectDefault": [
                    "frontend/comfyui/ui/model_library/ComfyModelFieldAdapter.ts"
                ]
            }
            trace.write_text(json.dumps(sources))
            report_body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(complete and not failed)
            self.assertIn("WidgetSelectDefault.vue", report_body)
            self.assertIn("ComfyModelFieldAdapter.ts", report_body)
            self.assertIn("ComfyVueComponents.ts", report_body)
            self.assertIn("recognizes the original field layouts", report_body)
            trace.write_text(original)

            pack_error = (
                "Traceback (most recent call last):\n"
                '  File "D:\\run\\comfy-aa\\profile\\custom_nodes\\SugarCubes\\models.py", line 15, in resolve\n'
                '  File "D:\\run\\comfy-aa\\comfy\\folder_paths.py", line 459, in get_full_path\n'
                "ValueError: model path is on a different mount\n"
            )
            unrelated = (
                "Traceback (most recent call last):\n"
                '  File "asyncio/proactor_events.py", line 165, in disconnect\n'
                "ConnectionResetError: browser closed\n"
            )
            log = root / "new/comfy.log"
            log.write_text(unrelated + pack_error * 2, encoding="utf-8")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertEqual(body.count("New backend exception"), 1)
            self.assertIn("Sugar/models.py:15", body)
            self.assertIn("ComfyUI/folder_paths.py:459", body)
            self.assertIn("new/comfy.log:4", body)
            self.assertNotIn("browser closed", body)
            control_log = root / "control/comfy.log"
            control_log.write_text(
                pack_error.replace("comfy-aa", "comfy-xy"), encoding="utf-8"
            )
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Backend exception also on control", body)
            control_log.write_text("", encoding="utf-8")
            # Comfy raising under a module whose own scenario diverged is that divergence's cause.
            spatial = "spatial scale discovery measures native image sizes"
            probe = "sugarcubes/execution/comfy_spatial_probe.py"
            queue_error = (
                "Traceback (most recent call last):\n"
                f'  File "D:\\run\\comfy-aa\\profile\\custom_nodes\\SugarCubes\\{probe}", line 163, in run\n'
                '  File "D:\\run\\comfy-aa\\comfy\\execution.py", line 1397, in delete_history_item\n'
                "RuntimeError: history deletion failed\n"
            )
            log.write_text(queue_error, encoding="utf-8")
            record("control", "passed", title=spatial)
            record("new", "failed", "expect(response).toBeOK() failed", spatial)
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and complete)
            self.assertIn("New backend exception", body)
            self.assertIn(f"Sugar/{probe}:163", body)
            self.assertIn(f"diverged from the control here: **{spatial}**", body)
            log.write_text(pack_error, encoding="utf-8")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            record("control", "passed")
            record("new", "passed")
            log.write_text("", encoding="utf-8")
            stage_file = root / "new/stages.json"
            stage_file.write_text(
                '{"install":"success","runtime":"failure","inventory":"skipped","drill":"skipped"}',
                encoding="utf-8",
            )
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Host runner did not complete successfully", body)
            stage_file.unlink()
            record("new", "failed")
            interface_file = root / "control/host-interfaces.json"
            interface_file.write_text(
                json.dumps(
                    [
                        {
                            "name": "Locate the native action bar",
                            "owner": "toolbar.ts",
                            "behavior": "Keep the native toolbar at its reviewed height.",
                            "scoped_dom_queries": [
                                {
                                    "query": "querySelector(button)",
                                    "query_source": "toolbar.ts:18:5",
                                    "scope_source": "toolbar.ts:14:7",
                                }
                            ],
                            "fixtures": [
                                "tests/frame/contract/toolbar.test.ts::native toolbar height"
                            ],
                            "live_contracts": ["substitute-toolbar"],
                        }
                    ]
                ),
                encoding="utf-8",
            )
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertIn("Historical behavior and repair fixtures", body)
            self.assertIn("querySelector(button)` at `Sugar/toolbar.ts:18:5", body)
            self.assertIn(
                "native search root is acquired at `Sugar/toolbar.ts:14:7", body
            )
            self.assertIn("toolbar.test.ts::native toolbar height", body)
            records = json.loads(interface_file.read_text(encoding="utf-8"))
            records.append(
                {
                    "name": "Imported helper",
                    "owner": "helper.ts",
                    "behavior": "Unrelated helper behavior.",
                    "fixtures": ["tests/units/helpers.ts::helper"],
                    "live_contracts": ["substitute-toolbar"],
                    "live_contract_sources": {"substitute-toolbar": ["toolbar.ts"]},
                }
            )
            interface_file.write_text(json.dumps(records), encoding="utf-8")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertIn("used by the affected code through module imports (1)", body)
            self.assertNotIn("Unrelated helper behavior.", body)
            self.assertIn("toolbar.test.ts::native toolbar height", body)
            self.assertTrue(failed and complete)
            self.assertIn("New divergence", body)
            self.assertIn("SubstituteToolbarLayout.ts", body)
            record(
                "new", "timedOut", 'Test timeout exceeded while setting up "loaded".'
            )
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Browser or host setup incomplete", body)
            record(
                "new",
                "timedOut",
                'Test timeout exceeded while setting up "unpatchedHost".',
            )
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Browser or host setup incomplete", body)

            self.assertNotIn("New divergence", body)
            record("new", "failed")
            record("control", "failed")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Also fails on the control", body)
            for lane, actual in (("control", 297), ("new", 289)):
                result_file = root / lane / "checks.json"
                result = json.loads(result_file.read_text())
                failed_result = result["suites"][0]["specs"][0]["tests"][0]["results"][
                    0
                ]
                failed_result["errors"].append(
                    {
                        "message": f"Expected an image 270px by 299px, received 270px by {actual}px.\nSnapshot: fluent-native-card.png",
                        "location": {
                            "file": "Sugar/tests/comfy_contract/integration/renderers.live.ts",
                            "line": 37,
                        },
                    }
                )
                result_file.write_text(json.dumps(result))
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertIn("Different failure on the candidate and control", body)
            self.assertIn(
                "Changed assertions in checks that already failed on the control", body
            )
            self.assertRegex(body, r"Candidate only: .*289px")
            self.assertRegex(body, r"Control only: .*297px")
            self.assertIn(
                "fluent-native-card.png — Expected an image 270px by 299px, received 270px by 289px",
                body,
            )
            self.assertIn("renderers.live.ts:37", body)
            candidate_file = root / "new/checks.json"
            candidate = json.loads(candidate_file.read_text())
            assertion = candidate["suites"][0]["specs"][0]["tests"][0]["results"][0][
                "errors"
            ][-1]
            assertion["message"] = assertion["message"].replace("289px", "297px")
            assertion["location"]["line"] = 52
            candidate_file.write_text(json.dumps(candidate))
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertIn("Different failure on the candidate and control", body)
            self.assertRegex(body, r"Candidate only: .*297px.*renderers\.live\.ts:52")
            self.assertRegex(body, r"Control only: .*297px.*renderers\.live\.ts:37")
            (root / "control/checks.json").unlink()
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Control unavailable", body)

            record("control", "passed")
            record("new", "passed")
            for name, digest in (("control", "old"), ("new", "new")):
                (root / name / "upstream.json").write_text(
                    json.dumps(
                        {
                            "core": {"server.PromptServer.queue_updated": "self"},
                            "frontend": {},
                            "coreDefinitions": {
                                "server.PromptServer.queue_updated": {
                                    "file": "server.py",
                                    "line": 27,
                                    "sha256": digest,
                                    "sugarSources": [
                                        "sugarcubes/backend/queue_order_routes.py"
                                    ],
                                }
                            },
                        }
                    ),
                    encoding="utf-8",
                )
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(complete and not failed)
            self.assertIn("without a directly assigned live assertion", body)
            review = json.loads(
                (root / "new/upstream-review.json").read_text(encoding="utf-8")
            )
            self.assertEqual(
                review["server.PromptServer.queue_updated"]["candidate"]["sha256"],
                "new",
            )
            candidate = root / "new/upstream.json"
            before_additions = candidate.read_bytes()
            additions = json.loads(before_additions)
            additions["core"]["server.available"] = "self"
            additions["coreDefinitions"]["server.available"] = {
                "file": "server.py",
                "line": 42,
                "sha256": "added",
                "sugarSources": ["reader.py"],
            }
            additions["frontend"]["optional-hook"] = ["src/Optional.vue"]
            additions["definitions"] = {
                "src/Optional.vue": {
                    "anchors": "optional-hook",
                    "sha256": "added",
                    "lines": {"optional-hook": [17]},
                }
            }
            additions["consumers"] = {"optional-hook": ["feature.ts"]}
            candidate.write_text(json.dumps(additions))
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(complete and not failed)
            self.assertIn(
                "Frontend source now contains `optional-hook`. Candidate locations `src/Optional.vue:17`",
                body,
            )
            self.assertIn("Core `server.available`: `absent` → `self`", body)
            self.assertTrue(
                any(
                    "src/Optional.vue:17" in row and "Sugar/feature.ts" in row
                    for row in notification_findings(body)
                )
            )
            additions_report = json.loads(
                (root / "new/upstream-review.json").read_bytes()
            )
            self.assertIsNone(additions_report["server.available"]["control"])
            self.assertEqual(
                additions_report["server.available"]["sugarSources"], ["reader.py"]
            )
            self.assertEqual(
                additions_report["src/Optional.vue"]["sugarSources"], ["feature.ts"]
            )
            candidate.write_bytes(before_additions)
            header_path = "src/NodeHeader.vue"
            for name in ("control", "new"):
                source = root / name / "upstream.json"
                data = json.loads(source.read_text())
                if name == "control":
                    data["frontend"]["node-header-"] = [header_path]
                    data["definitions"] = {
                        header_path: {
                            "sha256": "original",
                            "anchors": "node-header-",
                            "lines": {"node-header-": [14]},
                        }
                    }
                    data["consumers"] = {
                        "node-header-": ["frontend/ComfyNodeCardLandmarks.ts"]
                    }
                source.write_text(json.dumps(data), encoding="utf-8")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(complete and not failed)
            self.assertIn("Frontend source no longer contains `node-header-`", body)
            self.assertIn("`src/NodeHeader.vue:14`", body)
            self.assertIn("`frontend/ComfyNodeCardLandmarks.ts`", body)
            (root / "new/coverage-index.json").write_text("truncated", encoding="utf-8")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Run incomplete", body)


if __name__ == "__main__":
    unittest.main()
