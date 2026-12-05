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
"""Collect the exact Playwright cases expected on each isolated real-host runner."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path
from collections.abc import Iterable, Iterator, Mapping, Sequence
from typing import Any, TypedDict

BROWSERS = ("chromium", "firefox")


class CaseSource(TypedDict):
    """Keep the declaration that Playwright associated with a concrete scenario."""

    file: str
    line: int
    tags: list[str]


def suite_specs(suites: list[dict[str, Any]]) -> Iterator[dict[str, Any]]:
    """Enumerate test declarations nested in Playwright’s listing."""
    for suite in suites:
        yield from suite.get("specs", [])
        yield from suite_specs(suite.get("suites", []))


def collect(
    sugar: Path,
    output: Path,
    browser: str,
    partition: Sequence[str],
    selection_file: Path | None = None,
) -> dict[str, CaseSource]:
    """List scenarios using the installed runner and the same partitioning as qualification."""
    run = subprocess.run(
        [
            "node",
            "node_modules/@playwright/test/cli.js",
            "test",
            "--config",
            "scripts/compatibility/playwright.config.ts",
            "--fully-parallel",
            "--project",
            browser,
            *partition,
            "--list",
            "--reporter",
            "json",
        ],
        cwd=sugar,
        capture_output=True,
        text=True,
        encoding="utf-8",
        env={
            **os.environ,
            "SUGAR_COMPAT_OUTPUT": str(output),
            "SUGAR_COMFY_URL": "http://127.0.0.1",
            **(
                {"SUGAR_COMPAT_SELECTION_FILE": str(selection_file)}
                if selection_file
                else {}
            ),
        },
    )
    if run.returncode:
        raise ValueError(f"Playwright collection failed: {run.stderr or run.stdout}")
    report = json.loads(run.stdout)
    cases: dict[str, CaseSource] = {}
    for spec in suite_specs(report["suites"]):
        if spec["title"] in cases or [
            test["projectName"] for test in spec["tests"]
        ] != [browser]:
            raise ValueError(f"Ambiguous planned scenario: {spec['title']}")
        cases[spec["title"]] = {
            "file": spec["file"],
            "line": spec["line"],
            "tags": spec["tags"],
        }
    if not cases or report["errors"]:
        raise ValueError(f"Incomplete Playwright collection: {report['errors']}")
    return cases


def encode_share(selected: Iterable[str], share: Iterable[str]) -> str:
    """Store a host's share as a hexadecimal bit set over the sorted selected contract IDs."""
    chosen = set(share)
    return format(
        sum(
            1 << i for i, contract in enumerate(sorted(selected)) if contract in chosen
        ),
        "x",
    )


def decode_share(selected: Iterable[str], share: str) -> set[str]:
    """Read the contract IDs a stored share holds."""
    bits = int(share, 16)
    return {contract for i, contract in enumerate(sorted(selected)) if bits >> i & 1}


def partition(
    sugar: Path,
    output: Path,
    browser: str,
    count: int,
    selection_file: Path | None,
) -> dict[int, dict[str, CaseSource]]:
    """Prove every case of one host's run belongs to exactly one of its partitions."""
    full = collect(sugar, output, browser, [], selection_file)
    shards: dict[int, dict[str, CaseSource]] = {}
    seen: dict[str, CaseSource] = {}
    for number in range(1, count + 1):
        cases = collect(
            sugar, output, browser, ["--shard", f"{number}/{count}"], selection_file
        )
        if seen.keys() & cases.keys():
            raise ValueError(f"Scenario assigned to two {browser} shards")
        seen.update(cases)
        shards[number] = cases
    if seen != full:
        raise ValueError(f"{browser} partition plan differs from full collection")
    return shards


def record(output: Path, matrix: Mapping[str, Any]) -> None:
    """Write the cases each host runs in each of its partitions, per browser.

    A host of a traced selection runs only its share, so hosts with the same share and shard
    count share one listing.
    """
    sugar = Path(__file__).resolve().parents[2]
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    selected: dict[str, str] | None = matrix.get("selected_contracts")
    plans: dict[str, dict[int, dict[str, CaseSource]]] = {}
    with tempfile.TemporaryDirectory() as scratch:
        for lane in matrix["include"]:
            for browser, count in matrix["partitions"][lane["name"]].items():
                share = (
                    None
                    if selected is None
                    else {
                        contract: selected[contract]
                        for contract in sorted(
                            decode_share(
                                selected, matrix["shares"][lane["name"]][browser]
                            )
                        )
                    }
                )
                key = json.dumps([browser, count, share])
                if key not in plans:
                    selection_file = None
                    if share is not None:
                        selection_file = Path(scratch) / f"selection-{len(plans)}.json"
                        selection_file.write_text(json.dumps(share), encoding="utf-8")
                    plans[key] = partition(
                        sugar, output, browser, count, selection_file
                    )
                for number, cases in plans[key].items():
                    (output / f"{browser}-{lane['name']}-{number}.json").write_text(
                        json.dumps(cases, indent=2), encoding="utf-8"
                    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument(
        "--matrix",
        required=True,
        type=Path,
        help="The matrix the discover job published",
    )
    args = parser.parse_args()
    record(args.output, json.loads(args.matrix.read_text(encoding="utf-8")))
