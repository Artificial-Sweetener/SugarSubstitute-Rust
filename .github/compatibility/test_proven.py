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
"""Exercise the reuse of a shard job's passing evidence for identical inputs."""

import copy
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

import proven

SOURCES = b"sources"


def job(
    name: str = "v1.0.0",
    browser: str = "chromium",
    current: int = 1,
    core: str = "a" * 40,
    frontend: str = "1.2.3",
    total: int = 3,
) -> dict[str, Any]:
    described: dict[str, Any] = {
        "host": {"name": name, "core": core, "frontend": frontend},
        "browser": browser,
        "shard": {"current": current, "total": total},
    }
    described["proof"] = proven.identity(SOURCES, described, drilled=False)
    return described


class JobIdentity(unittest.TestCase):
    """A job's identity changes with each input of its evidence and with nothing else."""

    def test_every_input_of_the_evidence_changes_the_identity(self) -> None:
        reference = job()
        changed = [
            job(core="b" * 40),
            job(frontend="1.2.4"),
            job(browser="firefox"),
            job(current=2),
            job(total=2),
            job(name="v1.0.1"),
        ]
        identities = {reference["proof"], *(other["proof"] for other in changed)}
        self.assertEqual(len(identities), len(changed) + 1)
        self.assertNotEqual(
            reference["proof"], proven.identity(b"other", reference, drilled=False)
        )
        self.assertEqual(reference["proof"], job()["proof"])

    def test_evidence_captured_in_another_shape_is_never_recalled(self) -> None:
        reference = job()
        with patch.object(proven, "EVIDENCE_SCHEMA", proven.EVIDENCE_SCHEMA + 1):
            reshaped = proven.identity(SOURCES, reference, drilled=False)
        self.assertNotEqual(reference["proof"], reshaped)
        scheduled, recalled, _, _ = proven.split(
            [{**reference, "proof": reshaped}],
            {reference["proof"]: {"name": proven.artifact(reference), "run": "7"}},
            lambda run: {proven.artifact(reference)},
        )
        self.assertEqual(len(scheduled), 1)
        self.assertEqual(recalled, [])

    def test_only_the_drilling_job_owes_the_control_alerts(self) -> None:
        drilling = job(name="control")
        self.assertNotEqual(
            proven.identity(SOURCES, drilling, drilled=True),
            proven.identity(SOURCES, drilling, drilled=False),
        )
        for other in (
            job(name="control", current=2),
            job(name="control", browser="firefox"),
            job(),
        ):
            self.assertEqual(
                proven.identity(SOURCES, other, drilled=True),
                proven.identity(SOURCES, other, drilled=False),
            )


class EvidenceSources(unittest.TestCase):
    """The committed inputs of evidence exclude the record that only judges it."""

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for path, text in {
            "Sugar/pack.py": "pack",
            ".github/compatibility/report.py": "report",
            ".github/compatibility/reviewed-findings.json": "{}",
            ".github/workflows/sugar-upstream-compatibility.yml": "on: push",
        }.items():
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            (self.root / path).write_text(text, encoding="utf-8")
        self.git("init", "--quiet")
        self.commit()

    def git(self, *arguments: str) -> None:
        subprocess.check_call(
            [
                "git",
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                *arguments,
            ],
            cwd=self.root,
        )

    def commit(self) -> bytes:
        self.git("add", "--all")
        self.git("commit", "--quiet", "--message", "change")
        return proven.evidence_sources(self.root)

    def change(self, path: str) -> bytes:
        (self.root / path).write_text("changed", encoding="utf-8")
        return self.commit()

    def test_recording_a_reviewed_finding_keeps_every_identity(self) -> None:
        before = proven.evidence_sources(self.root)
        self.assertEqual(
            before, self.change(".github/compatibility/reviewed-findings.json")
        )

    def test_only_the_failure_drill_depends_on_the_reporter(
        self,
    ) -> None:
        before = proven.evidence_sources(self.root)
        drill = proven.evidence_sources(self.root, with_drills=True)
        self.assertEqual(before, self.change(".github/compatibility/report.py"))
        self.assertNotEqual(drill, proven.evidence_sources(self.root, with_drills=True))

    def test_the_pack_and_workflow_change_every_identity(self) -> None:
        """The product, a scenario, each register and the recorded host forms are the pack's."""
        support = "Sugar/tests/comfy_contract/support/"
        changed = (
            "Sugar/pack.py",
            "Sugar/tests/comfy_contract/integration/toolbar.live.ts",
            support + "host-contracts.toml",
            support + "host-capabilities.toml",
            support + "host-ownership.toml",
            support + "host-forms.json",
            ".github/workflows/sugar-upstream-compatibility.yml",
        )
        seen = {proven.evidence_sources(self.root)}
        for path in changed:
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            seen.add(self.change(path))
        self.assertEqual(len(seen), len(changed) + 1)


