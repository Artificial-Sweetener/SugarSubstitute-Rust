"""Check that reviewed compatibility findings stop failing a run while new ones and real failures still fail."""

from __future__ import annotations

from datetime import date, timedelta
import json
import tempfile
import unittest
from pathlib import Path

import reviewed_findings as reviewable
from report import summarize
from reviewed_findings import ReviewLedger, fingerprint, load_record, record


def write_host(root: Path, name: str, core: dict[str, str], status: str) -> None:
    directory = root / name
    directory.mkdir(parents=True)
    (directory / "versions.json").write_text(
        json.dumps({"name": name, "core": name, "frontend": "test"})
    )
    (directory / "upstream.json").write_text(
        json.dumps({"core": core, "frontend": {}})
    )
    (directory / "comfy.log").touch()
    spec = {
        "title": "cube face opens",
        "file": "faces.live.ts",
        "line": 12,
        "tests": [{"projectName": "chromium", "results": [{"status": status}]}],
    }
    (directory / "checks.json").write_text(json.dumps({"suites": [{"specs": [spec]}]}))


MATRIX = {
    "include": [
        {"name": name, "core": name, "frontend": "test"} for name in ("control", "next")
    ]
}


EXCUSED = {
    "kind": "backend-exception",
    "reason": "ComfyUI's own",
    "exception": "KeyError: 'x'",
    "owner": "SugarCubes compatibility reporter",
    "review_by": "2027-03-31",
    "fingerprints": ["0" * 24],
}


