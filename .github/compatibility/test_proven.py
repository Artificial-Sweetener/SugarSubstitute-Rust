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
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import Any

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

    def test_the_pack_the_tooling_and_the_workflow_each_change_every_identity(
        self,
    ) -> None:
        seen = {proven.evidence_sources(self.root)}
        for path in (
            "Sugar/pack.py",
            ".github/compatibility/report.py",
            ".github/workflows/sugar-upstream-compatibility.yml",
        ):
            seen.add(self.change(path))
        self.assertEqual(len(seen), 4)


class KeptEvidence(unittest.TestCase):
    """Only a job whose identity is marked and whose evidence still exists is left out."""

    def setUp(self) -> None:
        self.jobs = [job("control", shard) for shard in ("chromium", "firefox")] + [
            job("upstream-head", "chromium", 2)
        ]

    def marks(self, *pairs: tuple[dict[str, Any], str]) -> dict[str, list[str]]:
        return proven.marked_runs(
            [proven.marker(marked["proof"], run) for marked, run in pairs]
            + ["sugar-proven-v1-not-a-marker", "unrelated-key"]
        )

    def everything(self, run: str) -> set[str]:
        return {proven.artifact(each) for each in self.jobs}

    def test_a_job_without_a_marker_runs(self) -> None:
        scheduled, recalled, sampled = proven.split(self.jobs, {}, lambda run: set())
        self.assertEqual(scheduled, self.jobs)
        self.assertEqual(recalled, [])
        self.assertIsNone(sampled)

    def test_a_marked_job_reuses_the_newest_run_that_still_holds_its_evidence(
        self,
    ) -> None:
        first = self.jobs[0]
        runs = self.marks((first, "7"), (first, "12"), (first, "9"))
        held = {
            "12": set(),
            "9": {"chromium-control-shard-1"},
            "7": {"chromium-control-shard-1"},
        }
        scheduled, recalled, _ = proven.split(self.jobs, runs, held.__getitem__)
        self.assertEqual(scheduled, self.jobs[1:])
        self.assertEqual(recalled, [{"name": "chromium-control-shard-1", "run": "9"}])

    def test_a_marker_whose_evidence_expired_means_the_job_runs(self) -> None:
        runs = self.marks((self.jobs[0], "7"))
        scheduled, recalled, _ = proven.split(self.jobs, runs, lambda run: set())
        self.assertEqual(scheduled, self.jobs)
        self.assertEqual(recalled, [])

    def test_a_changed_host_runs_alone(self) -> None:
        runs = self.marks(*((marked, "7") for marked in self.jobs))
        moved = copy.deepcopy(self.jobs)
        moved[2] = job("upstream-head", "chromium", 2, core="c" * 40)
        scheduled, recalled, _ = proven.split(moved, runs, self.everything)
        self.assertEqual(scheduled, [moved[2]])
        self.assertEqual(
            [entry["name"] for entry in recalled],
            ["chromium-control-shard-1", "firefox-control-shard-1"],
        )

    def test_the_flakiness_sample_repeats_one_proven_job_and_walks_through_all(
        self,
    ) -> None:
        runs = self.marks(*((marked, "7") for marked in self.jobs))
        repeated = set()
        for number in range(len(self.jobs)):
            scheduled, recalled, sampled = proven.split(
                self.jobs, runs, self.everything, sample=number
            )
            self.assertEqual(len(scheduled), 1)
            self.assertEqual(proven.artifact(scheduled[0]), sampled)
            self.assertEqual(len(recalled), len(self.jobs) - 1)
            self.assertNotIn(sampled, [entry["name"] for entry in recalled])
            repeated.add(sampled)
        self.assertEqual(len(repeated), len(self.jobs))

    def test_a_sample_with_nothing_proven_repeats_nothing(self) -> None:
        scheduled, _, sampled = proven.split(self.jobs, {}, lambda run: set(), sample=3)
        self.assertEqual(scheduled, self.jobs)
        self.assertIsNone(sampled)


class GitHubReads(unittest.TestCase):
    """Markers come from the named branch alone and evidence lands where a job would put it."""

    def test_reuse_reads_markers_of_the_branch_and_each_holding_run_once(self) -> None:
        jobs = [job("control", "chromium"), job("control", "firefox")]
        calls: list[tuple[str, ...]] = []

        def read(*arguments: str) -> str:
            calls.append(arguments)
            if "caches" in arguments[2]:
                return "\n".join(proven.marker(each["proof"], "41") for each in jobs)
            return "chromium-control-shard-1\nfirefox-control-shard-1\n"

        scheduled, recalled, _ = proven.reuse(jobs, "owner/repo", "main", read=read)
        self.assertEqual(scheduled, [])
        self.assertEqual({entry["run"] for entry in recalled}, {"41"})
        self.assertEqual(len(calls), 2)
        self.assertIn("ref=refs/heads/main", calls[0][2])
        self.assertIn(f"key={proven.MARKER}", calls[0][2])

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
