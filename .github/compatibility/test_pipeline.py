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
"""Carry healthy and faulty host captures from the selection to the outputs a release reads.

Each case runs what a change preview runs: the selection is planned into a host matrix, every
scheduled host and browser leaves the raw shard its job uploads, and the report's entry point
assembles and judges them and writes the outputs the workflow's last step fails on. Only the
host is replaced, by the capture it would have left. One case per failure class shows where the
failure becomes decisive, beside the healthy run that passes with the same inputs.
"""

from __future__ import annotations

import base64
import copy
import json
import shutil
import tempfile
import tomllib
import unittest
from collections.abc import Callable
from contextlib import chdir
from pathlib import Path
from typing import Any
from unittest.mock import patch

import proven
from contract_cases import SUPPORT, load_contracts
from first_alert import first_difference, load_shard
from releases import plan_matrix
from report import main as report_main, observation_digest
from shards import lane_contracts, write
from test_witness import conditions_for, loader_observation, witnesses_for

RULES = {rule["id"]: rule for rule in load_contracts()}
TOOLBAR = "toolbar-native-input"
LANGUAGE = "substitute-toolbar"
NESTED = "nested-model-selection-owner"
FALLBACK = "legacy-mounted-vue-toast"
QUEUE = "browser-queue-observer-chain"
SELECTED = (TOOLBAR, LANGUAGE, NESTED, FALLBACK, QUEUE)
# A contract registers a fragment of its scenario's title; these are whole titles.
TITLES = {
    FALLBACK: "the historical Vue toast fallback mounts exactly one real notification"
    " and withdraws it",
    QUEUE: "installed queuePrompt observer chain sees the submitted prompt",
}
SPEC_OF = {
    contract: spec
    for spec, contracts in json.loads(
        (SUPPORT / "scenario-files.json").read_bytes()
    ).items()
    for contract in contracts
}
CONTROL = {
    "name": "control",
    **json.loads((SUPPORT / "control.json").read_text(encoding="utf-8")),
}
CANDIDATE = {"name": "candidate", "core": "c" * 40, "frontend": "9.9.9"}


Case = dict[str, Any]
Fault = Callable[[str, str, str, Case], Case | None]


def title(contract: str) -> str:
    """The scenario title a contract's case runs under."""
    return TITLES.get(contract, str(RULES[contract]["test"]))


def healthy(contract: str) -> Case:
    """The capture a scenario leaves when the host shows everything its contract names."""
    rule = RULES[contract]
    state: dict[str, Any] = {"measured": contract}
    outcome: dict[str, Any] | None = {"shown": contract}
    if contract == QUEUE:
        state = {
            "phases": [
                "captured",
                "prepared",
                "accepted",
                "captured",
                "prepared",
                "rejected",
            ],
            "matched": True,
            "rejected": True,
            "retained": True,
            "calls": 3,
            "distinct": True,
            "errors": [],
        }
        outcome = copy.deepcopy(state)
    elif contract == FALLBACK:
        outcome = {"shown": 1, "remaining": 0}
        state = {"summary": "notification", "detail": "received", **outcome}
    elif contract == LANGUAGE:
        state, outcome = {"landmarks": {"toolbar": True}}, None
    elif contract == TOOLBAR:
        state = {"id": "7"}
    elif contract == NESTED:
        state, outcome = loader_observation()
    if "witnesses" in rule:
        state["witnesses"] = witnesses_for(rule)
        outcome = dict.fromkeys(rule["required_outcomes"], True)
    if "conditions" in rule:
        state["conditions"] = conditions_for(rule)
    if "addresses" in rule:
        requested = rule["addresses"]["requested"]
        state["addresses"] = {
            "requested": requested,
            "actual": requested,
            "graphs": ["root", "subgraph"],
            "source": "live",
        }
    return {"status": "passed", "error": "", "state": state, "outcome": outcome}


def inventory() -> dict[str, object]:
    """The source inventory a control job records, reduced to the registered interactions."""
    ownership = tomllib.loads(
        (SUPPORT / "host-ownership.toml").read_text(encoding="utf-8")
    )
    return {
        "host-interfaces": [
            {
                **{key: item[key] for key in ("name", "owner", "behavior", "fixtures")},
                "live_contracts": [],
            }
            for item in ownership["interaction"]
        ],
        "ownership-review": {"bundled_theme_properties": {}},
        "touch-points": [],
    }


