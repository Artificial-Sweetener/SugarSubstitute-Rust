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

import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from browser_errors import observed_errors
from compare_packs import compare
from presentation import (
    appearance_differences,
    presentation_differences,
    presentation_owners,
    presentation_sources,
    generated_css_locations,
)
from report import (
    Check,
    MARKER,
    live_fixture_results,
    member_measurements,
    observed_difference,
    publish,
    summarize,
    summarize_browser_runs,
    report_excerpt,
    verify_contract_cases,
)
from execution_paths import (
    execution_samples,
    execution_deltas,
    repair_execution_excerpt,
)
from drill import inject_fault, rename_native_user_file_keyword
from releases import CORE, resolve
from members import change_sites, changed_members


class FailureEvidence(unittest.TestCase):
    """Make missing UI landmarks actionable from the incident summary."""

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

    def test_missing_element_names_both_expectation_and_selector(self) -> None:
        message = (
            "Locator: locator('#toolbar')\nExpected: 44px\nError: element(s) not found"
        )
        self.assertEqual(
            observed_difference(message),
            "Expected: 44px Observed: no element matched locator('#toolbar')",
        )

    def test_visible_field_differences_report_expected_and_observed_spelling(
        self,
    ) -> None:
        """Keep literal user-facing labels when polling reports a timeout after its value diff."""
        error = 'EmptyImage must show all four authored fields\n- Expected  - 1\n+ Received  + 1\n-   "Color",\n+   "color",\n- Timeout 12000ms exceeded'
        self.assertEqual(observed_difference(error), '-   "Color", +   "color",')
        self.assertEqual(
            observed_difference(error.replace('+   "color",\n', "")), '-   "Color",'
        )


class AssertionMeasurements(unittest.TestCase):
    def test_layout_summary_keeps_each_changed_dimension(self):
        message = (
            '- Expected  - 2\n+ Received  + 2\n'
            '-   "radius": "8px",\n+   "radius": "12px",\n'
            '-   "width": 253,\n+   "width": 244,'
        )
        self.assertEqual(
            observed_difference(message), 'radius: "8px" → "12px" · width: 253 → 244'
        )


class IssueLifecycle(unittest.TestCase):
    """Drive the GitHub CLI boundary while observing the actual issue body and incident identity."""

    def test_create_repeat_change_and_recover(self) -> None:
        """Notify once per new incident state and close a recovered incident."""
        issues: list[dict[str, object]] = []
        events: list[str] = []

        comments: list[str] = []
        fail_edit = False
        fail_comment = False

        def github(*args: str) -> str:
            if args[:2] == ("issue", "list"):
                return json.dumps(issues)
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
                comments.append(args[-1].splitlines()[0])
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
        with patch("report.gh", github):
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
            self.assertEqual(resolve(representative=True), matrix[:2])
        self.assertEqual(
            [entry["name"] for entry in matrix],
            ["control", "v0.3.0", "v0.2.0", "v0.1.0", "standalone-frontend"],
        )
        self.assertEqual(
            matrix[-1],
            {"name": "standalone-frontend", "core": "v0.3.0", "frontend": "1.2.4"},
        )


class Qualification(unittest.TestCase):
    """Exercise green, broken and incomplete comparisons using actual reporter-format files."""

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
            ) -> None:
                attachment = {
                    "name": "browser-errors",
                    "body": base64.b64encode(json.dumps(events).encode()).decode(),
                }
                result = {
                    "status": status,
                    "errors": [{"message": error}],
                    "attachments": [attachment],
                }
                spec = {
                    "file": "editor-navigation.live.ts",
                    "line": 24,
                    "title": title,
                    "tests": [{"projectName": "chromium", "results": [result]}],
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
        with self.assertRaisesRegex(ValueError, "gimp card survives .*firefox"):
            verify_contract_cases([contract], outcomes)
        del outcomes["gimp card survives", "chromium"]
        with self.assertRaisesRegex(ValueError, "renderers gimp"):
            verify_contract_cases([contract], outcomes)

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

    def test_python_call_form_qualification_requires_each_native_signature_in_both_browsers(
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
        del outcomes[names[-1], "firefox"]
        with self.assertRaisesRegex(ValueError, "Missing real-host proof.*firefox"):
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
            )
            self.assertEqual(
                (change["phase"], change["expected"], change["actual"]),
                ("remounted", "150ms", "471ms"),
            )
            self.assertEqual(change["matchingDeclarations"], [css])
            self.assertEqual(change["unreadableSheets"], ["/external.css"])
            self.assertEqual(change["declarationEvidence"], name)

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
                        {"projectName": "chromium", "results": [{"status": "passed"}]}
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
            self.assertTrue(failed and complete)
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

    def test_scene_differences_require_matching_control_engines_and_passing_replay(
        self,
    ) -> None:
        """Preserve the expected native role, actual role and SugarCubes repair location."""
        key = ("workflow actions", "chromium")
        control = {
            key: {".actions": ["button"], "--accent": ["red"], ".transient": ["div"]},
            (key[0], "firefox"): {".actions": ["button"], "--accent": ["red"]},
        }
        candidate = {key: {".actions": ["div[role=group]"], "--accent": ["red"]}}
        owners = {".actions": ["frontend/toolbar.ts"]}
        self.assertEqual(
            presentation_differences(control, candidate, set(), owners), []
        )
        changes = presentation_differences(control, candidate, {key}, owners)
        self.assertEqual(
            changes,
            [
                {
                    "scenario": key[0],
                    "browser": key[1],
                    "selector": ".actions",
                    "expected": ["button"],
                    "actual": ["div[role=group]"],
                    "sugarSources": ["frontend/toolbar.ts"],
                }
            ],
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
            self.assertTrue(complete)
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
                name: str, status: str, error: str = "Expected: 44px\nReceived: 52px"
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
                test = {
                    "projectName": "chromium",
                    "results": [
                        {
                            "status": status,
                            "errors": [{"message": error}],
                        }
                    ],
                }
                spec = {
                    "title": "Substitute frame retains a 44px toolbar row on the live graph",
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
            self.assertTrue(failed and complete)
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
            self.assertTrue(failed and complete)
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
            log.write_text("", encoding="utf-8")
            control_log.write_text("", encoding="utf-8")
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
                "fluent-native-card.png — Expected an image 270px by 299px, received 270px by 289px",
                body,
            )
            self.assertIn("renderers.live.ts:37", body)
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
            self.assertTrue(failed and complete)
            self.assertIn("without a directly assigned live assertion", body)
            review = json.loads(
                (root / "new/upstream-review.json").read_text(encoding="utf-8")
            )
            self.assertEqual(
                review["server.PromptServer.queue_updated"]["candidate"]["sha256"],
                "new",
            )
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
            self.assertTrue(failed and complete)
            self.assertIn("Frontend source no longer contains `node-header-`", body)
            self.assertIn("`src/NodeHeader.vue:14`", body)
            self.assertIn("`frontend/ComfyNodeCardLandmarks.ts`", body)
            (root / "new/coverage-index.json").write_text("truncated", encoding="utf-8")
            body, failed, complete = summarize(matrix, root, "test-url")
            self.assertTrue(failed and not complete)
            self.assertIn("Run incomplete", body)


if __name__ == "__main__":
    unittest.main()