class KeptEvidence(unittest.TestCase):
    """Only a job a ledger proves and whose evidence still exists is left out."""

    def setUp(self) -> None:
        self.jobs = [job("control", browser) for browser in ("chromium", "firefox")] + [
            job("upstream-head", "chromium", 2)
        ]

    def held(self, run: str = "7") -> dict[str, dict[str, str]]:
        return {
            each["proof"]: {"name": proven.artifact(each), "run": run}
            for each in self.jobs
        }

    def everything(self, run: str) -> set[str]:
        return {proven.artifact(each) for each in self.jobs}

    def test_a_job_no_ledger_proves_runs(self) -> None:
        scheduled, recalled, sampled, _ = proven.split(self.jobs, {}, lambda run: set())
        self.assertEqual(scheduled, self.jobs)
        self.assertEqual(recalled, [])
        self.assertIsNone(sampled)

    def test_a_proven_job_whose_evidence_expired_runs(self) -> None:
        scheduled, recalled, _, _ = proven.split(
            self.jobs, self.held(), lambda run: {"chromium-control-shard-1"}
        )
        self.assertEqual(scheduled, self.jobs[1:])
        self.assertEqual(recalled, [{"name": "chromium-control-shard-1", "run": "7"}])

    def test_success_sample_failure_retry_hourly_and_repair(self) -> None:
        held = self.held()
        old = proven.completion("inputs", held)
        first = self.jobs[0]
        name = proven.artifact(first)

        def poll(latest, sample=None):
            with patch.object(proven, "read_ledgers", return_value=(held, latest)):
                return proven.reuse(
                    self.jobs,
                    "repo",
                    "main",
                    "inputs",
                    sample,
                    read=lambda *args: "\n".join(self.everything("7")),
                )

        self.assertTrue(poll(old)[-1])
        self.assertEqual(poll(old, 0)[0], [first])
        for n in (1, 2):
            held[first["proof"]] = {"name": name, "run": str(7 + n), "refused": n}
            jobs, _, _, _, complete = poll(old)
            self.assertEqual(jobs, [first] if n == 1 else [])
            self.assertFalse(complete)
            self.assertFalse(proven.completion("inputs", held))
        held[first["proof"]] = {"name": name, "run": "10"}
        self.assertFalse(poll(old)[-1])
        self.assertFalse(poll("")[-1])
        self.assertFalse(poll(proven.completion("other", held))[-1])
        self.assertTrue(poll(proven.completion("inputs", held))[-1])

    def test_failed_sample_cannot_fall_back_to_older_drilled_evidence(self) -> None:
        first = self.jobs[0]
        larger = "f" * 64
        held = {
            larger: {"name": proven.artifact(first), "run": "7"},
            first["proof"]: None,
        }
        scheduled, recalled, _, _ = proven.split(
            [first], held, self.everything, superset={first["proof"]: larger}
        )
        self.assertEqual(scheduled, [first])
        self.assertFalse(recalled)

    def test_evidence_of_the_same_job_doing_more_stands_in_for_it(self) -> None:
        first = self.jobs[0]
        larger = "f" * 64
        held = {larger: {"name": proven.artifact(first), "run": "7"}}
        scheduled, recalled, _, _ = proven.split(
            self.jobs, held, self.everything, superset={first["proof"]: larger}
        )
        self.assertEqual(scheduled, self.jobs[1:])
        self.assertEqual(recalled, [{"name": "chromium-control-shard-1", "run": "7"}])

    def test_a_refused_job_runs_once_more_and_is_then_held_for_judgement(self) -> None:
        first = self.jobs[0]
        name = proven.artifact(first)
        once = {first["proof"]: {"name": name, "run": "7", "refused": 1}}
        scheduled, recalled, _, refusals = proven.split([first], once, self.everything)
        self.assertEqual((scheduled, recalled, refusals), ([first], [], {name: 1}))
        twice = {first["proof"]: {"name": name, "run": "8", "refused": 2}}
        scheduled, recalled, _, refusals = proven.split([first], twice, self.everything)
        self.assertEqual(
            (scheduled, recalled, refusals), ([], [twice[first["proof"]]], {})
        )

    def test_held_refused_evidence_that_expired_runs_again(self) -> None:
        first = self.jobs[0]
        held = {
            first["proof"]: {"name": proven.artifact(first), "run": "8", "refused": 2}
        }
        scheduled, recalled, _, _ = proven.split([first], held, lambda run: set())
        self.assertEqual((scheduled, recalled), ([first], []))

    def test_the_sample_never_repeats_a_refused_job(self) -> None:
        held = self.held()
        first = self.jobs[0]
        held[first["proof"]] = {**held[first["proof"]], "refused": 2}
        for number in range(len(self.jobs)):
            _, _, sampled, _ = proven.split(
                self.jobs, held, self.everything, sample=number
            )
            self.assertNotEqual(sampled, proven.artifact(first))

    def test_a_changed_host_runs_alone(self) -> None:
        moved = copy.deepcopy(self.jobs)
        moved[2] = job("upstream-head", "chromium", 2, core="c" * 40)
        scheduled, recalled, _, _ = proven.split(moved, self.held(), self.everything)
        self.assertEqual(scheduled, [moved[2]])
        self.assertEqual(
            [entry["name"] for entry in recalled],
            ["chromium-control-shard-1", "firefox-control-shard-1"],
        )

    def test_the_flakiness_sample_repeats_one_proven_job_and_walks_through_all(
        self,
    ) -> None:
        repeated = set()
        for number in range(len(self.jobs)):
            scheduled, recalled, sampled, _ = proven.split(
                self.jobs, self.held(), self.everything, sample=number
            )
            self.assertEqual(len(scheduled), 1)
            self.assertEqual(proven.artifact(scheduled[0]), sampled)
            self.assertEqual(len(recalled), len(self.jobs) - 1)
            self.assertNotIn(sampled, [entry["name"] for entry in recalled])
            repeated.add(sampled)
        self.assertEqual(len(repeated), len(self.jobs))

    def test_a_sample_with_nothing_proven_repeats_nothing(self) -> None:
        scheduled, _, sampled, _ = proven.split(
            self.jobs, {}, lambda run: set(), sample=3
        )
        self.assertEqual(scheduled, self.jobs)
        self.assertIsNone(sampled)


