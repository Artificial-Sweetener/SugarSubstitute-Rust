"""Regression checks for source attribution and recorded checkpoint evidence."""

import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from coverage_audit import (
    checkpoint_setup_evidence,
    LOCAL,
    MARKUP,
    MIXED,
    NATIVE,
    RecordedExpectations,
    provider,
    trace_expectations,
    verify_observation_spans,
)
from provider_traces import (
    checkpoint_receipts,
    focused_checkpoints,
    reconcile_providers,
)


class CoverageAuditTests(unittest.TestCase):
    def test_reusable_setup_requires_matching_execution_receipt(self):
        """An importing test or an adjacent scenario cannot prove the proposed behavior."""
        owner = "frontend/card.ts"
        outcome = {"gap": "Measure field width", "consumers": {owner: {}}}
        proposal = {"action": "extend", "contract": "card"}
        interfaces = [{"owner": owner, "planning_decision": proposal}]
        ledger = [{"path": owner, "direct_local_test_imports": ["tests/card.test.ts"]}]
        with tempfile.TemporaryDirectory() as folder:
            shard = Path(folder) / "chromium-control-shard-1"
            samples = shard / "source-coverage"
            samples.mkdir(parents=True)
            (samples / "card.json").write_text(
                json.dumps(
                    {
                        "scenario": "Open card",
                        "runtime": "javascript",
                        "browser": "chromium",
                        "observed": {owner: ["mount"], "unused.ts": []},
                    }
                ),
                encoding="utf-8",
            )
            receipt = {"status": "failed", "shard": shard.name}
            cases = {
                "Open card": {"contract": "card", "runs": {"chromium/control": receipt}}
            }
            index = checkpoint_setup_evidence(
                {"Card": outcome}, interfaces, ledger, cases, [shard]
            )
            self.assertEqual(
                index["owners"][owner],
                {
                    "local_tests_importing_owner": ["tests/card.test.ts"],
                    "measured_control_setups": {
                        "Open card": {
                            "contract": "card",
                            "control_result": "failed",
                            "executed": {"javascript": ["mount"]},
                        }
                    },
                },
            )
            self.assertEqual(
                index["original_proposals"][0]["open_outcomes_sharing_owner"], ["Card"]
            )
            receipt["shard"] = "another-shard"
            with self.assertRaisesRegex(ValueError, "Unpaired control measurement"):
                checkpoint_setup_evidence(
                    {"Card": outcome}, interfaces, ledger, cases, [shard]
                )

    def test_identical_calls_in_different_operations_keep_distinct_outcomes(self):
        """Resolve repeated dynamic syntax using original inventory coordinates."""
        sites = [
            {
                "source": "hooks.ts",
                "kind": "host member",
                "expression": "graph[key]",
                "line": line,
                "provider_status": MIXED,
            }
            for line in (10, 10, 20)
        ]

        def review(name, lines):
            return {
                "consumers": {
                    "hooks.ts": {
                        "host member": [{"expression": "graph[key]", "lines": lines}]
                    }
                },
                "outcome": name,
                "provider_status": NATIVE,
                "supplier": "LGraph",
            }

        with self.assertRaisesRegex(ValueError, "Missing reviewed source lines"):
            reconcile_providers([review("add", [10, 11])], sites, {}, {MIXED})
        reconcile_providers(
            [review("add", [10]), review("connect", [20])], sites, {}, {MIXED}
        )
        self.assertEqual(
            [site["reviewed_outcome"] for site in sites], ["add", "add", "connect"]
        )

    def test_retained_evidence_requires_original_spans_and_multiplicity(self):
        span = {"line": 7, "column": 3, "kind": "DOM lookup"}
        observed = {**span, "source": "editor.ts", "expression": "#nav"}
        inventory = {**span, "path": "editor.ts", "assumption": "#nav"}
        verify_observation_spans([observed] * 2, [inventory] * 2)
        for changed in (
            [observed],
            [observed, {**observed, "column": 4}],
            [observed, {**observed, "reviewed_outcome": "navigation"}],
        ):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                verify_observation_spans(changed, [inventory] * 2)

    def test_focused_checkpoint_requires_named_step_in_the_scenario_source(self):
        check = {"title": "original control restored", "contract": "editor"}
        run = {"contract": "editor", "source": "editor.ts", "status": "failed"}
        step = {"file": "editor.ts", "assertion": check["title"], "result": "failed"}
        runs = [
            run,
            {**run, "trace": "early.zip", "assertions": [{**step, "file": "menu.ts"}]},
            {
                **run,
                "trace": "reached.zip",
                "assertions": [step, {**step, "assertion": "other"}],
            },
            {**run, "contract": "menu"},
        ]
        evidence = focused_checkpoints(check, runs)
        self.assertEqual([entry["reached"] for entry in evidence], [None, [], [step]])
        self.assertEqual(evidence[-1]["trace"], "reached.zip")

    def test_exact_provider_review_preserves_duplicate_sites_and_excludes_other_sources(
        self,
    ):
        """Retain all spans of a reviewed expression and reject stale or overlapping reviews."""
        sites = [
            {
                "source": path,
                "kind": "DOM lookup",
                "expression": "#panel",
                "column": index,
                "provider_status": MIXED,
            }
            for index, path in enumerate(("editor.ts", "editor.ts", "graph.ts"))
        ]
        review = {
            "consumers": {"editor.ts": {"DOM lookup": ["#panel"]}},
            "outcome": "editor panel",
            "provider_status": LOCAL,
            "supplier": "editor.html",
        }
        reconcile_providers([review], sites, {}, {MIXED})
        self.assertEqual(
            [site["provider_status"] for site in sites], [LOCAL, LOCAL, MIXED]
        )
        self.assertEqual(sites[0]["original_provider_status"], MIXED)
        with self.assertRaisesRegex(ValueError, "Overlapping"):
            reconcile_providers([review], sites, {}, {MIXED})
        with self.assertRaisesRegex(ValueError, "Missing reviewed source"):
            reconcile_providers(
                [{**review, "consumers": {"editor.ts": {"DOM lookup": ["#missing"]}}}],
                sites,
                {},
                {MIXED},
            )

    def test_checkpoint_evidence_distinguishes_trace_reach_from_case_result(self):
        """A passing case without a trace cannot establish a conditional assertion ran."""
        site = {"line": 9, "assertion": "expect(value).toBe(1)"}
        receipt = {"status": "passed", "shard": "a"}
        case = {
            "contract": "c",
            "source": "a.ts",
            "current_assertion_sites": [site],
            "runs": {
                "control": receipt,
                "candidate": {
                    **receipt,
                    "trace": "trace.zip",
                    "reached_assertions": [
                        {"file": "other.ts", "line": 9, "result": "passed"},
                        {"file": "a.ts", "line": 8, "result": "passed"},
                        {
                            "file": "a.ts",
                            "line": 11,
                            "expression": site,
                            "result": "failed",
                        },
                    ],
                },
            },
        }
        result = checkpoint_receipts(
            {"contract": "c", "assertion": "expect(value)"}, {"case": case}
        )
        runs = result["case"]["runs"]
        self.assertIsNone(runs["control"]["checkpoint_results"])
        self.assertEqual(runs["candidate"]["checkpoint_results"], ["failed"])

    def test_trace_binds_multiline_and_same_line_matchers_to_archived_source(self):
        """Use original matcher columns even when the checkout no longer contains that source."""
        source = "expect(\n  a\n).toEqual(1); expect(b).toBe(2); expect(b).toBe(2); await expect.poll(c).toBe(3);"
        path = "/old/Sugar/tests/example.live.ts"
        archive_key = "src/" + hashlib.sha1(path.encode()).hexdigest() + ".ts"
        last = source.splitlines()[-1]
        columns = [
            last.index("toEqual") + 1,
            last.index("toBe") + 1,
            last.index("toBe", last.index("toBe") + 1) + 1,
            last.index("await") + 1,
        ]
        events = []
        for i, col in enumerate(columns):
            events.extend(
                [
                    {
                        "type": "before",
                        "method": "expect",
                        "callId": str(i),
                        "title": "checked",
                        "stack": [{"file": path, "line": 3, "column": col}],
                    },
                    {"type": "after", "callId": str(i)},
                ]
            )
        with tempfile.TemporaryDirectory() as temp:
            trace = Path(temp) / "trace.zip"
            with ZipFile(trace, "w") as archive:
                archive.writestr("test.trace", "\n".join(json.dumps(e) for e in events))
                archive.writestr(archive_key, source)
            recorded = RecordedExpectations()
            steps = trace_expectations(trace, recorded)
            recorded.resolve()
        first, second, third, polled = (s["expression"] for s in steps)
        self.assertEqual(polled["assertion"], "expect.poll(c).toBe(3)")
        self.assertEqual(
            (first["line"], first["matcher_line"], first["assertion"]),
            (1, 3, "expect( a ).toEqual(1)"),
        )
        self.assertTrue(first["unique_in_file"])
        self.assertEqual(second["assertion"], third["assertion"])
        self.assertFalse(second["unique_in_file"])
        run = {
            "source": "tests/example.live.ts",
            "contract": "c",
            "trace": "proof.zip",
            "assertions": steps,
        }

        def reached(expression):
            return focused_checkpoints(
                {"contract": "c", "expression": expression}, [run]
            )[0]["reached"]

        self.assertEqual(reached(first["assertion"]), [steps[0]])
        self.assertIsNone(reached(second["assertion"]))
        self.assertEqual(reached("expect(unreached).toBe(3)"), [])

    def classify(self, kind, expression, *, markup=None, native=None):
        return provider(
            {
                "path": "frontend/comfyui/ui/graph/Test.ts",
                "line": 1,
                "member_declaration": "",
                "intent": "Test the receiver",
                "kind": kind,
                "assumption": expression,
            },
            {},
            native or {},
            markup or {},
            {},
            {},
        )[0]

    def test_matching_generic_class_is_only_a_markup_lead(self):
        self.assertEqual(
            self.classify("DOM probe", ".flex-1", markup={".flex-1": "src/Card.vue:1"}),
            MARKUP,
        )

    def test_installed_product_marker_has_a_local_provider(self):
        native = {"graph": {"__sugarcubes_dirty_wrapped": "boolean"}}
        self.assertEqual(
            self.classify(
                "typed host member",
                "ComfyGraph.__sugarcubes_dirty_wrapped",
                native=native,
            ),
            LOCAL,
        )

    def test_typed_projection_requires_installed_member_evidence(self):
        self.assertEqual(
            self.classify(
                "typed host member",
                "ComfyWidget.value",
                native={"widget": {"value": "number"}},
            ),
            NATIVE,
        )
        self.assertEqual(
            self.classify(
                "typed host member",
                "ComfyWidget.value",
                native={"widget": {"value": "undefined"}},
            ),
            MIXED,
        )

    def test_trace_keeps_reached_failed_and_unfinished_assertions(self):
        events = []
        for step in ("a", "b", "c"):
            events.append(
                {
                    "type": "before",
                    "method": "expect",
                    "callId": step,
                    "title": "check",
                    "stack": [{"file": "/repo/Sugar/tests/check.live.ts", "line": 4}],
                }
            )
        events += [
            {"type": "after", "callId": "a"},
            {"type": "after", "callId": "b", "error": {"message": "mismatch"}},
        ]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "trace.zip"
            with ZipFile(path, "w") as archive:
                archive.writestr("test.trace", "\n".join(json.dumps(e) for e in events))
            self.assertEqual(
                [s["result"] for s in trace_expectations(path)],
                ["passed", "failed", "started"],
            )
