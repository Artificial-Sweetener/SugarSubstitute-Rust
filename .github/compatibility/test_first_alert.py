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
"""Verify early notification on a paired shard and continuity with the final incident."""

from __future__ import annotations

import json
from contextlib import chdir, redirect_stdout
from io import StringIO
from datetime import datetime, timezone
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch

from shards import SHARD_COUNT
from first_alert import Shard, first_difference, load_shard, qualified_jobs_done, watch
from issue_alert import MARKER, publish, publish_first
from report import Check, main as report_main


class FirstAlert(unittest.TestCase):
    def setUp(self) -> None:
        self.name = "test the workflow save command"
        self.key = (self.name, "chromium")
        self.rule = {
            "id": "save",
            "test": self.name,
            "owners": ["frame.ts"],
            "assumption": "The copy still contains the graph.",
            "repair": "Compare the saved files.",
        }
        self.old = {"name": "control", "core": "old", "frontend": "1"}
        self.new = {"name": "release", "core": "new", "frontend": "2"}

    def shard(self, error: str = "", value: str = "saved") -> Shard:
        check = Check(
            *self.key,
            "Sugar/scenario.ts",
            12,
            error,
            (),
            (),
            host_states=({"file": value},),
        )
        return Shard("product", "suite", {self.key: check})

    def test_requires_passing_control_matching_sources_and_completed_feature(
        self,
    ) -> None:
        def compare(control: Shard, candidate: Shard):
            return first_difference(
                control, candidate, self.old, self.new, [self.rule], "run", 2
            )

        self.assertIsNone(compare(self.shard(), self.shard()))
        self.assertIsNone(
            compare(self.shard("already failed"), self.shard("failed differently"))
        )
        self.assertIsNone(
            compare(self.shard(), self.shard('while setting up "loaded"'))
        )
        with self.assertRaisesRegex(ValueError, "sources differ"):
            compare(self.shard(), Shard("other", "suite", self.shard().observed))
        self.assertIsNone(compare(self.shard(), self.shard(value="empty")))
        change = compare(self.shard(), self.shard("Expected: saved\nReceived: empty"))
        self.assertIsNotNone(change)
        self.assertIn("saved", change.body)
        self.assertIn("empty", change.body)
        self.assertIn("frame.ts", change.body)
        self.rule["required_outcomes"] = ["saved"]
        self.assertIsNone(compare(self.shard(), self.shard("Expected: saved")))
        self.assertIn("--project chromium", change.body)
        self.assertIn(r"(?: @\S+)*$", change.body)

    def test_wrong_host_or_partition_cannot_supply_early_proof(self) -> None:
        """Validate source identity before an assertion can open an incident."""
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "versions.json").write_text(
                json.dumps(self.old), encoding="utf-8"
            )
            with self.assertRaisesRegex(ValueError, "version differs"):
                load_shard(folder, self.new, "chromium", 2, 3)
            with self.assertRaisesRegex(ValueError, "Missing startup"):
                load_shard(folder, self.old, "chromium", 2, 3)
            log = folder / "comfy.log"
            log.write_text("comfyui-frontend-package version: 2")
            with self.assertRaisesRegex(ValueError, "Comfy started with 2"):
                load_shard(folder, self.old, "chromium", 2, 3)
            log.write_text("comfyui-frontend-package version: 1")
            (folder / "pack-source.json").write_text(
                json.dumps({"product": "a" * 64, "suite": "b" * 64}), encoding="utf-8"
            )
            (folder / "checks.json").write_text(
                json.dumps({"config": {"shard": {"current": 1, "total": 3}}}),
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "different partition"):
                load_shard(folder, self.old, "chromium", 2, 3)

    def test_plain_and_nested_jobs_finish_even_with_a_missing_artifact(self) -> None:
        for prefix in ("", "Qualify SugarCubes on every ComfyUI host / "):
            rows = (
                prefix
                + "qualify / chromium / control / 2\tcompleted\nfirst alert\tin_progress"
            )
            with patch("first_alert.read_actions", return_value=rows):
                self.assertTrue(qualified_jobs_done("repo", "1", "1"))
            with patch(
                "first_alert.read_actions",
                return_value=rows.replace("completed", "queued"),
            ):
                self.assertFalse(qualified_jobs_done("repo", "1", "1"))

    def test_candidate_arriving_first_waits_only_for_its_control(self) -> None:
        candidate = "first-1-chromium-release-shard-2"
        control = "first-1-chromium-control-shard-2"
        old_attempt = "first-0-chromium-control-shard-2"
        listings = iter([candidate + "\n" + old_attempt, candidate + "\n" + control])
        downloaded = []

        def actions(*args: str) -> str:
            if args[0] == "api":
                return next(listings)
            downloaded.append(args[args.index("--name") + 1])
            return ""

        with (
            tempfile.TemporaryDirectory() as temp,
            patch("first_alert.read_actions", actions),
            patch("first_alert.qualified_jobs_done", return_value=False),
            patch("first_alert.time.sleep") as wait,
            patch("first_alert.load_contracts", return_value=[self.rule]),
            patch(
                "first_alert.load_shard",
                side_effect=[self.shard(), self.shard("saved file was empty")],
            ),
        ):
            change = watch(
                {
                    "include": [self.new, self.old],
                    "partitions": {
                        lane["name"]: {"chromium": SHARD_COUNT, "firefox": SHARD_COUNT}
                        for lane in (self.new, self.old)
                    },
                },
                Path(temp),
                "test/repo",
                "123",
                "1",
                "run",
            )
        self.assertIsNotNone(change)
        self.assertIn("saved file was empty", change.body)
        self.assertEqual(downloaded, [control, candidate])
        wait.assert_called_once_with(30)

    def test_a_job_is_compared_with_the_kept_evidence_of_a_control_the_run_did_not_repeat(
        self,
    ) -> None:
        candidate = "first-1-chromium-release-shard-2"
        downloaded = []

        def actions(*args: str) -> str:
            if args[0] == "api":
                return candidate
            downloaded.append((args[2], args[args.index("--name") + 1]))
            return ""

        matrix = {
            "include": [self.new, self.old],
            "partitions": {
                lane["name"]: {"chromium": 2, "firefox": 1}
                for lane in (self.new, self.old)
            },
        }
        kept = {
            "chromium-control-shard-1": "77",
            "chromium-control-shard-2": "77",
            "chromium-release-shard-1": "77",
            "firefox-control-shard-1": "77",
            "firefox-release-shard-1": "77",
        }
        with (
            tempfile.TemporaryDirectory() as temp,
            patch("first_alert.read_actions", actions),
            patch("first_alert.qualified_jobs_done", return_value=True),
            patch("first_alert.load_contracts", return_value=[self.rule]),
            patch(
                "first_alert.load_shard",
                side_effect=[self.shard(), self.shard("saved file was empty")],
            ),
        ):
            change = watch(matrix, Path(temp), "test/repo", "123", "1", "run", kept)
        self.assertIsNotNone(change)
        self.assertIn("saved file was empty", change.body)
        self.assertEqual(
            downloaded, [("77", "chromium-control-shard-2"), ("123", candidate)]
        )

    def test_final_job_records_real_phase_intervals_and_reports_an_early_job_failure(
        self,
    ) -> None:
        """Exercise the final reporter entry point with an isolated issue sink and clock."""
        with tempfile.TemporaryDirectory() as temp, chdir(temp):
            root = Path(temp)
            env = {
                "GITHUB_RUN_ID": "2",
                "GITHUB_REPOSITORY": "test/repo",
                "GITHUB_STEP_SUMMARY": str(root / "summary"),
                "GITHUB_OUTPUT": str(root / "outputs"),
                "DISCOVERED_AT": "2026-11-29T00:00:00Z",
                "FIRST_SEEN_AT": "2026-11-29T00:02:00Z",
                "FIRST_PUBLISHED_AT": "2026-11-29T00:02:01Z",
                "FIRST_REPORTER_STATUS": "success",
            }
            with (
                patch("report.os.environ", env),
                patch(
                    "sys.argv",
                    [
                        "report",
                        "--matrix",
                        '{"include":[]}',
                        "--evidence",
                        temp,
                        "--publish",
                    ],
                ),
                patch(
                    "report.summarize",
                    return_value=(MARKER + "\nfull report", False, True),
                ),
                patch("report.publish") as post,
                patch("report.datetime", wraps=datetime) as clock,
            ):
                clock.now.return_value = datetime(
                    2026, 11, 29, 0, 9, tzinfo=timezone.utc
                )
                report_main()
                timing = json.loads((root / "alert-timing.json").read_bytes())
                self.assertEqual(
                    (
                        timing["secondsToFirstConfirmedDifference"],
                        timing["secondsToFirstIssueNotification"],
                        timing["secondsToFinalReport"],
                    ),
                    (120, 121, 540),
                )
                post.assert_called_once()
                self.assertIn("Compatible", post.call_args.args[0])
                self.assertEqual(post.call_args.args[1:], (False, "test/repo"))
                del env["FIRST_SEEN_AT"], env["FIRST_PUBLISHED_AT"]
                env["FIRST_REPORTER_STATUS"] = "failure"
                # Capture the simulated failure before Actions treats it as a real annotation.
                with redirect_stdout(StringIO()) as annotation:
                    report_main()
                self.assertIn(
                    "::error title=Incomplete SugarCubes qualification::",
                    annotation.getvalue(),
                )
                post.assert_called_once()
                self.assertIn("Inconclusive", (root / "outputs").read_text())
                self.assertIn(
                    "First-alert delivery needs attention",
                    (root / "summary").read_text("utf8"),
                )
                timing = json.loads((root / "alert-timing.json").read_bytes())
                self.assertIsNone(timing["secondsToFirstIssueNotification"])
                self.assertEqual(timing["firstReporter"], "failure")

    def test_first_and_final_reports_share_one_issue_and_retries_preserve_the_full_report(
        self,
    ) -> None:
        issue = {}
        comments = []
        writes = []

        def github(*args: str) -> str:
            if args[:2] == ("api", "--paginate"):
                if "issues?state=open" in args[2]:
                    return json.dumps(issue) if issue else ""
                return "\n".join(comment.splitlines()[0] for comment in comments)
            if args[:2] == ("issue", "create"):
                self.assertFalse(issue)
                issue.update(number=7, body=Path(args[-1]).read_text("utf8"))
            elif args[:2] == ("issue", "comment"):
                comments.append(Path(args[-1]).read_text("utf8"))
            elif args[:3] == ("api", "--method", "PATCH"):
                issue["body"] = Path(args[-1].removeprefix("body=@")).read_text("utf8")
            else:
                self.fail(str(args))
            writes.append(args[1])
            return ""

        with patch("issue_alert.gh", github):
            self.assertTrue(publish_first("Measured difference", "a" * 64, "test/repo"))
            self.assertFalse(
                publish_first("Measured difference", "a" * 64, "test/repo")
            )
            publish(MARKER + "\n### Full results\n**8 failures**", True, "test/repo")
            final_body = issue["body"]
            self.assertIn("Full results", final_body)
            self.assertFalse(publish_first("Same change", "a" * 64, "test/repo"))
            self.assertTrue(publish_first("Another change", "b" * 64, "test/repo"))
            self.assertFalse(publish_first("Retry", "b" * 64, "test/repo"))
        self.assertEqual(issue["body"], final_body)
        self.assertEqual(writes.count("create"), 1)
        self.assertIn("Another change", comments[-1])
