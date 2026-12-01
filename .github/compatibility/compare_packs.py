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
"""Compare two installed SugarCubes builds on the same Comfy host and historical suite."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from dataclasses import asdict
from pathlib import Path
from typing import Any

from report import (
    Check,
    InterruptedChecks,
    checks,
    outcome_comparison,
    setup_incomplete,
)


def identity(directory: Path) -> dict[str, str]:
    """Require the recorded installed sources and the exact interpreter package set."""
    versions = json.loads((directory / "versions.json").read_bytes())
    if versions["core_status"] or "frontend_override_index_sha256" in versions:
        raise ValueError(
            f"{directory}: compare clean upstream checkouts and installed frontend packages"
        )
    stamps = json.loads((directory / "pack-source.json").read_bytes())
    packages = (directory / "packages.txt").read_text(encoding="utf-8").splitlines()
    if not packages or not all(stamps.get(key) for key in ("suite", "product")):
        raise ValueError(f"{directory}: missing installed package or source identity")
    return {
        "core": versions["core"],
        "frontend": versions["frontend"],
        "suite": stamps["suite"],
        "product": stamps["product"],
        "packaged_suite": stamps.get("packaged_suite", stamps["suite"]),
        "harness_product": stamps.get("harness_product", stamps["product"]),
        "packages": hashlib.sha256("\n".join(sorted(packages)).encode()).hexdigest(),
        "playwright": json.loads((directory / "checks.json").read_bytes())["config"][
            "version"
        ],
    }


def handler_line_moves(original: Check, candidate: Check) -> dict[str, dict[str, str]]:
    """Identify a source-line-only difference after both runs verified historical handler identities."""
    if (
        original.error
        or candidate.error
        or not original.host_states
        or not candidate.host_states
    ):
        return {}
    old, new = original.host_states[0], candidate.host_states[0]
    if not all(
        isinstance(state, dict)
        and state.get("registrationChanges") == {}
        and state.get("differences") == {}
        and isinstance(state.get("registrations"), dict)
        for state in (old, new)
    ):
        return {}
    before, after = old["registrations"], new["registrations"]
    if before.keys() != after.keys():
        return {}

    # Compare every remaining raw measurement even when the outcome projection agreed.
    def rest(check: Check) -> str:
        first, *others = check.host_states
        return json.dumps(
            [{k: v for k, v in first.items() if k != "registrations"}, *others],
            sort_keys=True,
        )

    if rest(original) != rest(candidate):
        return {}
    moves = {}
    for route, previous in before.items():
        current = after[route]
        if previous == current:
            continue
        if not isinstance(previous, str) or not isinstance(current, str):
            return {}
        pattern = r"([^:]+\.py):[1-9]\d* \(([^()]+)\)"
        left, right = re.fullmatch(pattern, previous), re.fullmatch(pattern, current)
        if not left or not right or left.groups() != right.groups():
            return {}
        moves[route] = {"original": previous, "candidate": current}
    return moves


def captures(directory: Path, check: Check) -> dict[str, str]:
    """Identify each actual screenshot and measured JSON snapshot when a reference differed."""
    result = {}
    for path in check.attachments:
        name = Path(path).name
        if name.endswith(("-actual.png", "-actual.json")):
            if name in result:
                raise ValueError(
                    f"Ambiguous snapshot {name} for {check.browser} {check.name}"
                )
            target = directory / path
            result[name] = hashlib.sha256(target.read_bytes()).hexdigest()
    return result


def compare(original: Path, candidate: Path) -> dict[str, Any]:
    """Pair each browser and scenario, preserving changed evidence on both passes and failures."""
    identities = [identity(directory) for directory in (original, candidate)]
    common = ["core", "frontend", "suite", "packages", "playwright"]
    if any(stamp["product"] != stamp["harness_product"] for stamp in identities):
        common.append("harness_product")
    for key in common:
        if identities[0][key] != identities[1][key]:
            raise ValueError(
                f"Different {key}: {identities[0][key]} vs {identities[1][key]}"
            )
    runs = []
    interruptions = {}
    for label, directory in (("original", original), ("candidate", candidate)):
        try:
            runs.append(checks(directory / "checks.json"))
        except InterruptedChecks as error:
            runs.append(error.outcomes)
            interruptions[label] = {
                "errors": error.messages,
                "unfinished": error.unfinished,
            }
    rows = []
    review = bool(interruptions)
    for key in sorted(runs[0].keys() | runs[1].keys()):
        before, after = (run.get(key) for run in runs)
        if before is None or after is None:
            rows.append(
                {
                    "scenario": key[0],
                    "browser": key[1],
                    "result": "Missing observation",
                    "originalMeasured": before is not None,
                    "candidateMeasured": after is not None,
                }
            )
            review = True
            continue
        classification = outcome_comparison("candidate", after, before)
        moves = handler_line_moves(before, after)
        deltas = {}
        for field, values in (
            ("hostStates", [before.host_states, after.host_states]),
            ("captures", [captures(original, before), captures(candidate, after)]),
            (
                "browserErrors",
                [[asdict(e) for e in c.browser_errors] for c in (before, after)],
            ),
            (
                "browserErrorCapture",
                [before.measured_browser_errors, after.measured_browser_errors],
            ),
        ):
            if field == "hostStates" and moves:
                continue
            # Compare JSON representations so that true and 1 remain distinct.
            if json.dumps(values[0], sort_keys=True) != json.dumps(
                values[1], sort_keys=True
            ):
                deltas[field] = dict(
                    zip(("original", "candidate"), values, strict=True)
                )
        if (
            setup_incomplete(before)
            or setup_incomplete(after)
            or classification
            not in {"Also passed on the control", "Also fails on the control"}
            or deltas
        ):
            review = True
        row: dict[str, Any] = {
            "scenario": key[0],
            "browser": key[1],
            "result": classification,
            "differences": deltas,
        }
        if moves:
            row["handlerSourceLineMoves"] = moves
        if before.error or after.error:
            row["originalAssertions"], row["candidateAssertions"] = (
                before.assertions,
                after.assertions,
            )
            row["originalAttachments"], row["candidateAttachments"] = (
                before.attachments,
                after.attachments,
            )
        rows.append(row)
    return {
        "original": identities[0],
        "candidate": identities[1],
        "requiresReview": review,
        "interrupted": interruptions,
        "checks": rows,
    }


def main() -> int:
    """Write a paired receipt and return a failure status for differences or incomplete observations."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--original", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        receipt = compare(args.original, args.candidate)
    except (OSError, KeyError, ValueError) as error:
        parser.exit(2, f"Cannot compare installed runs: {error}\n")
    args.output.write_text(
        json.dumps(receipt, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(
        f"{len(receipt['checks'])} paired observations. Review required: {receipt['requiresReview']}. {args.output}"
    )
    return int(receipt["requiresReview"])


if __name__ == "__main__":
    raise SystemExit(main())
