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
"""Prove that a selected scenario counts only for the conditions its own record shows."""

from __future__ import annotations

from datetime import date
import unittest
from typing import Any

from contract_cases import load_contracts
from qualification import Qualification
from report import Check, record_behavior
from reviewed_findings import ReviewLedger
from test_witness import conditions_for, lane
from witness import (
    EXERCISED,
    UNPROVEN,
    condition_gap,
    exercised_conditions,
    unproven_conditions,
)

REGISTER = load_contracts()


def contract(name: str, **conditions: dict[str, Any]) -> dict[str, Any]:
    """Declare one contract whose scenario owes the given conditions."""
    return {
        "id": name,
        "test": f"{name} scenario",
        "owners": ["frontend/comfyui/ui/example.ts"],
        "assumption": f"{name} holds on the installed host.",
        "repair": f"Inspect {name}.",
        "conditions": conditions,
    }


LANGUAGE = contract(
    "translated-toolbar",
    language={
        "steps": [
            {"locale": "en", "label": "Workflow actions"},
            {"locale": "es", "label": "Acciones del flujo de trabajo"},
            {"locale": "en", "label": "Workflow actions"},
        ]
    },
)
RESTART = contract(
    "surviving-page",
    restart={
        "steps": [
            {"revision": 8, "shown": "1.0.0"},
            {"restarted": True, "revision": 1, "shown": "1.1.0"},
        ]
    },
)
NAMES = contract(
    "stored-names",
    names={
        "steps": [
            {"asked": "Sky Blue.txt", "listed": ["Sky Blue.txt"]},
            {"asked": "Sky%20Blue.txt", "listed": ["Sky Blue.txt", "Sky%20Blue.txt"]},
        ]
    },
)
LOCAL = [LANGUAGE, RESTART, NAMES]


def ran(rule: dict[str, Any], conditions: object = None, error: str = "") -> Check:
    """Build one scenario result holding the given record of its conditions."""
    shown = conditions_for(rule) if conditions is None else conditions
    return Check(
        rule["test"],
        "chromium",
        "Sugar/tests/comfy_contract/integration/example.live.ts",
        10,
        error,
        (),
        (),
        host_states=({"conditions": shown},),
    )


def judged(
    *pairs: tuple[Check, Check], contracts: list[dict[str, Any]] | None = None
) -> Qualification:
    """Judge each control and candidate pair of one comparison."""
    result, ledger = Qualification(), ReviewLedger({})
    rules = LOCAL if contracts is None else contracts
    for control, _ in pairs:
        record_behavior(result, lane("control"), control, None, rules, ledger)
    for control, candidate in pairs:
        record_behavior(result, lane("candidate"), candidate, control, rules, ledger)
    return result


class ConditionRecordTests(unittest.TestCase):
    """A declared step is shown by the values read back from the host, in the declared order."""

    def test_a_record_of_every_step_is_admitted(self) -> None:
        for rule in LOCAL:
            with self.subTest(rule["id"]):
                self.assertIsNone(condition_gap(ran(rule), rule))

    def test_steps_recorded_between_the_declared_ones_are_ignored(self) -> None:
        shown = conditions_for(LANGUAGE)
        shown["language"].insert(1, {"locale": "fr", "label": "Actions"})
        shown["language"][0]["row"] = "44px"
        self.assertIsNone(condition_gap(ran(LANGUAGE, shown), LANGUAGE))

    def test_each_omitted_step_is_named(self) -> None:
        for rule in LOCAL:
            (name, steps), *_ = exercised_conditions(rule).items()
            for index in range(len(steps)):
                shown = conditions_for(rule)
                # A step equal to an earlier one is still owed after it: order is part of it.
                del shown[name][index:]
                with self.subTest(rule["id"], omitted=index):
                    self.assertIn(
                        f"{name} did not reach",
                        condition_gap(ran(rule, shown), rule) or "",
                    )

    def test_steps_out_of_order_are_not_the_condition(self) -> None:
        shown = conditions_for(RESTART)
        shown["restart"].reverse()
        self.assertEqual(
            condition_gap(ran(RESTART, shown), RESTART),
            "restart did not reach restarted True, revision 1, shown 1.1.0",
        )

    def test_a_missing_record_is_refused(self) -> None:
        absent: list[tuple[object, str]] = [
            ("en, es, en", "no condition record"),
            ({}, "language was not exercised"),
            ({"language": "en, es, en"}, "language was not exercised"),
        ]
        for shown, reason in absent:
            with self.subTest(shown=shown):
                self.assertEqual(condition_gap(ran(LANGUAGE, shown), LANGUAGE), reason)
        bare = Check(LANGUAGE["test"], "chromium", "example.live.ts", 1, "", (), ())
        self.assertEqual(condition_gap(bare, LANGUAGE), "no condition record")

    def test_values_are_compared_exactly(self) -> None:
        for value in (1, "true", "True", None):
            shown = conditions_for(RESTART)
            shown["restart"][1]["restarted"] = value
            with self.subTest(value=value):
                self.assertIsNotNone(condition_gap(ran(RESTART, shown), RESTART))

    def test_a_contract_without_conditions_owes_no_record(self) -> None:
        plain = contract("plain")
        self.assertIsNone(condition_gap(ran(plain, {}), plain))
        self.assertIsNone(condition_gap(ran(plain, {}), None))