class ReviewedFindings(unittest.TestCase):
    def test_a_finding_is_identified_by_what_changed_not_where_it_was_seen(
        self,
    ) -> None:
        ledger = ReviewLedger({})
        self.assertTrue(ledger.observe(reviewable.PRESENTATION, ["a", "b"], "a"))
        self.assertTrue(ledger.observe(reviewable.PRESENTATION, ["a", "b"], "a again"))
        self.assertEqual(len(ledger.unreviewed()), 1)
        reviewed = ReviewLedger({fingerprint(reviewable.PRESENTATION, ["a", "b"]): "ok"})
        self.assertFalse(reviewed.observe(reviewable.PRESENTATION, ["a", "b"], "a"))
        self.assertNotEqual(
            fingerprint(reviewable.PRESENTATION, ["a", "b"]),
            fingerprint(reviewable.THEME_ROLE, ["a", "b"]),
        )

    def test_identifiers_a_run_generates_do_not_change_the_fingerprint(self) -> None:
        def boundary(node: str, cube: str) -> list[object]:
            return ["chromium", "--sugarcube-boundary-position", None, [f"node {node} output 0: 12px", f"node {cube}-1 output 0: 20px"], []]

        self.assertEqual(
            fingerprint(reviewable.PRESENTATION, boundary("486d3cd7-6e52-402f-be3f-bdf4d48368be", "sugar-9091e44669a3")),
            fingerprint(reviewable.PRESENTATION, boundary("a0736bec-62d5-4609-92c9-09f54a22d543", "sugar-0123456789ab")),
        )
        self.assertNotEqual(
            fingerprint(reviewable.PRESENTATION, ["chromium", "--node-width", None, ["node 1: 270px"], []]),
            fingerprint(reviewable.PRESENTATION, ["chromium", "--node-width", None, ["node 1: 276px"], []]),
        )

    def test_the_record_refuses_groups_without_reason_or_named_exception(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "reviewed.json"
            for group in (
                {"kind": "presentation", "reason": " ", "fingerprints": ["0" * 24]},
                {"kind": "presentation", "reason": "r", "fingerprints": []},
                {"kind": "presentation", "reason": "r", "fingerprints": ["xyz"]},
                {"kind": "unknown", "reason": "r", "fingerprints": ["0" * 24]},
                {"kind": "backend-exception", "reason": "r", "fingerprints": ["0" * 24]},
                {**EXCUSED, "owner": " "},
                {**EXCUSED, "review_by": "soon"},
                {key: value for key, value in EXCUSED.items() if key != "review_by"},
                {
                    "kind": "presentation",
                    "reason": "r",
                    "fingerprints": ["0" * 24],
                    "review_by": "2027-03-31",
                },
            ):
                path.write_text(json.dumps({"groups": [group]}))
                with self.assertRaises(ValueError):
                    load_record(path, date(2027, 1, 15))
            self.assertEqual(load_record(Path(temp) / "absent.json"), {})

    def test_an_excused_backend_exception_is_reviewed_by_its_date(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "reviewed.json"
            path.write_text(json.dumps({"groups": [EXCUSED]}))
            self.assertEqual(
                load_record(path, date(2027, 3, 31)), {"0" * 24: "ComfyUI's own"}
            )
            with self.assertRaisesRegex(
                ValueError,
                "reviewed-findings.json: backend exception KeyError: 'x': the review of "
                r"this exclusion was due on 2027-03-31 \(SugarCubes compatibility reporter\)",
            ):
                load_record(path, date(2027, 4, 1))

    def test_the_committed_record_names_who_reviews_each_excused_exception(self) -> None:
        groups = json.loads(reviewable.RECORD.read_text(encoding="utf-8"))["groups"]
        excused = [g for g in groups if g["kind"] == reviewable.BACKEND_EXCEPTION]
        self.assertTrue(excused)
        for group in excused:
            due = date.fromisoformat(group["review_by"])
            self.assertTrue(group["owner"].strip())
            self.assertTrue(load_record(today=due))

    def test_source_changes_are_diagnostic_and_a_real_failure_always_fails(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "evidence"
            write_host(root, "control", {"nodes.Cube": "(self, face)"}, "passed")
            write_host(root, "next", {"nodes.Cube": "(self, face, mode)"}, "passed")
            body, failed, _ = summarize(MATRIX, root, "test-url", reviewed={})
            self.assertFalse(failed, body)
            self.assertIn("1 of 1 are not in the reviewed record", body)
            [finding] = json.loads((root / "next" / reviewable.FINDINGS_FILE).read_text())
            self.assertEqual(finding["kind"], reviewable.CORE_SIGNATURE)
            self.assertIsNone(finding["reviewed"])

            path = Path(temp) / "reviewed-findings.json"
            reason = "ComfyUI added an optional mode; SugarCubes passes face only"
            self.assertEqual(
                record(root, reviewable.CORE_SIGNATURE, reason, "nodes.Cube", path=path),
                1,
            )
            reviewed = load_record(path)
            body, failed, _ = summarize(MATRIX, root, "test-url", reviewed=reviewed)
            self.assertFalse(failed, body)
            self.assertIn("All 1 are in the reviewed record", body)
            [finding] = json.loads((root / "next" / reviewable.FINDINGS_FILE).read_text())
            self.assertEqual(finding["reviewed"], reason)
            self.assertEqual(
                record(root, reviewable.CORE_SIGNATURE, reason, path=path), 0
            )

            write_host(root / "broken", "next", {"nodes.Cube": "(self, face, mode)"}, "failed")
            write_host(root / "broken", "control", {"nodes.Cube": "(self, face)"}, "passed")
            _, failed, _ = summarize(MATRIX, root / "broken", "test-url", reviewed=reviewed)
            self.assertTrue(failed)

    def test_a_group_recorded_with_varying_values_matches_what_changed_whatever_its_values(
        self,
    ) -> None:
        def boundary(selector: str, value: str) -> tuple[list[object], list[object]]:
            identity = ["chromium", selector, None, [f"node 1 output 0: {value}"], []]
            return identity, ["chromium", selector, None]

        with tempfile.TemporaryDirectory() as temp:
            evidence = Path(temp) / "evidence"
            (evidence / "next").mkdir(parents=True)
            seen = ReviewLedger({})
            for value in ("12px", "14.33px"):
                identity, steady = boundary("--boundary", value)
                seen.observe(reviewable.PRESENTATION, identity, value, steady)
            seen.write(evidence / "next")
            path = Path(temp) / "reviewed.json"
            reason = "port positions are sampled while the graph settles"
            self.assertEqual(
                record(evidence, reviewable.PRESENTATION, reason, path=path, values_vary=True),
                1,
            )
            [group] = json.loads(path.read_text())["groups"]
            self.assertEqual(group["values"], reviewable.VALUES_VARY)

            ledger = ReviewLedger(load_record(path))
            identity, steady = boundary("--boundary", "16.93px")
            self.assertFalse(ledger.observe(reviewable.PRESENTATION, identity, "a", steady))
            identity, steady = boundary("--other", "12px")
            self.assertTrue(ledger.observe(reviewable.PRESENTATION, identity, "b", steady))
            self.assertTrue(ledger.observe(reviewable.PRESENTATION, identity, "c"))
            self.assertEqual(len(ledger.unreviewed()), 1)

    def test_a_reviewed_backend_exception_still_matches_after_comfyui_moves_its_lines(
        self,
    ) -> None:
        def traceback(server_line: int) -> str:
            return (
                "Traceback (most recent call last):\n"
                f'  File "D:\\a\\_temp\\comfy-x\\comfy\\server.py", line {server_line}, in origin_only_middleware\n'
                '  File "D:\\a\\_temp\\comfy-x\\profile\\custom_nodes\\SugarCubes\\sugarcubes\\frontend_assets.py", line 41, in set_module_type\n'
                f'  File "D:\\a\\_temp\\comfy-x\\comfy\\app\\user_manager.py", line {server_line - 149}, in get_request_user_id\n'
                "KeyError: 'Unknown user: '\n"
            )

        exception = "KeyError: 'Unknown user: '"
        operations = [
            "ComfyUI/server.py in origin_only_middleware",
            "Sugar/sugarcubes/frontend_assets.py in set_module_type",
            "ComfyUI/app/user_manager.py in get_request_user_id",
        ]
        reviewed = {
            fingerprint(reviewable.BACKEND_EXCEPTION, [exception, operations]): "ComfyUI's own"
        }
        for server_line in (238, 239):
            with tempfile.TemporaryDirectory() as temp:
                root = Path(temp) / "evidence"
                write_host(root, "control", {}, "passed")
                write_host(root, "next", {}, "passed")
                (root / "next" / "comfy.log").write_text(traceback(server_line))
                body, failed, _ = summarize(MATRIX, root, "test-url", reviewed=reviewed)
                self.assertFalse(failed, body)
                self.assertIn("This exception is ComfyUI's own, in the reviewed record.", body)

    def test_a_backend_exception_is_recorded_only_by_name(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(ValueError):
                record(
                    Path(temp),
                    reviewable.BACKEND_EXCEPTION,
                    "ComfyUI's own",
                    path=Path(temp) / "r.json",
                )

    def test_a_recorded_backend_exception_names_its_owner_and_review_date(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            evidence = Path(temp) / "evidence" / "next"
            evidence.mkdir(parents=True)
            exception = "KeyError: 'x'"
            finding = {
                "kind": reviewable.BACKEND_EXCEPTION,
                "fingerprint": "0" * 24,
                "summary": exception,
                "steady": None,
                "reviewed": None,
            }
            (evidence / reviewable.FINDINGS_FILE).write_text(json.dumps([finding]))
            path = Path(temp) / "r.json"
            due = date.today() + timedelta(days=30)
            with self.assertRaisesRegex(ValueError, "an exclusion states its owner"):
                record(
                    evidence.parent,
                    reviewable.BACKEND_EXCEPTION,
                    "ComfyUI's own",
                    exception=exception,
                    path=path,
                )
            self.assertFalse(path.exists())
            self.assertEqual(
                record(
                    evidence.parent,
                    reviewable.BACKEND_EXCEPTION,
                    "ComfyUI's own",
                    exception=exception,
                    path=path,
                    owner="SugarCubes compatibility reporter",
                    review_by=due.isoformat(),
                ),
                1,
            )
            self.assertEqual(load_record(path, due), {"0" * 24: "ComfyUI's own"})


if __name__ == "__main__":
    unittest.main()
