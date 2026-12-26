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
"""Prove the distinction between user outcomes, host internals and missing evidence."""

from __future__ import annotations

import unittest
from dataclasses import replace
from typing import Any

from contract_cases import load_contracts
from inventory_results import claimed_behaviors
from qualification import Qualification
from report import (
    Check,
    applicable_control,
    measured_call_refusal,
    owned_paint_changes,
    record_behavior,
    record_startup_failures,
)
from reviewed_findings import ReviewLedger
from test_witness import capture, conditions_for


class CompatibilityVerdict(unittest.TestCase):
    def setUp(self) -> None:
        self.lane = {"name": "new", "core": "abc", "frontend": "2"}
        title = "Substitute frame retains a 44px toolbar row on the live graph"
        rule = next(r for r in load_contracts() if r["test"] == title)
        # The scenario's own record of the languages it went through, owed with every pass.
        self.rules = load_contracts()
        self.conditions = conditions_for(rule)
        self.control = Check(
            title,
            "chromium",
            "Sugar/tests/comfy_contract/integration/host.live.ts",
            39,
            "",
            (),
            (),
            host_states=(self.measured("legacy"),),
        )
        self.result = Qualification()
        self.ledger = ReviewLedger({})

    def measured(self, toolbar: str) -> dict[str, Any]:
        """Build one raw toolbar measurement beside the record of exercised conditions."""
        return {
            "landmarks": {"toolbar": toolbar, "height": 44},
            "conditions": self.conditions,
        }

    def compare(self, candidate: Check) -> str:
        record_behavior(
            self.result,
            self.lane,
            candidate,
            self.control,
            self.rules,
            self.ledger,
        )
        return self.result.verdict(True)

    def test_startup_failure_never_implicates_the_unreached_feature(self) -> None:
        candidate = replace(
            self.control,
            error="SugarCubes.UI reported failed",
            host_states=({"startup": {"outcome": "failed"}},),
        )
        self.assertEqual(self.compare(candidate), "Inconclusive")
        self.assertIn("extension startup failed", self.result.gaps[0])
        cases = [candidate, replace(candidate, name="second page")]
        observed = {(c.name, c.browser): c for c in cases}
        baseline = {(candidate.name, candidate.browser): self.control}
        record_startup_failures(self.result, self.lane, observed, baseline)
        self.assertFalse(self.result.regressions)
        baseline[("second page", candidate.browser)] = replace(
            self.control, name="second page"
        )
        record_startup_failures(self.result, self.lane, observed, baseline)
        self.assertEqual(self.result.verdict(False), "Incompatible")
        replay = self.result.regressions[0].replay
        self.assertEqual(replay.count("--output"), 1)
        self.assertIn("--with-manager", replay)
        self.assertIn(r"|second\ page)", replay)
        self.assertEqual(
            self.result.regressions[0].scenario, "SugarCubes extension startup"
        )

    def test_native_dom_change_retains_evidence_without_an_incident(self) -> None:
        candidate = replace(self.control, host_states=(self.measured("new"),))
        self.assertEqual(self.compare(candidate), "Compatible")
        self.assertEqual(len(self.ledger.unreviewed()), 1)

    def test_paint_requires_product_ownership_and_a_matching_scene(self) -> None:
        row = {
            "scenario": "prompt",
            "browser": "chromium",
            "selector": "--sp-reorder-native-0-0-outline",
            "expected": ["red"],
            "actual": ["blue"],
        }
        frame = {**row, "selector": "--sc-frame-border"}
        native = {**row, "selector": ".new-comfy-header"}
        rows = [row, native, frame, row, {**row, "browser": "firefox"}]
        self.assertEqual(
            list(owned_paint_changes(rows, {("prompt", "chromium")})), [row, frame]
        )

    def test_native_inventory_mismatch_needs_user_evidence(self) -> None:
        inventory = (self.control.source, "native-members.json — new optional member")
        candidate = replace(
            self.control, error="Snapshot differs", assertions=(inventory,)
        )
        self.assertEqual(self.compare(candidate), "Inconclusive")
        failure = (self.control.source, "Toolbar button did not respond")
        self.assertEqual(
            self.compare(replace(candidate, assertions=(inventory, failure))),
            "Incompatible",
        )
        self.assertEqual(self.result.regressions[0].observed, failure[1])

    def test_python_failure_preserves_native_refusal_for_traceback_matching(
        self,
    ) -> None:
        state = {
            "nativeSymbol": "app.user_manager.UserManager.get_request_user_filepath",
            "accepted": False,
            "reason": "got an unexpected keyword argument 'create_dir'",
        }
        candidate = replace(self.control, error="call rejected", host_states=(state,))
        self.assertEqual(self.compare(candidate), "Incompatible")
        refusal = "get_request_user_filepath() got an unexpected keyword argument 'create_dir'"
        self.assertIn(refusal, self.result.regressions[0].observed)
        self.assertEqual(
            measured_call_refusal(
                replace(candidate, host_states=({**state, "accepted": True},))
            ),
            "",
        )

    def test_failed_route_names_the_expected_and_installed_handler(self) -> None:
        route = "GET /sugarcubes/revisions"
        state = {
            "registrations": {route: "wrong_handler"},
            "differences": {},
            "registrationChanges": {
                route: {"expected": "list_revisions", "observed": "wrong_handler"}
            },
        }
        candidate = replace(
            self.control, error="Object {} differs", host_states=(state,)
        )
        self.assertEqual(self.compare(candidate), "Incompatible")
        for text in (route, "list_revisions", "wrong_handler"):
            self.assertIn(text, self.result.regressions[0].observed)

    def test_required_outcomes_need_positive_evidence_from_both_hosts(self) -> None:
        for rule in load_contracts():
            if "required_outcomes" not in rule:
                continue
            flags = dict.fromkeys(rule["required_outcomes"], True)
            good = capture(rule)
            for bad in (
                replace(good, measured_outcomes=()),
                replace(good, host_states=()),
                replace(good, measured_outcomes=({"other": True},)),
                replace(good, measured_outcomes=(dict.fromkeys(flags, False),)),
                # True flags beside a measurement of something else prove nothing.
                replace(good, host_states=(self.measured("legacy"),)),
            ):
                for self.control, candidate in ((bad, bad), (bad, good), (good, bad)):
                    self.result = Qualification()
                    self.assertEqual(self.compare(candidate), "Inconclusive")

    def test_toolbar_failures_block_both_shared_and_single_host_breakage(self) -> None:
        for rule in load_contracts():
            if rule["id"] not in {"toolbar-native-input", "toolbar-substitute-input"}:
                continue
            self.control = capture(rule)
            broken = replace(self.control, error="Field clipped", measured_outcomes=())
            self.result = Qualification()
            self.assertEqual(self.compare(broken), "Incompatible")
            self.result = Qualification()
            self.control = broken
            self.assertEqual(self.compare(broken), "Inconclusive")
            self.assertFalse(self.result.regressions)

    def test_absent_control_cannot_certify_a_passing_host(self) -> None:
        record_behavior(
            self.result, self.lane, self.control, None, load_contracts(), self.ledger
        )
        self.assertEqual(self.result.verdict(True), "Inconclusive")

    def test_multiple_observations_of_one_failure_share_one_replay(self) -> None:
        self.compare(replace(self.control, error="button moved"))
        self.compare(replace(self.control, error="button moved"))
        self.compare(replace(self.control, error="button clipped"))
        body = self.result.summary("link", complete=True, scoped=True)
        for term in ("button moved", "button clipped", "--project chromium"):
            self.assertEqual(body.count(term), 1)

    def test_explicit_product_outcome_triggers_despite_passing_assertions(self) -> None:
        next(rule for rule in self.rules if rule["id"] == "substitute-toolbar")[
            "evidence"
        ]["outcomes"] = [{"height": "number"}]
        self.control = replace(self.control, measured_outcomes=({"height": 44},))
        candidate = replace(self.control, measured_outcomes=({"height": 52},))
        self.assertEqual(self.compare(candidate), "Incompatible")
        body = self.result.summary("link", complete=True, scoped=False)
        for expected in (
            "44",
            "52",
            "SubstituteToolbarLayout.ts",
            "host.live.ts:39",
            "--project chromium",
        ):
            self.assertIn(expected, body)
        self.assertNotIn("legacy", body)

    def test_missing_projection_is_inconclusive_even_when_raw_values_match(
        self,
    ) -> None:
        next(rule for rule in self.rules if rule["id"] == "substitute-toolbar")[
            "evidence"
        ]["outcomes"] = [{"height": "number"}]
        self.control = replace(self.control, measured_outcomes=self.control.host_states)
        self.assertEqual(
            self.compare(replace(self.control, measured_outcomes=())), "Inconclusive"
        )

    def test_optional_historical_form_is_explicitly_unavailable(self) -> None:
        self.control = replace(
            self.control,
            name="the historical Vue toast fallback mounts exactly one real notification and withdraws it",
            host_states=(
                {"summary": "notice", "detail": "received", "shown": 1, "remaining": 0},
            ),
            measured_outcomes=({"shown": 1, "remaining": 0},),
        )
        absent = replace(
            self.control,
            host_states=(
                {
                    "unavailableBehaviors": ["S93"],
                    "absences": {"S93": {"toast_add": "undefined"}},
                },
            ),
            measured_outcomes=(),
        )
        rule = next(r for r in self.rules if r["id"] == "legacy-mounted-vue-toast")
        self.assertFalse(applicable_control(absent, rule))
        self.assertEqual(self.compare(absent), "Compatible")
        self.assertIn("S93", self.result.unavailable[0])
        # The control exercised the form, so the host taking another path is kept for review.
        self.assertEqual(
            [finding.summary for finding in self.ledger.unreviewed()],
            [f"{absent.name} (chromium) · S93 absent here and present on the control"],
        )
        unknown = replace(absent, host_states=({"unavailableBehaviors": ["unknown"]},))
        self.assertEqual(self.compare(unknown), "Inconclusive")

    def test_an_absence_stands_only_on_the_registered_host_reading(self) -> None:
        self.control = replace(
            self.control,
            name="the historical Vue toast fallback mounts exactly one real notification and withdraws it",
            host_states=(
                {"summary": "notice", "detail": "received", "shown": 1, "remaining": 0},
            ),
            measured_outcomes=({"shown": 1, "remaining": 0},),
        )
        refused = {
            "the scenario's word alone": {"unavailableBehaviors": ["S93"]},
            "another reading": {
                "unavailableBehaviors": ["S93"],
                "absences": {"S93": {"toast_add": "object"}},
            },
            "a reading of another form": {
                "unavailableBehaviors": ["S93"],
                "absences": {"S3": {"info_buttons": 0}},
            },
        }
        for label, state in refused.items():
            self.result = Qualification()
            candidate = replace(
                self.control, host_states=(state,), measured_outcomes=()
            )
            with self.subTest(label):
                self.assertEqual(self.compare(candidate), "Inconclusive")
                self.assertFalse(self.result.unavailable)
                self.assertIn(
                    "Missing absence evidence", self.result.gaps[0], self.result.gaps
                )
                self.assertIn(
                    "S93 is not shown absent by toast_add undefined",
                    self.result.gaps[0],
                )
        # A form the register does not declare optional is never excused, whatever was read.
        other = replace(
            self.control,
            name="installed queuePrompt observer chain sees the submitted prompt",
        )
        behaviors = sorted(claimed_behaviors("browser-queue-observer-chain"))
        self.control, self.result = other, Qualification()
        skipped = replace(
            other,
            host_states=(
                {
                    "unavailableBehaviors": behaviors,
                    "absences": {key: {"toast_add": "undefined"} for key in behaviors},
                },
            ),
            measured_outcomes=(),
        )
        self.assertEqual(self.compare(skipped), "Inconclusive")
        self.assertIn("is not a registered optional form", self.result.gaps[0])

    def test_unreached_contract_cannot_be_a_passing_result(self) -> None:
        candidate = replace(
            self.control, host_states=({"unreachedBehaviors": ["S172"]},)
        )
        self.assertEqual(self.compare(candidate), "Inconclusive")

    def test_missing_baseline_and_failure_elsewhere_do_not_hide_a_real_regression(
        self,
    ) -> None:
        self.assertEqual(
            self.compare(replace(self.control, error="browserType.launch: missing")),
            "Inconclusive",
        )
        self.assertEqual(
            self.compare(replace(self.control, error="Expected: 44\nReceived: 52")),
            "Incompatible",
        )
        self.assertEqual(len(self.result.regressions), 1)
        self.assertEqual(self.result.verdict(False), "Incompatible")

    def test_another_assertion_site_cannot_confirm_a_regression(self) -> None:
        self.assertEqual(
            self.compare(replace(self.control, line=900, error="failure")),
            "Inconclusive",
        )
        self.assertFalse(self.result.regressions)