class Ledgers(unittest.TestCase):
    """A run records what it judged; the newest record decides each job."""

    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.raw = self.root / "raw"
        self.evidence = self.root / "evidence"
        self.proofs = {
            "chromium-control-shard-1": "a" * 64,
            "firefox-release-shard-1": "b" * 64,
            "firefox-release-shard-2": "c" * 64,
        }
        for name in self.proofs:
            self.stage(name)
            (self.evidence / name.rsplit("-shard-", 1)[0]).mkdir(
                parents=True, exist_ok=True
            )
        for pair in self.evidence.iterdir():
            self.accept(
                pair.name, [name for name in self.proofs if name.startswith(pair.name)]
            )

    def accept(self, pair: str, names: list[str]) -> None:
        """Only shards actually admitted by the comparison can supply a proof."""
        (self.evidence / pair / "shard-index.json").write_text(
            json.dumps({"accepted": names}), "utf-8"
        )

    def stage(self, name: str, **changed: str) -> None:
        (self.raw / name).mkdir(parents=True, exist_ok=True)
        stages = {
            "install": "success",
            "runtime": "success",
            "drill": "skipped",
            "inventory": "skipped",
            **changed,
        }
        (self.raw / name / "stages.json").write_text(json.dumps(stages), "utf-8")

    def findings(self, pair: str, *reviewed: str | None) -> None:
        (self.evidence / pair / "review-findings.json").write_text(
            json.dumps(
                [{"kind": "presentation", "reviewed": each} for each in reviewed]
            ),
            "utf-8",
        )

    def record(self, plan: list[dict[str, str]] | None = None) -> dict[str, Any]:
        return proven.ledger(self.proofs, plan or [], self.raw, self.evidence, "9")

    def test_a_clean_job_is_proven_by_this_run_or_by_the_run_it_was_recalled_from(
        self,
    ) -> None:
        self.findings("firefox-release", "PrimeVue renamed it")
        recorded = self.record([{"name": "firefox-release-shard-2", "run": "4"}])
        self.assertEqual(
            recorded,
            {
                "a" * 64: {"name": "chromium-control-shard-1", "run": "9"},
                "b" * 64: {"name": "firefox-release-shard-1", "run": "9"},
                "c" * 64: {"name": "firefox-release-shard-2", "run": "4"},
            },
        )

    def test_observations_do_not_invalidate_passed_shards(
        self,
    ) -> None:
        self.findings("firefox-release", "reviewed", None)
        recorded = self.record()
        self.assertIsNotNone(recorded["a" * 64])
        self.assertIsNotNone(recorded["b" * 64])
        self.assertIsNotNone(recorded["c" * 64])

    def test_rejected_shard_is_retried_without_repeating_siblings(self) -> None:
        self.accept("firefox-release", ["firefox-release-shard-1"])
        recorded = self.record()
        self.assertNotIn("refused", recorded["b" * 64])
        self.assertEqual(
            recorded["c" * 64],
            {"name": "firefox-release-shard-2", "run": "9", "refused": 1},
        )

    def test_a_job_refused_again_counts_its_refusals(self) -> None:
        self.accept("firefox-release", ["firefox-release-shard-1"])
        recorded = proven.ledger(
            self.proofs,
            [],
            self.raw,
            self.evidence,
            "9",
            {"firefox-release-shard-2": 1},
        )
        self.assertEqual(recorded["c" * 64]["refused"], 2)

    def test_recalled_evidence_refused_again_keeps_its_count_and_holder(self) -> None:
        self.accept("firefox-release", ["firefox-release-shard-1"])
        held = {"name": "firefox-release-shard-2", "run": "4", "refused": 2}
        self.assertEqual(self.record([held])["c" * 64], held)

    def test_recalled_refused_evidence_the_report_now_admits_is_proven(self) -> None:
        held = {"name": "firefox-release-shard-2", "run": "4", "refused": 2}
        self.assertEqual(
            self.record([held])["c" * 64],
            {"name": "firefox-release-shard-2", "run": "4"},
        )

    def test_a_failed_stage_or_missing_evidence_leaves_the_job_unproven(self) -> None:
        self.stage("chromium-control-shard-1", drill="failure")
        self.stage("firefox-release-shard-1", runtime="failure")
        (self.raw / "firefox-release-shard-2" / "stages.json").unlink()
        self.assertEqual(
            [entry["refused"] for entry in self.record().values()], [1, 1, 1]
        )

    def test_a_host_the_report_did_not_assemble_is_unproven(self) -> None:
        (self.evidence / "chromium-control/shard-index.json").unlink()
        self.assertEqual(self.record()["a" * 64]["refused"], 1)

    def read(self, ledgers: dict[str, Any], calls: list[tuple[str, ...]]) -> Any:
        def read(*arguments: str) -> str:
            calls.append(arguments)
            if arguments[0] == "api":
                return json.dumps([int(run) for run in ledgers])
            ledger = ledgers[arguments[2]]
            if ledger is None:
                raise subprocess.CalledProcessError(1, "gh")
            target = Path(arguments[arguments.index("--dir") + 1])
            (target / "proven-jobs.json").write_text(json.dumps(ledger), "utf-8")
            return ""

        return read

    def test_the_newest_ledger_decides_and_withdraws_what_an_older_one_recorded(
        self,
    ) -> None:
        kept = {"name": "chromium-control-shard-1", "run": "3"}
        calls: list[tuple[str, ...]] = []
        held, _ = proven.read_ledgers(
            "owner/repo",
            "main",
            self.read(
                {
                    "12": {"a" * 64: None, "c" * 64: kept},
                    "5": {"a" * 64: kept, "b" * 64: kept},
                    "8": None,
                },
                calls,
            ),
        )
        self.assertEqual(held, {"a" * 64: None, "c" * 64: kept})
        self.assertIn('head_branch == "main"', calls[0][-1])
        self.assertIn("head_repository_id == .workflow_run.repository_id", calls[0][-1])

    def test_a_newer_refusal_cannot_resurrect_an_older_variant(self) -> None:
        name = "chromium-control-shard-1"
        base, drill = "a" * 64, "b" * 64
        ordinary = {"name": name, "run": "8"}
        # The newer judgment can be about an older artifact it recalled.
        rejected = {"name": name, "run": "3", "refused": 2}
        for fresh, stale, expected in ((drill, base, rejected), (base, drill, None)):
            with self.subTest(fresh=fresh):
                held, _ = proven.read_ledgers(
                    "owner/repo",
                    "main",
                    self.read({"10": {fresh: rejected}, "8": {stale: ordinary}}, []),
                    needed={stale},
                    superset={base: drill},
                )
                self.assertEqual(held[stale], expected)
        held, _ = proven.read_ledgers(
            "owner/repo",
            "main",
            self.read({"11": {drill: ordinary}, "10": {base: rejected}}, []),
            needed={base},
            superset={base: drill},
        )
        self.assertEqual(held[base], ordinary)

    def test_stop_downloading_once_the_requested_proofs_are_decided(self) -> None:
        calls: list[tuple[str, ...]] = []
        kept = {"name": "chromium-control-shard-1", "run": "3"}
        held, _ = proven.read_ledgers(
            "owner/repo",
            "main",
            self.read(
                {"10": {"a" * 64: kept, "b" * 64: None}, "7": {"b" * 64: kept}}, calls
            ),
            needed={"a" * 64, "b" * 64},
        )
        self.assertEqual(held, {"a" * 64: kept, "b" * 64: None})
        self.assertEqual([call[2] for call in calls if call[0] == "run"], ["10"])

    def test_a_malformed_ledger_entry_proves_nothing(self) -> None:
        held, _ = proven.read_ledgers(
            "owner/repo",
            "main",
            self.read(
                {
                    "5": {
                        "short": {"name": "ok", "run": "1"},
                        "d" * 64: {"name": "../escape", "run": "1"},
                        "e" * 64: {"name": "ok", "run": "1;2"},
                    }
                },
                [],
            ),
        )
        self.assertEqual(held, {"d" * 64: None, "e" * 64: None})


