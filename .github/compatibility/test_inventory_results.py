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
"""Keep unreached host behaviors distinguishable in a real run's coverage report."""

import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from contract_cases import load_contracts
from inventory_results import (
    host_behavior_inventory,
    validate_inventory,
    write_inventory_results,
)
from report import Check


class HostBehaviorInventoryTests(unittest.TestCase):
    def test_shipped_inventory_resolves_against_all_owners_and_contracts(self):
        inventory = host_behavior_inventory()
        rules = {rule["id"]: rule for rule in load_contracts()}
        self.assertTrue(inventory)
        for rows in inventory.values():
            for row in rows:
                with self.subTest(behavior=row["id"]):
                    self.assertTrue(row["contracts"], "Bind an installed-host scenario")
                    repair_owners = {
                        owner for key in row["contracts"] for owner in rules[key]["owners"]
                    }
                    self.assertFalse(set(row["owners"]) - repair_owners, row["owners"])

    def test_invalid_owner_and_repeated_or_unknown_binding_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            (root / "owner.ts").touch()
            row = dict(
                id="S1",
                behavior="draw the title",
                upstream=["canvas"],
                applicability="native",
                evidence="measure the painted title",
                owners=["owner.ts"],
                contracts=["draw"],
            )
            for override in (
                dict(owners=["missing.ts"]),
                dict(owners=[str(root / "owner.ts")]),
                dict(contracts=["draw", "draw"]),
                dict(contracts=["typo"]),
            ):
                with self.subTest(override=override), self.assertRaises(ValueError):
                    validate_inventory({"Paint": [row | override]}, {"draw"}, root)
            with self.assertRaisesRegex(ValueError, "repeated host behavior"):
                validate_inventory({"Paint": [row, row]}, {"draw"}, root)

    def test_partial_shared_form_and_absent_checks_are_distinct(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            def behavior(key, *refs):
                return dict(
                    id=key,
                    behavior="paint",
                    owners=["renderer.ts"],
                    upstream=["native canvas"],
                    applicability="all",
                    evidence="inspect the pixels",
                    contracts=list(refs),
                )

            rows = [
                behavior("S1", "draw"),
                behavior("S1-labels", "draw"),
                behavior("S2"),
            ]
            rules = [dict(id="draw", test="draw", case_prefixes=["canvas", "vue"])]
            check = Check(
                "canvas draw",
                "chromium",
                "paint.live.ts",
                3,
                "unexpected color",
                ("trace.zip",),
                (("paint.live.ts:19", "S1-labels: expected blue, got red"),),
            )
            write_inventory_results(
                root,
                {"Canvas": rows},
                rules,
                ("chromium",),
                {"draw": [check]},
                {(check.name, check.browser): "New divergence"},
            )
            report = json.loads((root / "host-behavior-results.json").read_bytes())

            def observed(key):
                return report[key]["browsers"]["chromium"]

            self.assertEqual(
                observed("S2"), {"result": "No check assigned", "checks": []}
            )
            self.assertEqual(observed("S1")["result"], "Unverified")
            self.assertEqual(observed("S1")["checks"][1]["result"], "Not run")
            self.assertEqual(observed("S1-labels")["result"], "Failed on real Comfy")
            self.assertEqual(
                observed("S1-labels")["checks"][0]["failures"],
                [["paint.live.ts:19", "S1-labels: expected blue, got red"]],
            )
            self.assertEqual(
                observed("S1-labels")["checks"][0]["artifacts"], ["trace.zip"]
            )
            setup = {
                "unreachedBehaviors": ["S1-labels"],
                "stage": "load Vue",
                "observed": "missing module",
            }
            write_inventory_results(
                root,
                {"Canvas": rows},
                rules,
                ("chromium",),
                {"draw": [replace(check, host_states=(setup,))]},
                {},
            )
            partial = json.loads((root / "host-behavior-results.json").read_bytes())
            pending = partial["S1-labels"]["browsers"]["chromium"]
            self.assertEqual(pending["result"], "Unverified")
            self.assertEqual(pending["checks"][0]["unreached"], [setup])
            missing = {
                "unavailableBehaviors": ["S1-labels"],
                "capability": "optional native form",
            }
            write_inventory_results(
                root,
                {"Canvas": rows},
                rules,
                ("chromium",),
                {"draw": [replace(check, host_states=(missing,))]},
                {},
            )
            results = json.loads((root / "host-behavior-results.json").read_bytes())
            self.assertEqual(
                results["S1-labels"]["browsers"]["chromium"]["checks"][0]["result"],
                "Unavailable on this host",
            )
