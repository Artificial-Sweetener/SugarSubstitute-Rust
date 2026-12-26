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
"""Exercise discovery, notification and independent freshness without posting to GitHub."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import monitor
import watchdog

NOW = datetime(2026, 12, 26, tzinfo=timezone.utc)
REPO = "test/repo"


class MonitoringTests(unittest.TestCase):
    def test_incident_deduplicates_and_closes_only_its_own_outage(self):
        for subject in ("discovery", "qualification", "overdue qualification"):
            with self.subTest(subject=subject), patch.object(monitor, "gh") as gh:
                gh.side_effect = ["", "", "38\n", "38\n", "", ""]
                for problem in ("missing", "missing again", "", ""):
                    monitor.incident(REPO, subject, problem, "run")
                self.assertEqual(
                    [c.args[1] for c in gh.call_args_list if c.args[0] == "issue"],
                    ["create", "close"],
                )
                self.assertIn("github-actions[bot]", gh.call_args_list[0].args[-1])
                self.assertIn(
                    "sugarcubes-monitor:" + subject, gh.call_args_list[0].args[-1]
                )
                self.assertEqual(gh.call_args_list[4].args[2], "38")

    @patch.object(monitor, "incident")
    @patch.object(monitor, "gh")
    def test_dispatch_distinguishes_fresh_accepted_busy_and_late(self, gh, incident):
        for complete, age, status, dispatch, late in (
            (True, 0, "completed", False, False),
            (False, 0, "completed", True, False),
            (False, 1, "queued", False, False),
            (False, 180, "in_progress", False, True),
            (True, 181, "queued", False, True),
        ):
            with self.subTest(age=age, status=status, complete=complete):
                gh.reset_mock()
                run = dict(
                    event="workflow_dispatch",
                    status=status,
                    html_url="stalled",
                    created_at=(NOW - timedelta(minutes=age)).isoformat(),
                )
                gh.return_value = json.dumps(
                    {
                        "workflow_runs": [
                            run,
                            dict(run, event="push", status="queued", head_sha="old"),
                        ]
                    }
                )
                monitor.discover(REPO, "main", complete, NOW, "current", "current-sha")
                self.assertEqual(bool(incident.call_args.args[2]), late)
                self.assertEqual(
                    incident.call_args.args[3], "stalled" if late else "current"
                )
                self.assertEqual(gh.call_count, 1 + dispatch)
                if dispatch:
                    gh.assert_called_with(
                        "workflow",
                        "run",
                        monitor.WORKFLOW,
                        "--repo",
                        REPO,
                        "--ref",
                        "main",
                        "-f",
                        "watch=true",
                    )

    @patch.object(monitor, "incident")
    @patch.object(monitor, "gh")
    def test_a_push_proving_this_revision_defers_the_watch(self, gh, incident):
        run = dict(
            event="push",
            head_sha="current",
            status="queued",
            created_at=NOW.isoformat(),
        )
        gh.return_value = json.dumps({"workflow_runs": [run]})
        monitor.discover(REPO, "main", False, NOW, "url", "current")
        gh.assert_called_once()

    @patch.object(subprocess, "check_output")
    def test_independent_deadline_excludes_failed_and_future_runs(self, read):
        for age, conclusion, healthy in (
            (44, "success", True),
            (45, "success", False),
            (0, "failure", False),
            (-1, "success", False),
        ):
            run = dict(
                event="schedule",
                conclusion=conclusion,
                run_started_at=(NOW - timedelta(minutes=age)).isoformat(),
            )
            read.side_effect = [
                json.dumps({"default_branch": "main"}),
                json.dumps({"workflow_runs": [run]}),
            ]
            self.assertEqual(not watchdog.health(REPO, NOW), healthy)
            self.assertIn("branch=main", read.call_args.args[0][-1])
        for error in (OSError(), subprocess.TimeoutExpired("gh", 30), ValueError()):
            read.side_effect = error
            self.assertIn("Cannot read", watchdog.health(REPO, NOW))

    def test_failed_delivery_retries_then_recovers_once_across_restarts(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp) / "monitor" / "status"
            notify = Mock(side_effect=[OSError(), None, None])
            with self.assertRaises(OSError):
                watchdog.check(state, REPO, "late", notify)
            self.assertFalse(state.exists())
            for problem in ("late", "late", "", ""):
                self.assertEqual(
                    watchdog.check(state, REPO, problem, notify), not problem
                )
            self.assertEqual(notify.call_count, 3)
            self.assertIn("recovered", notify.call_args.args[0])

    def test_publication_depends_on_a_fresh_and_explicit_compatible_verdict(self):
        workflows = Path(__file__).parents[1] / "workflows"
        workflow = (workflows / monitor.WORKFLOW).read_text(encoding="utf-8")
        release = (workflows / "release.yml").read_text(encoding="utf-8")
        call = workflow.split("  workflow_call:", 1)[1].split("  pull_request:", 1)[0]
        self.assertIn("fresh:", call)
        self.assertIn("default: true", call)
        self.assertNotIn("watch:", call)
        gate = workflow.split("  diagnose:", 1)[1].split(
            "Require a complete compatible verdict", 1
        )[1]
        for output, required in (
            ("failed", "false"),
            ("complete", "true"),
            ("verdict", "Compatible"),
        ):
            self.assertIn(f"steps.result.outputs.{output} != '{required}'", gate)
        self.assertIn("steps.comparison_artifact.outcome != 'success'", gate)
        self.assertIn("run: exit 1", gate)
        self.assertIn(f"uses: ./.github/workflows/{monitor.WORKFLOW}", release)
        self.assertIn("needs.sugarcubes-compatibility.result == 'success'", release)

    def test_partial_checks_cannot_change_monitor_incidents(self):
        workflows = Path(__file__).parents[1] / "workflows"
        qualification = (workflows / monitor.WORKFLOW).read_text(encoding="utf-8")
        preview = qualification.split("  preview:", 1)[1].split("  first_alert:", 1)[0]
        self.assertIn("proven.py ledger", preview)
        self.assertNotIn("--compatible-key", preview)
        self.assertNotIn("steps.comparison_artifact", preview)
        final = qualification.split("  diagnose:", 1)[1]
        self.assertIn("id: comparison_artifact", final)
        self.assertIn('--compatible-key "$COMPATIBLE_KEY"', final)
        self.assertEqual(qualification.count("monitor.py qualification"), 1)
        self.assertIn(
            "monitor.py qualification", qualification.split("  diagnose:", 1)[1]
        )
        discover = (workflows / watchdog.WORKFLOW).read_text(encoding="utf-8")
        self.assertIn("always() && !cancelled()", discover)
        self.assertIn("steps.dispatch.outcome == 'success'", discover)
        self.assertNotIn("release.yml", discover)