class GitHubReads(unittest.TestCase):
    """Evidence lands where a job of the run would have put it."""

    def test_recall_downloads_each_artifact_under_its_own_name(self) -> None:
        calls: list[tuple[str, ...]] = []
        proven.recall(
            [{"name": "chromium-control-shard-1", "run": "41"}],
            Path("raw"),
            "owner/repo",
            read=lambda *arguments: calls.append(arguments) or "",
        )
        self.assertEqual(
            calls,
            [
                (
                    "run",
                    "download",
                    "41",
                    "--repo",
                    "owner/repo",
                    "--name",
                    "chromium-control-shard-1",
                    "--dir",
                    str(Path("raw") / "chromium-control-shard-1"),
                )
            ],
        )

    def test_recall_names_evidence_it_could_not_fetch_and_fetches_the_rest(
        self,
    ) -> None:
        fetched = []

        def read(*arguments: str) -> str:
            if arguments[2] == "40":
                raise subprocess.CalledProcessError(1, "gh")
            fetched.append(arguments[6])
            return ""

        missing = proven.recall(
            [{"name": "expired", "run": "40"}, {"name": "kept", "run": "41"}],
            Path("raw"),
            "owner/repo",
            read=read,
        )
        self.assertEqual(missing, ["expired"])
        self.assertEqual(fetched, ["kept"])

    def test_recall_refuses_a_name_that_is_not_an_artifact_name(self) -> None:
        for entry in ({"name": "../escape", "run": "41"}, {"name": "ok", "run": "4;1"}):
            with self.assertRaises(ValueError):
                proven.recall([entry], Path("raw"), "owner/repo", read=lambda *a: "")


if __name__ == "__main__":
    unittest.main()
