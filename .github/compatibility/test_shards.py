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
"""Exercise the full report reader against complete and interrupted browser partitions."""

import tempfile
import unittest
from pathlib import Path

from contract_cases import (
    SUPPORT,
    firefox_cases,
    load_contracts,
    runs_in,
    scheduled_browsers,
)
from report import InterruptedChecks, checks
from shards import SHARD_COUNT, assemble, partition_count, read, restrict_proofs, write
from tools.compatibility.scenario_index import load_browser_scenarios


class ShardedEvidence(unittest.TestCase):
    """Keep independently scheduled cases and their evidence attributable to the exact job."""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.raw = root / "raw"
        self.output = root / "joined"
        self.lane = {"name": "control", "core": "old", "frontend": "1.0"}
        self.plan = self.raw / "browser-plan"
        self.plan.mkdir(parents=True)
        for number in (1, 2, 3):
            title = f"scenario {number}"
            source = {"file": "graph.live.ts", "line": number}
            write(self.plan, f"firefox-control-{number}.json", {title: source})
            shard = self.shard(number)
            artifact = shard / "artifacts" / title / "frame.txt"
            artifact.parent.mkdir(parents=True)
            artifact.write_text(title)
            check = {
                "title": title,
                **source,
                "tests": [
                    {
                        "projectName": "firefox",
                        "results": [
                            {
                                "status": "passed",
                                "attachments": [
                                    {
                                        "name": "frame",
                                        "path": f"Z:/host/artifacts/{title}/frame.txt",
                                    }
                                ],
                            }
                        ],
                    }
                ],
            }
            write(
                shard,
                "checks.json",
                {
                    "config": {"shard": {"current": number, "total": 3}},
                    "suites": [{"specs": [check]}],
                },
            )
            write(shard, "versions.json", self.lane)
            write(shard, "pack-source.json", {"pack": "original", "suite": "same"})
            write(shard, "upstream.json", {"frontend": {"marker": []}})
            write(
                shard,
                "coverage-index.json",
                {
                    "graph.ts": {
                        "area": ["graph"],
                        "assertions": ["contract"],
                        "reached": [title],
                    }
                },
            )
            write(
                shard,
                "stages.json",
                {
                    "install": "success",
                    "runtime": "success",
                    "inventory": "skipped",
                    "drill": "skipped",
                },
            )
            (shard / "comfy.log").write_text(
                f"host {number} comfyui-frontend-package version: 1.0",
                encoding="utf-8-sig",
            )

    def shard(self, number: int) -> Path:
        return self.raw / f"firefox-control-shard-{number}"

    def join(self) -> tuple[Path, list[str]]:
        issues = assemble(self.raw, self.output, "firefox", self.lane, 3)
        return self.output / "firefox-control", issues

    def test_all_shards_keep_trace_paths_logs_coverage_and_real_failures(self) -> None:
        part = self.shard(3)
        report = read(part, "checks.json")
        result = report["suites"][0]["specs"][0]["tests"][0]["results"][0]
        result.update(status="failed", errors=[{"message": "Expected cube bounds"}])
        write(part, "checks.json", report)
        write(part, "stages.json", {**read(part, "stages.json"), "runtime": "failure"})
        write(
            part,
            "renderer-module-review.json",
            {"artifacts/scenario 3/frame.txt": {"markers": {}}},
        )
        joined, issues = self.join()
        self.assertEqual(issues, [])
        outcomes = checks(joined / "checks.json")
        self.assertEqual(len(outcomes), 3)
        failed = outcomes["scenario 3", "firefox"]
        self.assertIn("Expected cube bounds", failed.error)
        self.assertEqual((joined / failed.attachments[0]).read_text(), "scenario 3")
        self.assertEqual(
            read(joined, "renderer-module-review.json"),
            read(part, "renderer-module-review.json"),
        )
        self.assertEqual(
            read(joined, "coverage-index.json")["graph.ts"]["reached"],
            ["scenario 1", "scenario 2", "scenario 3"],
        )
        self.assertEqual(
            read(joined, "shard-index.json")["scenarios"]["scenario 3"], part.name
        )
        self.assertIn("host 2", (joined / "comfy.log").read_text())
        self.assertEqual(read(joined, "stages.json")["runtime"], "failure")

    def test_missing_shard_preserves_observed_cases_and_names_every_unstarted_case(
        self,
    ) -> None:
        self.shard(2).rename(self.raw / "unavailable")
        joined, issues = self.join()
        self.assertIn("shard-2", issues[0])
        with self.assertRaises(InterruptedChecks) as raised:
            checks(joined / "checks.json")
        self.assertEqual(
            set(raised.exception.outcomes),
            {("scenario 1", "firefox"), ("scenario 3", "firefox")},
        )
        self.assertEqual(
            raised.exception.unfinished,
            [{"scenario": "scenario 2", "browser": "firefox", "status": "unstarted"}],
        )
        self.assertEqual(read(joined, "shard-index.json")["unobserved"], ["scenario 2"])
        self.assertEqual(
            read(joined, "shard-index.json")["accepted"],
            [self.shard(i).name for i in (1, 3)],
        )

    def test_server_exception_withdraws_each_affected_shard_only(self) -> None:
        (self.shard(2) / "comfy.log").write_text(
            "comfyui-frontend-package version: 1.0\nsecond\n", encoding="utf-8"
        )
        joined, errors = self.join()
        self.assertFalse(errors)
        self.assertEqual(
            (joined / "comfy.log").read_text().splitlines()[8].split(" comfyui")[0],
            "host 3",
        )
        restrict_proofs(joined, log_lines=[3, 9])
        self.assertEqual(
            read(joined, "shard-index.json")["accepted"], [self.shard(2).name]
        )

    def test_missing_capture_withdraws_only_the_job_that_needed_it(self) -> None:
        joined, errors = self.join()
        self.assertFalse(errors)
        restrict_proofs(joined, {"scenario 2"})
        self.assertEqual(
            read(joined, "shard-index.json")["accepted"],
            [self.shard(i).name for i in (1, 3)],
        )
        restrict_proofs(joined)
        self.assertEqual(read(joined, "shard-index.json")["accepted"], [])

    def test_same_title_from_a_different_assertion_site_is_not_evidence(self) -> None:
        document = read(self.shard(2), "checks.json")
        document["suites"][0]["specs"][0]["line"] = 88
        write(self.shard(2), "checks.json", document)
        joined, errors = self.join()
        self.assertIn("source differs", errors[0])
        self.assertNotIn(
            self.shard(2).name, read(joined, "shard-index.json")["accepted"]
        )

    def test_manager_replacing_frontend_after_discovery_invalidates_only_its_job(
        self,
    ) -> None:
        (self.shard(2) / "comfy.log").write_text(
            "[INFO] comfyui-frontend-package version: 0.9\n", encoding="utf-8"
        )
        joined, errors = self.join()
        self.assertIn("Expected frontend 1.0, Comfy started with 0.9", errors[0])
        self.assertCountEqual(
            read(joined, "shard-index.json")["accepted"],
            [self.shard(1).name, self.shard(3).name],
        )

    def test_product_and_suite_digests_cannot_hide_changed_host_inputs(self) -> None:
        write(
            self.shard(2),
            "versions.json",
            {**self.lane, "frontend_override_index_sha256": "changed"},
        )
        joined, errors = self.join()
        self.assertTrue(errors)
        self.assertNotIn(
            self.shard(2).name, read(joined, "shard-index.json")["accepted"]
        )

    def test_review_only_commit_mix_keeps_the_same_installed_sources(self) -> None:
        """Reproduce issue 31 with a sampled job from a newer report revision."""
        for number in (1, 2, 3):
            revision = ("a" if number == 1 else "b") * 40
            write(
                self.shard(number),
                "versions.json",
                {
                    **self.lane,
                    "sugar": revision,
                    "suite_commit": revision,
                },
            )
            write(
                self.shard(number),
                "pack-source.json",
                {
                    "product": "a" * 64,
                    "suite": "b" * 64,
                },
            )
        joined, issues = self.join()
        self.assertEqual(issues, [])
        self.assertEqual(len(read(joined, "shard-index.json")["scenarios"]), 3)

    def test_wrong_pack_is_excluded_even_if_its_cases_passed(self) -> None:
        write(self.shard(2), "pack-source.json", {"pack": "different"})
        joined, issues = self.join()
        self.assertIn("differs between shards", issues[0])
        self.assertEqual(read(joined, "shard-index.json")["unobserved"], ["scenario 2"])

    def test_cross_shard_duplicate_cannot_replace_an_unstarted_case(self) -> None:
        part = self.shard(2)
        doc = read(part, "checks.json")
        doc["suites"][0]["specs"][0]["title"] = "scenario 1"
        write(part, "checks.json", doc)
        joined, issues = self.join()
        self.assertIn("duplicate scenario identity", issues[0])
        self.assertEqual(read(joined, "shard-index.json")["unobserved"], ["scenario 2"])

    def test_failed_launcher_is_visible_even_when_another_shard_has_a_real_failure(
        self,
    ) -> None:
        part = self.shard(1)
        write(part, "stages.json", {**read(part, "stages.json"), "runtime": "failure"})
        joined, issues = self.join()
        self.assertIn("without a terminal assertion failure", issues[0])
        with self.assertRaises(InterruptedChecks) as raised:
            checks(joined / "checks.json")
        self.assertEqual(len(raised.exception.outcomes), 3)

    def test_mismatched_runner_partition_or_missing_plan_cannot_turn_green(
        self,
    ) -> None:
        part = self.shard(2)
        doc = read(part, "checks.json")
        doc["config"]["shard"]["total"] = 2
        write(part, "checks.json", doc)
        (self.plan / "firefox-control-3.json").unlink()
        joined, issues = self.join()
        self.assertTrue(any("different shard" in item for item in issues))
        self.assertTrue(any("planned scenarios unavailable" in item for item in issues))
        self.assertEqual(read(joined, "shard-index.json")["unobserved"], ["scenario 2"])