def attachment(name: str, value: object) -> dict[str, str]:
    """Attach a measurement the way the installed scenario does."""
    return {
        "name": "measured-host-" + name,
        "body": base64.b64encode(json.dumps(value).encode()).decode(),
        "contentType": "application/json",
    }


def at(
    host: str | None,
    contract: str,
    change: Callable[[Case], Case | None],
    browser: str | None = None,
) -> Fault:
    """Alter one contract's capture on one host, or on every host when none is named."""

    def fault(lane: str, engine: str, key: str, case: Case) -> Case | None:
        if key == contract and host in (None, lane) and browser in (None, engine):
            return change(copy.deepcopy(case))
        return case

    return fault


def broken(case: Case) -> Case:
    """The scenario's assertion failed before it attached a measurement."""
    return {
        "status": "failed",
        "error": "Error: expect(received).toBe(expected)\n\nExpected: 44\nReceived: 52",
        "state": None,
        "outcome": None,
    }


def unreported(case: Case) -> None:
    """The host never reported the case."""
    return None


def witnessed(**shown: object) -> Callable[[Case], Case]:
    """Every witness of the capture shows the given values in place of the healthy ones."""

    def change(case: Case) -> Case:
        for records in case["state"]["witnesses"].values():
            for record in records:
                record.update(shown)
        return case

    return change


def addressed(**recorded: object) -> Callable[[Case], Case]:
    """The address record holds the given values; None removes one."""

    def change(case: Case) -> Case:
        for key, value in recorded.items():
            if value is None:
                del case["state"]["addresses"][key]
            else:
                case["state"]["addresses"][key] = value
        return case

    return change


def without_last_step(case: Case) -> Case:
    """The scenario stopped recording before the last step of each condition."""
    for steps in case["state"]["conditions"].values():
        steps.pop()
    return case


def without_first_outcome(case: Case) -> Case:
    """The projection leaves out one required outcome."""
    case["outcome"].pop(next(iter(case["outcome"])))
    return case


def unmeasured(case: Case) -> Case:
    """The scenario passed and attached nothing."""
    return {**case, "state": None, "outcome": None}


def absent(
    behavior: str, readings: dict[str, object] | None = None
) -> Callable[[Case], Case]:
    """The scenario left a form unexercised, with the host readings it recorded, if any."""
    state: dict[str, object] = {"unavailableBehaviors": [behavior]}
    if readings is not None:
        state["absences"] = {behavior: readings}
    return lambda case: {**case, "state": state, "outcome": None}