class ConditionVerdictTests(unittest.TestCase):
    """An omitted condition withholds its own contract's proof and no other."""

    def test_a_healthy_control_and_candidate_are_compatible(self) -> None:
        result = judged(*((ran(rule), ran(rule)) for rule in LOCAL))
        self.assertEqual(result.verdict(True), "Compatible")
        self.assertEqual(
            {(c["host"], c["contract"], c["claim"], c["mode"]) for c in result.claims},
            {
                (host, rule["id"], name, EXERCISED)
                for host in ("control", "candidate")
                for rule in LOCAL
                for name in rule["conditions"]
            },
        )
        self.assertNotIn(
            "Conditions not exercised",
            result.summary("https://example.test/run", complete=True, scoped=False),
        )

    def test_a_translated_only_regression_blocks_only_the_translated_claim(
        self,
    ) -> None:
        english = conditions_for(LANGUAGE)
        english["language"][1]["label"] = "Workflow actions"
        result = judged(
            (ran(LANGUAGE), ran(LANGUAGE, english)),
            (ran(RESTART), ran(RESTART)),
            (ran(NAMES), ran(NAMES)),
        )
        self.assertEqual(result.verdict(True), "Inconclusive")
        self.assertEqual(
            result.gaps,
            [
                "candidate — Missing condition evidence for translated-toolbar scenario"
                " (chromium) · language did not reach locale es, label Acciones del flujo"
                " de trabajo"
            ],
        )
        claimed = {(c["host"], c["contract"]) for c in result.claims}
        self.assertNotIn(("candidate", "translated-toolbar"), claimed)
        self.assertLessEqual(
            {
                ("control", "translated-toolbar"),
                ("candidate", "surviving-page"),
                ("candidate", "stored-names"),
            },
            claimed,
        )

    def test_a_scenario_that_fails_on_the_translation_is_a_regression(self) -> None:
        reached = {"language": conditions_for(LANGUAGE)["language"][:1]}
        broken = ran(LANGUAGE, reached, error="Expected: Acciones del flujo de trabajo")
        result = judged((ran(LANGUAGE), broken))
        self.assertEqual(result.verdict(True), "Incompatible")
        self.assertEqual(
            [(r.host.split(" · ")[0], r.scenario) for r in result.regressions],
            [("candidate", LANGUAGE["test"])],
        )
        self.assertFalse(result.gaps)
        self.assertEqual({c["host"] for c in result.claims}, {"control"})

    def test_a_lower_revision_after_restart_must_be_shown(self) -> None:
        stale = conditions_for(RESTART)
        stale["restart"][1]["shown"] = "1.0.0"
        never = {"restart": conditions_for(RESTART)["restart"][:1]}
        for label, shown in {"kept the old state": stale, "no restart": never}.items():
            result = judged((ran(RESTART), ran(RESTART, shown)))
            with self.subTest(label):
                self.assertEqual(result.verdict(True), "Inconclusive")
                self.assertEqual(len(result.gaps), 1)
                self.assertIn(
                    "restart did not reach restarted True, revision 1, shown 1.1.0",
                    result.gaps[0],
                )

    def test_names_that_converge_are_not_exact_filename_identity(self) -> None:
        converged = conditions_for(NAMES)
        converged["names"][1]["listed"] = ["Sky Blue.txt"]
        decoded = conditions_for(NAMES)
        decoded["names"][1]["asked"] = "Sky Blue.txt"
        for label, shown in {"one file": converged, "decoded name": decoded}.items():
            result = judged((ran(NAMES), ran(NAMES, shown)))
            with self.subTest(label):
                self.assertEqual(result.verdict(True), "Inconclusive")
                self.assertIn(
                    "names did not reach asked Sky%20Blue.txt", result.gaps[0]
                )

    def test_an_unproven_condition_is_named_and_never_claimed(self) -> None:
        owed = (
            "No scenario restarts the backend under an open page. "
            "Reviewed by SugarCubes updater by 2027-03-31."
        )
        rule = contract(
            "surviving-page",
            delivery={"steps": [{"revision": 8}]},
            restart={
                "unproven": {
                    "reason": "No scenario restarts the backend under an open page.",
                    "owner": "SugarCubes updater",
                    "review_by": date(2027, 3, 31),
                }
            },
        )
        result = judged((ran(rule), ran(rule)), contracts=[rule])
        self.assertEqual(result.verdict(True), "Compatible")
        self.assertEqual(
            [(c["claim"], c["mode"], c.get("note")) for c in result.claims],
            [("delivery", EXERCISED, None), ("restart", UNPROVEN, owed)] * 2,
        )
        summary = result.summary(
            "https://example.test/run", complete=True, scoped=False
        )
        self.assertIn(
            f"### Conditions not exercised\n\n- surviving-page · restart · unproven · {owed}",
            summary,
        )
        self.assertEqual(summary.count(owed), 1)


