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
"""Prove that true flags, a control's neighbor and assumed node IDs are never admitted."""

from __future__ import annotations

import copy
import unittest
from dataclasses import replace
from typing import Any

from contract_cases import load_contracts
from qualification import Qualification
from report import Check, observation_gap, record_behavior
from reviewed_findings import MEASURED_DRIFT, ReviewLedger, steady_fingerprint
from witness import (
    LIVE,
    PRESERVED,
    REASSIGNED,
    SIMULATED,
    AddressClaim,
    address_claim,
    evidence_gap,
    exercised_conditions,
)

RULES = load_contracts()
REQUIRED = [rule for rule in RULES if rule.get("required_outcomes")]
NESTED = next(rule for rule in RULES if rule["id"] == "nested-model-selection-owner")


def lane(name: str) -> dict[str, str]:
    """Describe one compared host."""
    return {"name": name, "core": "a" * 40, "frontend": "1.47.11"}


def witnesses_for(rule: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Build the smallest measurements that satisfy every state and subject a rule declares."""
    recorded: dict[str, list[dict[str, Any]]] = {}
    for outcome, declared in rule["witnesses"].items():
        for context in declared["contexts"]:
            for subject in declared["subjects"]:
                width = declared.get("min_widths", {}).get(
                    subject, declared.get("min_width", 1)
                )
                witness: dict[str, Any] = {
                    "context": dict(context),
                    "subject": subject,
                    "receiver": subject,
                    "width": width,
                    "height": 20,
                }
                if subject in declared.get("effects", ()):
                    witness |= {
                        "requested": "asked",
                        "observed": ["asked"] * len(declared["readbacks"]),
                    }
                recorded.setdefault(outcome, []).append(witness)
    return recorded


def conditions_for(rule: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Build the record of a run that went through every declared step and nothing else."""
    return copy.deepcopy(exercised_conditions(rule))


def capture(rule: dict[str, Any], witnesses: object = None, **state: object) -> Check:
    """Build a passing scenario with one raw measurement and its projection."""
    recorded = witnesses_for(rule) if witnesses is None else witnesses
    if rule["id"] == "toolbar-native-actions":
        state = {
            "offered": True,
            "initial": ["menu"],
            "settled": ["menu"],
            "states": ["ready"],
            **state,
        }
    if rule["id"] == "native-denoise-width":
        state = {"widths": [100, 80], **state}
    return Check(
        rule["test"],
        "firefox",
        "Sugar/tests/comfy_contract/integration/example.live.ts",
        10,
        "",
        (),
        (),
        host_states=({"id": "7", "witnesses": recorded, **state},),
        measured_outcomes=(dict.fromkeys(rule["required_outcomes"], True),),
    )


def first(rule: dict[str, Any]) -> tuple[str, dict[str, Any], str]:
    """Name one outcome, its first declared state and a subject that owes an effect if any."""
    outcome = rule["required_outcomes"][0]
    declared = rule["witnesses"][outcome]
    subject = (declared.get("effects") or declared["subjects"])[0]
    return outcome, declared, subject


def altered(rule: dict[str, Any], **change: object) -> Check:
    """Change every witness of the first outcome's first subject in its first state."""
    outcome, declared, subject = first(rule)
    recorded = witnesses_for(rule)
    for item in recorded[outcome]:
        if item["subject"] == subject and item["context"] == declared["contexts"][0]:
            item.update(change)
    return capture(rule, recorded)


class ContractEvidenceTests(unittest.TestCase):
    """Exercise evidence declarations without asking a live run what is required."""

    def test_every_measurement_is_owed_without_a_counterpart(self) -> None:
        for rule in RULES:
            proof = rule["evidence"]
            bare = Check(rule["test"], "chromium", "example", 1, "", (), ())
            with self.subTest(rule["id"]):
                self.assertEqual(
                    observation_gap(bare, rule) is None, proof["kind"] == "assertion"
                )

    def test_saved_file_identity_authority_and_effect_are_independent(self) -> None:
        rule = next(r for r in RULES if r["id"] == "desktop-saved-file-freshness")
        for authority in ("file", "checkpoint"):
            before = {
                "active": "file",
                "paths": ["file", "peer"],
                "modified": 10,
                "temporary": False,
                "title": "Native file swatch swatch",
            }
            title = (
                before["title"] if authority == "file" else "Desktop recovery swatch"
            )
            same = {"active": True, "peers": True}
            state = {
                "before": before,
                "actual": {**before, "title": title},
                "same": same,
                "file": {"path": "file", "modified": 10},
                "capturedAt": 9 if authority == "file" else 11,
                "authority": authority,
            }
            outcome = {
                "same": same,
                "active": True,
                "title": title,
                "authority": authority,
                "orderPreserved": True,
            }
            check = Check(
                authority + " " + rule["test"],
                "chromium",
                "example",
                1,
                "",
                (),
                (),
                host_states=(state,),
                measured_outcomes=(outcome,),
            )
            self.assertIsNone(observation_gap(check, rule))
            for changed in (
                {"actual": {**before, "active": "peer"}},
                {"actual": {**before, "paths": ["peer", "file"]}},
                {"same": {"active": True, "peers": False}},
                {"capturedAt": 10},
                {"authority": "other"},
                {"file": {}},
            ):
                self.assertIsNotNone(
                    observation_gap(
                        replace(check, host_states=({**state, **changed},)), rule
                    )
                )
            for key in outcome:
                partial = {k: v for k, v in outcome.items() if k != key}
                self.assertIsNotNone(
                    observation_gap(replace(check, measured_outcomes=(partial,)), rule)
                )


class RequiredEvidenceTests(unittest.TestCase):
    """Every required outcome stands on measurements the register reviewed, never on its flag."""

    def test_every_required_outcome_has_a_reviewed_rule(self) -> None:
        self.assertEqual(
            [rule["id"] for rule in REQUIRED],
            [
                "toolbar-substitute-input",
                "toolbar-native-input",
                "toolbar-native-actions",
                "toolbar-litegraph-replay",
                "native-denoise-width",
            ],
        )
        for rule in REQUIRED:
            self.assertEqual(set(rule["witnesses"]), set(rule["required_outcomes"]))
            for declared in rule["witnesses"].values():
                self.assertTrue(declared["contexts"] and declared["subjects"])
                self.assertLessEqual(
                    set(declared.get("effects", ())), set(declared["subjects"])
                )
                if declared.get("effects"):
                    self.assertTrue(declared["readbacks"])
                    self.assertEqual(
                        len(declared["readbacks"]), len(set(declared["readbacks"]))
                    )

    def test_measurements_that_satisfy_the_register_are_admitted(self) -> None:
        for rule in REQUIRED:
            with self.subTest(rule["id"]):
                self.assertIsNone(evidence_gap(capture(rule), rule))

    def test_true_flags_without_the_measured_subject_are_refused(self) -> None:
        for rule in REQUIRED:
            outcome, declared, subject = first(rule)
            flags = dict.fromkeys(rule["required_outcomes"], True)
            wrong_subject = replace(
                capture(rule), host_states=({"subject": "other", "width": 0},)
            )
            refused = {
                "wrong subject with the same flags": wrong_subject,
                "no witnesses": capture(rule, {}),
                "witnesses of another outcome only": capture(
                    rule, {"unrelated": witnesses_for(rule)[outcome]}
                ),
                "another control received the action": altered(
                    rule, receiver="neighbor"
                ),
                "nothing under the control": altered(rule, receiver=""),
                "zero width": altered(rule, width=0),
                "width is true": altered(rule, width=True),
                "infinite width": altered(rule, width=float("inf")),
                "zero height": altered(rule, height=0),
                "missing height": altered(rule, height=None),
                "negative height": altered(rule, height=-1),
                "boolean height": altered(rule, height=True),
                "invalid clipping flag": altered(rule, clipped="false"),
                "clipped": altered(rule, clipped=True),
                "another state": altered(rule, context={"elsewhere": True}),
                "false flag": replace(
                    capture(rule), measured_outcomes=({**flags, outcome: False},)
                ),
                "integer flag": replace(
                    capture(rule), measured_outcomes=({**flags, outcome: 1},)
                ),
                "no projection": replace(capture(rule), measured_outcomes=()),
                "two projections": replace(
                    capture(rule), measured_outcomes=(flags, flags)
                ),
                "empty measurement": replace(capture(rule), host_states=({},)),
            }
            if subject in declared.get("effects", ()):
                refused |= {
                    "a different value was read back": altered(
                        rule, observed=["asked", "other"]
                    ),
                    "nothing was read back": altered(rule, observed=[]),
                    "no value was asked for": altered(rule, requested=None),
                    "1 read back for true": altered(rule, requested=True, observed=[1]),
                }
            for label, check in refused.items():
                with self.subTest(rule["id"], case=label):
                    self.assertIsNotNone(evidence_gap(check, rule))

    def test_field_edits_need_both_live_and_serialized_values(self) -> None:
        """An empty request or one surviving reading cannot prove an edit."""
        rule = next(r for r in REQUIRED if r["id"] == "toolbar-native-input")
        for invalid in ("", "  ", {}, [], True, float("inf"), None):
            with self.subTest(request=invalid):
                self.assertIsNotNone(
                    evidence_gap(
                        altered(rule, requested=invalid, observed=[invalid, invalid]),
                        rule,
                    )
                )
        self.assertIsNotNone(evidence_gap(altered(rule, observed=["asked"]), rule))
        self.assertIsNone(
            evidence_gap(altered(rule, requested=0, observed=[0, 0]), rule)
        )

    def test_readbacks_follow_the_action_and_the_restored_widget(self) -> None:
        """An action has one acknowledgement and the restored spinbox has three views."""
        actions = next(r for r in REQUIRED if r["id"] == "toolbar-native-actions")
        self.assertIsNone(evidence_gap(altered(actions, observed=["asked"]), actions))
        denoise = next(r for r in REQUIRED if r["id"] == "native-denoise-width")
        measurements = witnesses_for(denoise)
        spin = next(w for w in measurements["restored"] if w["subject"] == "spinbutton")
        self.assertEqual(len(spin["observed"]), 3)
        spin["observed"].pop()
        self.assertIsNotNone(evidence_gap(capture(denoise, measurements), denoise))

    def test_an_undeclared_subject_cannot_fail_or_replace_a_declared_one(self) -> None:
        for rule in REQUIRED:
            outcome, declared, subject = first(rule)
            recorded = witnesses_for(rule)
            # A compact Denoise slider is hidden at no width while its spinbox stays usable.
            recorded[outcome].append(
                {
                    "context": dict(declared["contexts"][0]),
                    "subject": "undeclared part",
                    "receiver": "",
                    "width": 0,
                    "height": 0,
                }
            )
            with self.subTest(rule["id"]):
                self.assertIsNone(evidence_gap(capture(rule, recorded), rule))

    def test_a_valid_style_difference_is_admitted(self) -> None:
        for rule in REQUIRED:
            recorded = witnesses_for(rule)
            for index, item in enumerate(
                w for items in recorded.values() for w in items
            ):
                item["width"] += 37 + index
                item["height"] = 44
                item["context"]["theme"] = "another reviewed style"
            with self.subTest(rule["id"]):
                self.assertIsNone(evidence_gap(capture(rule, recorded), rule))

    def test_a_contract_without_required_outcomes_owes_no_witness(self) -> None:
        rule = next(rule for rule in RULES if not rule.get("required_outcomes"))
        bare = Check(rule["test"], "chromium", "source", 1, "", (), ())
        self.assertIsNone(evidence_gap(bare, rule))

    def test_the_report_blocks_the_lane_whose_evidence_is_refused(self) -> None:
        for rule in REQUIRED:
            good = capture(rule)
            cases = {
                "candidate": (good, altered(rule, receiver="neighbor")),
                "control": (altered(rule, width=0), good),
            }
            for label, (control, candidate) in cases.items():
                result = Qualification()
                record_behavior(
                    result, lane("control"), control, None, RULES, ReviewLedger({})
                )
                before = len(result.gaps)
                record_behavior(
                    result,
                    lane("candidate"),
                    candidate,
                    control,
                    RULES,
                    ReviewLedger({}),
                )
                with self.subTest(rule["id"], refused=label):
                    self.assertGreater(len(result.gaps), before)
                    self.assertIn("Missing required evidence", result.gaps[-1])
                    self.assertFalse(result.regressions)
                    self.assertEqual(result.verdict(True), "Inconclusive")


def loader_observation() -> tuple[dict[str, Any], dict[str, Any]]:
    """Return a pair of independently selected models and the reloaded choices."""
    files = ["first.safetensors", "second.safetensors"]
    state = {
        "setup": files,
        "changes": files,
        "requestedLocalId": 241,
        "addressMode": "preserved",
        "precondition": {"mounted": True},
        "prompt": files,
        "reloaded": files,
        "reloadedPrompt": files,
    }
    outcome = {
        "bothMounted": True,
        "distinctGraphs": True,
        "distinctRoot": True,
        "first": [True, True],
        "final": files,
        "prompt": True,
        "reloaded": files,
        "reloadedAddresses": True,
        "reloadedPrompt": True,
    }
    return state, outcome


def addressed(
    actual: object = (241, 242),
    graphs: object = ("graph-north", "graph-south"),
    source: object = LIVE,
    requested: object = (241, 241),
    **outcome: object,
) -> Check:
    """Build the nested-loader scenario with the IDs a host returned for two requested 241s."""
    state, shown = loader_observation()
    record = {
        "requested": list(requested) if isinstance(requested, tuple) else requested,
        "actual": list(actual) if isinstance(actual, tuple) else actual,
        "graphs": list(graphs) if isinstance(graphs, tuple) else graphs,
        "source": source,
    }
    return Check(
        "two native loader pickers with the same local ID apply only to their own Cube",
        "chromium",
        "Sugar/tests/comfy_contract/integration/native-model-and-seed-fields.live.ts",
        164,
        "",
        (),
        (),
        host_states=(
            {**state, "addresses": {k: v for k, v in record.items() if v is not None}},
        ),
        measured_outcomes=({**shown, **outcome},),
    )


class NestedLoaderAddressTests(unittest.TestCase):
    """nested-model-selection-owner: shared-ID coverage needs equal IDs a host kept apart."""

    def claim(self, check: Check) -> AddressClaim | str | None:
        return address_claim(check, NESTED)

    def test_the_register_requests_one_local_id_twice(self) -> None:
        self.assertEqual(NESTED["addresses"], {"requested": [241, 241]})

    def test_a_renumbered_duplicate_is_not_shared_id_coverage(self) -> None:
        for actual in ((241, 242), (241, 243), ("241", "242"), (300, 300)):
            claim = self.claim(addressed(actual))
            with self.subTest(actual=actual):
                assert isinstance(claim, AddressClaim)
                self.assertEqual(claim.mode, REASSIGNED)
                self.assertFalse(claim.shared_on_host)
                self.assertEqual(claim.requested, ("241", "241"))
                self.assertEqual(claim.actual, tuple(str(i) for i in actual))

    def test_missing_actual_ids_are_refused(self) -> None:
        for actual in (None, [], [241], [241, None], [241, ""], [241, 242, 243], "241"):
            with self.subTest(actual=actual):
                self.assertEqual(
                    self.claim(addressed(actual)), "actual node IDs are missing"
                )
        bare = replace(addressed(), host_states=({"setup": []},))
        self.assertEqual(self.claim(bare), "no address record")
        self.assertEqual(
            self.claim(replace(addressed(), host_states=())), "no address record"
        )

    def test_equal_ids_count_only_in_distinct_graphs(self) -> None:
        kept = self.claim(addressed((241, 241)))
        assert isinstance(kept, AddressClaim)
        self.assertEqual((kept.mode, kept.source), (PRESERVED, LIVE))
        self.assertTrue(kept.shared_on_host)
        self.assertEqual(kept.graphs, ("graph-north", "graph-south"))
        self.assertEqual(
            self.claim(addressed((241, 241), graphs=("graph-north", "graph-north"))),
            "equal IDs were not in distinct graphs",
        )
        for graphs in (None, [], ["graph-north"], ["graph-north", ""]):
            with self.subTest(graphs=graphs):
                self.assertEqual(
                    self.claim(addressed((241, 241), graphs=graphs)),
                    "graph identities are missing",
                )

    def test_requested_ids_and_source_must_be_recorded(self) -> None:
        self.assertEqual(
            self.claim(addressed(requested=(241, 242))),
            "requested IDs differ from the register",
        )
        self.assertEqual(
            self.claim(addressed(requested=None)),
            "requested IDs differ from the register",
        )
        for source in (None, "", "recorded", True):
            with self.subTest(source=source):
                self.assertEqual(
                    self.claim(addressed(source=source)), "evidence source is missing"
                )

    def test_simulated_and_live_results_stay_apart(self) -> None:
        results = {
            (source, actual): self.claim(addressed(actual, source=source))
            for source in (LIVE, SIMULATED)
            for actual in ((241, 241), (241, 242))
        }
        described = set()
        for (source, actual), claim in results.items():
            assert isinstance(claim, AddressClaim)
            self.assertEqual(claim.source, source)
            self.assertEqual(
                claim.shared_on_host, source == LIVE and actual == (241, 241)
            )
            described.add((claim.source, claim.mode))
        self.assertEqual(len(described), 4)

    def judged(
        self, control: Check, candidate: Check, reviewed: dict[str, str] | None = None
    ) -> tuple[Qualification, ReviewLedger]:
        result, ledger = Qualification(), ReviewLedger(reviewed or {})
        record_behavior(result, lane("control"), control, None, RULES, ledger)
        record_behavior(result, lane("candidate"), candidate, control, RULES, ledger)
        return result, ledger

    def test_the_report_names_each_host_result_by_mode(self) -> None:
        result, _ = self.judged(addressed((241, 242)), addressed((241, 243)))
        self.assertEqual(result.verdict(True), "Compatible")
        self.assertEqual(
            [(c["host"], c["mode"], c["source"], c["actual"]) for c in result.claims],
            [
                ("control", REASSIGNED, LIVE, ["241", "242"]),
                ("candidate", REASSIGNED, LIVE, ["241", "243"]),
            ],
        )
        summary = result.summary(
            "https://example.test/run", complete=True, scoped=False
        )
        self.assertIn(
            "### Conditions not exercised\n\n- nested-model-selection-owner · shared local ID"
            " · reassigned · control (chromium), candidate (chromium)",
            summary,
        )
        kept, _ = self.judged(addressed((241, 241)), addressed((241, 241)))
        self.assertEqual({c["mode"] for c in kept.claims}, {PRESERVED})
        self.assertNotIn(
            "Conditions not exercised",
            kept.summary("https://example.test/run", complete=True, scoped=False),
        )

    def test_the_report_blocks_a_pass_without_host_ids(self) -> None:
        refused = {
            "missing actual IDs": addressed(None),
            "no address record": replace(addressed(), host_states=({"setup": []},)),
            "simulated IDs": addressed((241, 241), source=SIMULATED),
            "equal IDs in one graph": addressed((241, 241), graphs=("one", "one")),
        }
        for label, candidate in refused.items():
            result, _ = self.judged(addressed((241, 242)), candidate)
            with self.subTest(label):
                self.assertEqual(result.verdict(True), "Inconclusive")
                self.assertIn("Missing address evidence", result.gaps[-1])
                self.assertEqual([c["host"] for c in result.claims], ["control"])
                self.assertFalse(result.regressions)

    def test_a_host_that_changes_mode_is_reviewed(self) -> None:
        result, ledger = self.judged(addressed((241, 242)), addressed((241, 241)))
        self.assertEqual(result.verdict(True), "Incompatible")
        self.assertIn(
            "node IDs reassigned on the control and preserved here",
            result.regressions[0].observed,
        )
        self.assertEqual(len(ledger.unreviewed()), 1)
        self.assertEqual([c["mode"] for c in result.claims], [REASSIGNED, PRESERVED])

    def test_only_a_review_of_the_mode_change_itself_accepts_it(self) -> None:
        control, candidate = addressed((241, 242)), addressed((241, 241))
        varying = steady_fingerprint(
            MEASURED_DRIFT, [candidate.name, candidate.browser]
        )
        result, ledger = self.judged(control, candidate, {varying: "values vary"})
        self.assertEqual(result.verdict(True), "Incompatible")
        (finding,) = ledger.unreviewed()
        accepted, ledger = self.judged(
            control, candidate, {finding.fingerprint: "the host kept both IDs"}
        )
        self.assertEqual(accepted.verdict(True), "Compatible")
        self.assertFalse(ledger.unreviewed())
        self.assertEqual([c["mode"] for c in accepted.claims], [REASSIGNED, PRESERVED])

    def test_a_failed_scenario_claims_nothing(self) -> None:
        broken = replace(addressed(None), error="Expected own loader")
        result, _ = self.judged(addressed((241, 242)), broken)
        self.assertEqual([c["host"] for c in result.claims], ["control"])
        self.assertEqual(result.verdict(True), "Incompatible")

    def test_address_rules_leave_other_contracts_alone(self) -> None:
        other = copy.deepcopy(REQUIRED[0])
        self.assertIsNone(address_claim(addressed(None), other))
        self.assertIsNone(address_claim(addressed(None), None))


if __name__ == "__main__":
    unittest.main()