class Run:
    """One change preview over synthetic host captures, kept in a folder of its own."""

    def __init__(self, root: Path, selected: tuple[str, ...] = SELECTED) -> None:
        self.root = root
        self.raw = root / "raw-shards"
        self.selection = {
            "host_proof": "required",
            "browsers": ["chromium", "firefox"],
            "selected_contracts": {key: RULES[key]["test"] for key in selected},
            "hosts": {},
            "chromium_skips": [],
        }
        self.plan = plan_matrix([CONTROL, CANDIDATE], self.selection)

    def jobs(self) -> list[tuple[dict[str, str], str]]:
        """Every host and browser the plan schedules."""
        return [
            (lane, browser)
            for lane in self.plan["include"]
            for browser in self.plan["partitions"][lane["name"]]
        ]

    def capture(self, fault: Fault | None = None, only: str | None = None) -> None:
        """Leave the raw shard of every scheduled job, altered by the fault it is given.

        A fault returns the capture a case leaves, or None when the host never reported it;
        ``only`` repeats the job of one host and leaves the other shards as they are.
        """
        plans = self.raw / "browser-plan"
        plans.mkdir(parents=True, exist_ok=True)
        for lane, browser in self.jobs():
            if only not in (None, lane["name"]):
                continue
            folder = self.raw / f"{browser}-{lane['name']}-shard-1"
            shutil.rmtree(folder, ignore_errors=True)
            folder.mkdir(parents=True)
            planned: dict[str, dict[str, object]] = {}
            specs = []
            failing = False
            share = lane_contracts(self.plan, lane["name"], browser) or []
            for line, rule in enumerate(share, start=10):
                contract = rule["id"]
                source = {"file": SPEC_OF[contract], "line": line}
                planned[title(contract)] = source
                case: Case | None = healthy(contract)
                if fault and case:
                    case = fault(lane["name"], browser, contract, case)
                if case is None:
                    continue
                failing = failing or case["status"] != "passed"
                result: dict[str, Any] = {
                    "status": case["status"],
                    "attachments": [
                        attachment(name, case[name])
                        for name in ("state", "outcome")
                        if case.get(name) is not None
                    ],
                }
                digest = observation_digest(
                    lane, (title(contract), browser), result["attachments"]
                )
                result["attachments"].append(
                    {
                        "name": "observation-digest",
                        "body": base64.b64encode(digest.encode()).decode(),
                    }
                )
                if case["error"]:
                    result["errors"] = [{"message": case["error"]}]
                specs.append(
                    {
                        "title": title(contract),
                        **source,
                        "tests": [{"projectName": browser, "results": [result]}],
                    }
                )
            write(plans, f"{browser}-{lane['name']}-1.json", planned)
            # The first control job also records the source inventory the report reads.
            inventories = (lane["name"], browser) == ("control", "chromium")
            records: dict[str, object] = {
                "checks": {
                    "config": {"shard": {"current": 1, "total": 1}},
                    "suites": [{"specs": specs}],
                },
                "versions": lane,
                "stages": {
                    "install": "success",
                    "runtime": "failure" if failing else "success",
                    "inventory": "success" if inventories else "skipped",
                    "drill": "skipped",
                },
                "pack-source": {"product": "a" * 64, "suite": "b" * 64},
                "upstream": {"core": {}, "frontend": {}},
                "coverage-index": {
                    "fixture.ts": {
                        "area": ["example"],
                        "assertions": ["example"],
                        "reached": list(planned),
                    }
                },
            }
            for name, value in records.items():
                write(folder, name + ".json", value)
            (folder / "comfy.log").write_text(
                f"comfyui-frontend-package version: {lane['frontend']}",
                encoding="utf-8",
            )
            if inventories:
                for name, value in inventory().items():
                    write(folder, name + ".json", value)

    def report(
        self, name: str = "evidence", *, event: str = "push", publish: bool = False
    ) -> dict[str, Any]:
        """Run the reporting step and return what it decided and what it wrote for the workflow."""
        evidence = self.root / name
        outputs = self.root / (name + "-outputs")
        self.root.mkdir(parents=True, exist_ok=True)
        outputs.write_text("", encoding="utf-8")
        environment = {
            "GITHUB_RUN_ID": "1",
            "GITHUB_REPOSITORY": "test/repo",
            "GITHUB_EVENT_NAME": event,
            "GITHUB_STEP_SUMMARY": str(self.root / (name + "-summary")),
            "GITHUB_OUTPUT": str(outputs),
        }
        arguments = [
            "report",
            "--browser-artifacts",
            "--shard-artifacts",
            str(self.raw),
            "--matrix",
            json.dumps(self.plan),
            "--evidence",
            str(evidence),
            *(["--publish"] if publish else []),
        ]
        with (
            chdir(self.root),
            patch("report.os.environ", environment),
            patch("sys.argv", arguments),
        ):
            report_main()
        written = dict(
            line.split("=", 1) for line in outputs.read_text("utf-8").splitlines()
        )
        decided = json.loads((evidence / "qualification.json").read_bytes())
        return {**decided, "outputs": written, "evidence": evidence}

    def proven(
        self, result: dict[str, Any], recalled: tuple[str, ...] = ()
    ) -> set[str]:
        """Name the shards the ledger of this run records as proven.

        ``recalled`` names the shards this run took from an earlier run's kept evidence.
        """
        proofs = {}
        for lane, browser in self.jobs():
            job = {
                "host": lane,
                "browser": browser,
                "shard": {"current": 1, "total": 1},
            }
            proofs[proven.artifact(job)] = proven.identity(b"sources", job, False)
        plan = [{"name": name, "run": "4"} for name in recalled]
        judged = proven.ledger(proofs, plan, self.raw, result["evidence"], "9")
        return {
            entry["name"]
            for entry in judged.values()
            if entry and "refused" not in entry
        }

    def first_alert(self) -> str | None:
        """Return the scenario the first alert would name from the Chromium shards, if any."""
        shards = {
            lane["name"]: load_shard(
                self.raw / f"chromium-{lane['name']}-shard-1", lane, "chromium", 1, 1
            )
            for lane in self.plan["include"]
        }
        finding = first_difference(
            shards["control"],
            shards["candidate"],
            CONTROL,
            CANDIDATE,
            list(RULES.values()),
            "https://example.test/run",
            1,
        )
        return finding.body.splitlines()[2] if finding else None