class RegisteredConditionTests(unittest.TestCase):
    """The register names what each scenario's pass covers and what it does not."""

    def test_the_selected_cases_declare_their_conditions(self) -> None:
        declared = {
            rule["id"]: (
                sorted(exercised_conditions(rule)),
                sorted(unproven_conditions(rule)),
            )
            for rule in REGISTER
            if rule.get("conditions")
        }
        self.assertEqual(
            declared,
            {
                "substitute-toolbar": (
                    ["language"],
                    ["hidden-first-toolbar", "other-locales"],
                ),
                "updater-worker-websocket": (
                    ["delivery", "restart"],
                    ["process-replacement"],
                ),
                "wildcard-storage": (["names"], ["encoded-names", "stalled-response"]),
                "prompt-spelling-preferences": (
                    ["missing-dictionary", "persistence"],
                    ["dictionary-parts"],
                ),
                "public-route-resolution": ([], ["similar-namespace"]),
                "native-file-view": ([], ["path-prefix"]),
                "live-ui-registry-replacement": ([], ["store-replaced-during-change"]),
                "toolbar-native-actions": ([], ["hosted-rollout"]),
                "settings-native-rebind": (["rebinding"], []),
                "graph-widget-clip-edge": (["frame"], []),
                "scene-press-shares-seed": (["presses"], []),
                "scene-press-shares-unseeded-draw": (["presses"], []),
                "background-model-choice-refresh": (["refresh"], []),
                "model-search-worker": (["search"], []),
                "model-picker-file-identity": (["identity"], []),
            },
        )

    def test_every_registered_step_is_owed(self) -> None:
        for rule in REGISTER:
            for name, steps in exercised_conditions(rule).items():
                self.assertIsNone(condition_gap(ran(rule), rule))
                for index in range(len(steps)):
                    shown = conditions_for(rule)
                    del shown[name][index:]
                    with self.subTest(rule["id"], condition=name, omitted=index):
                        self.assertIsNotNone(condition_gap(ran(rule, shown), rule))


if __name__ == "__main__":
    unittest.main()