class BrowserSchedule(unittest.TestCase):
    """Run Firefox only where a scenario reaches a browser-engine surface."""

    def test_a_selection_never_gives_firefox_an_empty_shard(self) -> None:
        rules = load_contracts()
        tagged = load_browser_scenarios(SUPPORT)
        dependent = next(r for r in rules if any(r["test"] in t for t in tagged))
        independent = [r for r in rules if not any(r["test"] in t for t in tagged)]
        selected = [dependent, *independent]
        self.assertGreater(partition_count(selected, "chromium"), 1)
        self.assertEqual(
            partition_count(selected, "firefox"), len(firefox_cases([dependent]))
        )
        self.assertEqual(partition_count(rules, "chromium"), SHARD_COUNT)

    def test_a_matrix_names_only_known_browsers_once(self) -> None:
        self.assertEqual(scheduled_browsers({}), ("chromium", "firefox"))
        self.assertEqual(
            scheduled_browsers({"browsers": ["firefox", "chromium"]}),
            ("chromium", "firefox"),
        )
        for invalid in ([], ["chromium", "chromium"], ["webkit"], "chromium"):
            with self.assertRaises(ValueError):
                scheduled_browsers({"browsers": invalid})

    def test_firefox_runs_only_tagged_scenarios(self) -> None:
        tagged = next(iter(load_browser_scenarios(SUPPORT)))
        self.assertTrue(runs_in("firefox", tagged))
        self.assertTrue(runs_in("chromium", "a scenario nobody tagged"))
        self.assertFalse(runs_in("firefox", "a scenario nobody tagged"))