EVERY_SHARD = {
    f"{browser}-{host}-shard-1"
    for browser in ("chromium", "firefox")
    for host in ("control", "candidate")
}
CANDIDATE_SHARDS = {name for name in EVERY_SHARD if "-candidate-" in name}


def edit(file: Path, change: Callable[[dict[str, Any]], object]) -> None:
    """Rewrite one record of a raw shard."""
    record = json.loads(file.read_bytes())
    change(record)
    file.write_text(json.dumps(record), encoding="utf-8")


class PipelineTests(unittest.TestCase):
    """Follow each failure class to the outputs the workflow and the release read."""

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.runs = 0

    def run_with(self, fault: Fault | None = None) -> Run:
        self.runs += 1
        run = Run(self.root / f"run-{self.runs}")
        run.capture(fault)
        return run

    def assert_open(self, result: dict[str, Any]) -> None:
        """The run is compatible and the workflow's last step lets the release continue."""
        self.assertEqual(result["verdict"], "Compatible", result["gaps"])
        self.assertEqual(
            result["outputs"],
            {"complete": "true", "failed": "false", "verdict": "Compatible"},
        )

    def assert_blocked(self, result: dict[str, Any], verdict: str) -> None:
        """The run carries the verdict and the workflow's last step fails on it."""
        self.assertEqual(result["verdict"], verdict, result["gaps"])
        self.assertEqual(result["outputs"]["failed"], "true")
        self.assertEqual(result["outputs"]["verdict"], verdict)

    def test_a_healthy_selection_is_compatible_and_proves_every_shard(self) -> None:
        run = self.run_with()
        result = run.report()
        self.assert_open(result)
        self.assertFalse(result["gaps"] or result["regressions"])
        self.assertTrue(result["scoped"])
        self.assertEqual(run.proven(result), EVERY_SHARD)
        self.assertIsNone(run.first_alert())
        self.assertEqual(
            {(c["host"], c["browser"], c["mode"]) for c in result["claims"]},
            {
                (host, browser, mode)
                for host in ("control", "candidate")
                for browser in ("chromium", "firefox")
                for mode in ("exercised", "preserved", "unproven")
            },
        )
        # A pass never covers a condition the register excludes: each is claimed as unproven.
        self.assertEqual(
            {c["claim"] for c in result["claims"] if c["mode"] == "unproven"},
            {"hidden-first-toolbar", "other-locales"},
        )

    def test_a_failed_control_blocks_without_blaming_the_candidate(self) -> None:
        run = self.run_with(at("control", TOOLBAR, broken))
        result = run.report()
        self.assert_blocked(result, "Inconclusive")
        self.assertFalse(result["regressions"])
        self.assertIn("control — chromium control failed", result["gaps"][0])
        self.assertFalse(run.proven(result))
        self.assertIsNone(run.first_alert())

    def test_a_defect_every_host_shares_blocks_without_blaming_upstream(self) -> None:
        run = self.run_with(at(None, TOOLBAR, broken))
        result = run.report()
        self.assert_blocked(result, "Inconclusive")
        self.assertFalse(result["regressions"])
        self.assertTrue(any("Failed control for" in gap for gap in result["gaps"]))
        self.assertFalse(run.proven(result))
        self.assertIsNone(run.first_alert())

    def test_invalid_control_never_identifies_a_regression(self) -> None:
        for key, fault in (
            (LANGUAGE, without_last_step),
            (NESTED, addressed(actual=None)),
        ):

            def mutate(lane, browser, contract, case):
                if contract == key and browser == "chromium":
                    return fault(case) if lane == "control" else broken(case)
                return case

            run = self.run_with(mutate)
            self.assertIsNone(run.first_alert())
            result = run.report()
            self.assert_blocked(result, "Inconclusive")
            self.assertFalse(result["regressions"])

    def test_two_sided_loss_and_corruption_revoke_both_jobs(self) -> None:
        def swapped(case):
            case["state"]["phases"].reverse()
            case["outcome"] = copy.deepcopy(case["state"])
            return case

        for fault in (unmeasured, swapped):
            run = self.run_with(at(None, QUEUE, fault))
            result = run.report()
            self.assert_blocked(result, "Inconclusive")
            self.assertFalse(result["regressions"])
            self.assertFalse(run.proven(result))
            self.assertIsNone(run.first_alert())

    def test_transplanted_payload_cannot_stand_in_for_the_original(self) -> None:
        run = self.run_with()
        for host in ("control", "candidate"):
            path = run.raw / f"chromium-{host}-shard-1" / "checks.json"
            report = json.loads(path.read_bytes())
            for spec in report["suites"][0]["specs"]:
                if spec["title"] == title(QUEUE):
                    attachments = spec["tests"][0]["results"][0]["attachments"]
                    attachments[0]["body"] = attachment("state", {"other": True})[
                        "body"
                    ]
            path.write_text(json.dumps(report))
        self.assertIsNone(run.first_alert())
        result = run.report()
        self.assert_blocked(result, "Inconclusive")
        self.assertNotIn("chromium-control-shard-1", run.proven(result))

    def test_a_regression_on_one_host_names_that_host_and_scenario(self) -> None:
        for contract in (TOOLBAR, QUEUE):
            with self.subTest(contract):
                run = self.run_with(at("candidate", contract, broken, "chromium"))
                result = run.report()
                self.assert_blocked(result, "Incompatible")
                self.assertEqual(
                    [
                        (r["host"].split(" · ")[0], r["browser"], r["scenario"])
                        for r in result["regressions"]
                    ],
                    [("candidate", "chromium", title(contract))],
                )
                self.assertFalse(result["gaps"])
                self.assertEqual(
                    run.proven(result), EVERY_SHARD - {"chromium-candidate-shard-1"}
                )
                self.assertEqual(run.first_alert(), f"{title(contract)} · chromium")

    def test_a_repaired_rerun_clears_only_its_own_incident(self) -> None:
        run = self.run_with(at("candidate", TOOLBAR, broken, "chromium"))
        self.assert_blocked(run.report("first"), "Incompatible")
        run.capture(only="control")
        self.assert_blocked(run.report("another-host"), "Incompatible")
        run.capture(only="candidate")
        repaired = run.report("same-host")
        self.assert_open(repaired)
        self.assertEqual(run.proven(repaired), EVERY_SHARD)

    def test_evidence_that_does_not_show_its_contract_blocks_only_that_host(
        self,
    ) -> None:
        refused: dict[str, tuple[Fault, str]] = {
            "another control under the pointer": (
                at("candidate", TOOLBAR, witnessed(receiver="another control")),
                "was not received",
            ),
            "zero width": (
                at("candidate", TOOLBAR, witnessed(width=0)),
                "was not received",
            ),
            "clipped": (
                at("candidate", TOOLBAR, witnessed(clipped=True)),
                "was not received",
            ),
            "missing outcome": (
                at("candidate", TOOLBAR, without_first_outcome),
                "is not true",
            ),
            "no measurement": (
                at("candidate", TOOLBAR, unmeasured),
                "one raw measurement is required",
            ),
            "no measurement where the control has one": (
                at("candidate", QUEUE, unmeasured),
                "Missing outcome capture",
            ),
            "omitted step": (
                at("candidate", LANGUAGE, without_last_step),
                "language did not reach",
            ),
            "missing actual IDs": (
                at("candidate", NESTED, addressed(actual=None)),
                "actual node IDs are missing",
            ),
            "equal IDs in one graph": (
                at("candidate", NESTED, addressed(graphs=["root", "root"])),
                "equal IDs were not in distinct graphs",
            ),
        }
        for label, (fault, reason) in refused.items():
            with self.subTest(label):
                run = self.run_with(fault)
                result = run.report()
                self.assert_blocked(result, "Inconclusive")
                self.assertFalse(result["regressions"])
                self.assertEqual(len(result["gaps"]), 2)
                for gap in result["gaps"]:
                    self.assertTrue(gap.startswith("candidate — "), gap)
                    self.assertIn(reason, gap)
                self.assertEqual(run.proven(result), EVERY_SHARD - CANDIDATE_SHARDS)
                self.assertIsNone(run.first_alert())

    def test_refused_evidence_is_refused_again_when_a_later_run_recalls_it(
        self,
    ) -> None:
        run = self.run_with(at("candidate", TOOLBAR, witnessed(receiver="another")))
        self.assert_blocked(run.report(), "Inconclusive")
        later = Run(self.root / "later")
        # A recall places the kept artifacts where this run's jobs would have uploaded them.
        shutil.copytree(run.raw, later.raw)
        replayed = later.report()
        self.assert_blocked(replayed, "Inconclusive")
        self.assertEqual(
            later.proven(replayed, tuple(EVERY_SHARD)), EVERY_SHARD - CANDIDATE_SHARDS
        )

    def test_a_host_that_renumbers_a_shared_id_is_reviewed_before_it_passes(
        self,
    ) -> None:
        run = self.run_with(at("candidate", NESTED, addressed(actual=[241, 242])))
        fresh = run.report("fresh")
        self.assert_blocked(fresh, "Incompatible")
        self.assertEqual({r["scenario"] for r in fresh["regressions"]}, {title(NESTED)})
        findings = [
            row
            for file in fresh["evidence"].rglob("review-findings.json")
            for row in json.loads(file.read_bytes())
        ]
        self.assertEqual({row["kind"] for row in findings}, {"measured-drift"})
        reviewed = {row["fingerprint"]: "the host renumbers" for row in findings}
        with patch("report.load_record", return_value=reviewed):
            accepted = run.report("reviewed")
        self.assert_open(accepted)
        # The pass under renumbered IDs is never the shared-ID claim, and stays on record.
        self.assertEqual(
            {
                (c["host"], c["mode"], tuple(c["actual"]))
                for c in accepted["claims"]
                if c["contract"] == NESTED
            },
            {
                ("control", "preserved", ("241", "241")),
                ("candidate", "reassigned", ("241", "242")),
            },
        )
        kept = [
            row
            for file in accepted["evidence"].rglob("review-findings.json")
            for row in json.loads(file.read_bytes())
        ]
        self.assertEqual({row["reviewed"] for row in kept}, {"the host renumbers"})

    def test_a_form_the_host_does_not_carry_is_named_and_a_guess_is_refused(
        self,
    ) -> None:
        shown = RULES[FALLBACK]["absences"]["S93"]["shows"]
        run = self.run_with(at("candidate", FALLBACK, absent("S93", shown)))
        legitimate = run.report()
        self.assert_open(legitimate)
        self.assertEqual(len(legitimate["unavailable"]), 2)
        self.assertIn("S93", legitimate["unavailable"][0])
        self.assertEqual(run.proven(legitimate), EVERY_SHARD)
        # The control exercised the form, so the other path taken here is kept for review.
        self.assertEqual(
            {
                row["summary"].split(" · ", 1)[1]
                for file in legitimate["evidence"].rglob("review-findings.json")
                for row in json.loads(file.read_bytes())
            },
            {"S93 absent here and present on the control"},
        )
        refused = {
            "the scenario's word alone": (absent("S93"), "Missing absence evidence"),
            "another reading": (
                absent("S93", dict.fromkeys(shown, "object")),
                "S93 is not shown absent by",
            ),
            "a form the register does not list": (
                absent("S1", shown),
                "Unknown unavailable behavior",
            ),
        }
        for label, (change, reason) in refused.items():
            with self.subTest(label):
                guessed = self.run_with(at("candidate", FALLBACK, change))
                result = guessed.report()
                self.assert_blocked(result, "Inconclusive")
                self.assertIn(reason, result["gaps"][0])
                self.assertEqual(guessed.proven(result), EVERY_SHARD - CANDIDATE_SHARDS)

    def test_a_shard_that_is_not_the_scheduled_job_is_refused_at_assembly(self) -> None:
        shard = "chromium-candidate-shard-1"
        polluted: dict[str, tuple[Callable[[Run], object], str, set[str]]] = {
            "missing lane": (
                lambda run: shutil.rmtree(run.raw / "firefox-candidate-shard-1"),
                "firefox-candidate-shard-1",
                {"firefox-candidate-shard-1"},
            ),
            "a case the host never reported": (
                lambda run: run.capture(
                    at("candidate", QUEUE, unreported, "chromium"), "candidate"
                ),
                "Executed collection differs from the assigned case list",
                {shard},
            ),
            "another source line": (
                lambda run: edit(
                    run.raw / "browser-plan" / "chromium-candidate-1.json",
                    lambda plan: plan[title(QUEUE)].update(line=99),
                ),
                "Assertion source differs from the plan",
                {shard},
            ),
            "another product": (
                lambda run: edit(
                    run.raw / shard / "pack-source.json",
                    lambda stamp: stamp.update(product="d" * 64),
                ),
                "Installed pack or test sources differ from the control",
                CANDIDATE_SHARDS,
            ),
            "an unstamped product": (
                lambda run: edit(
                    run.raw / shard / "pack-source.json",
                    lambda stamp: stamp.update(product="modified"),
                ),
                "Clean host, product and suite content identities required",
                CANDIDATE_SHARDS,
            ),
            "another host": (
                lambda run: edit(
                    run.raw / shard / "versions.json",
                    lambda versions: versions.update(frontend="1.0.0"),
                ),
                "Installed core or frontend version differs from the scheduled host",
                {shard},
            ),
            "a failed installation": (
                lambda run: edit(
                    run.raw / shard / "stages.json",
                    lambda stages: stages.update(install="failure"),
                ),
                "Installation, inventory or failure drill incomplete",
                {shard},
            ),
        }
        for label, (pollute, reason, withdrawn) in polluted.items():
            with self.subTest(label):
                run = self.run_with()
                pollute(run)
                result = run.report()
                self.assert_blocked(result, "Inconclusive")
                self.assertFalse(result["regressions"])
                self.assertTrue(any(reason in gap for gap in result["gaps"]), result)
                self.assertEqual(run.proven(result), EVERY_SHARD - withdrawn)

    def test_a_selection_is_judged_only_as_a_change_preview_and_never_published(
        self,
    ) -> None:
        run = self.run_with(at("candidate", TOOLBAR, broken, "chromium"))
        refused = {
            "published from a push": {"event": "push", "publish": True},
            "judged by the upstream watch": {"event": "schedule", "publish": False},
            "judged by a release call": {
                "event": "workflow_dispatch",
                "publish": False,
            },
        }
        for label, started in refused.items():
            with (
                self.subTest(label),
                patch("report.publish") as publish,
                patch("sys.stderr"),
                self.assertRaises(SystemExit) as stopped,
            ):
                run.report(label.replace(" ", "-"), **started)  # type: ignore[arg-type]
            self.assertEqual(stopped.exception.code, 2)
            publish.assert_not_called()
            outputs = self.root / "run-1" / (label.replace(" ", "-") + "-outputs")
            self.assertFalse(outputs.read_text("utf-8"))

    def test_an_empty_selection_schedules_no_host_and_reports_nothing(self) -> None:
        run = Run(self.root / "empty")
        run.selection.update(host_proof="none", selected_contracts={})
        run.plan = plan_matrix([CONTROL, CANDIDATE], run.selection)
        self.assertEqual(run.jobs(), [])
        with self.assertRaisesRegex(ValueError, "Invalid scheduled browsers"):
            run.report()
        self.assertFalse((self.root / "empty" / "evidence-outputs").read_text("utf-8"))


if __name__ == "__main__":
    unittest.main()
