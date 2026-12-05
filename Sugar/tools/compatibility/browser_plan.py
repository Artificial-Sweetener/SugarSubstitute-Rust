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
from pathlib import Path
from collections.abc import Iterator, Sequence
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
    sugar: Path, output: Path, browser: str, partition: Sequence[str]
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


def record(output: Path, shard_count: int, browsers: Sequence[str] = BROWSERS) -> None:
    """Prove every scheduled case belongs to exactly one declared partition per browser."""
    if shard_count < 1:
        raise ValueError("At least one browser shard is required")
    sugar = Path(__file__).resolve().parents[2]
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    for browser in browsers:
        full = collect(sugar, output, browser, [])
        seen: dict[str, CaseSource] = {}
        for number in range(1, shard_count + 1):
            cases = collect(
                sugar, output, browser, ["--shard", f"{number}/{shard_count}"]
            )
            if seen.keys() & cases.keys():
                raise ValueError(f"Scenario assigned to two {browser} shards")
            seen.update(cases)
            (output / f"{browser}-{number}.json").write_text(
                json.dumps(cases, indent=2), encoding="utf-8"
            )
        if seen != full:
            raise ValueError(f"{browser} partition plan differs from full collection")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--shards", required=True, type=int)
    parser.add_argument(
        "--browsers", nargs="+", choices=BROWSERS, default=list(BROWSERS)
    )
    args = parser.parse_args()
    record(args.output, args.shards, args.browsers)
