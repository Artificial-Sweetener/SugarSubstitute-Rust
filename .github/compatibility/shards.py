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
"""Assemble the evidence from independently installed Playwright shards for one browser and host."""

from __future__ import annotations

import json
from math import ceil
import os
import re
import shutil
from pathlib import Path
from collections.abc import Iterator
from typing import Any

from contract_cases import (
    case_prefixes,
    load_contracts,
    firefox_cases,
    required_contracts,
    scheduled_browsers,
)
from tools.compatibility.browser_plan import decode_share

SHARD_COUNT = 3


def partition_count(contracts: list[dict[str, Any]], browser: str) -> int:
    """Partition a host's cases at the same average runner load as full qualification.

    Firefox runs only browser-dependent cases, so it never gets more shards than it has cases.
    """
    counts = {rule["id"]: len(case_prefixes(rule)) for rule in load_contracts()}
    per_shard = ceil(sum(counts.values()) / SHARD_COUNT)
    partitions = max(1, ceil(sum(counts[rule["id"]] for rule in contracts) / per_shard))
    if browser == "firefox":
        partitions = max(1, min(partitions, len(firefox_cases(contracts))))
    return partitions


def lane_contracts(
    matrix: dict[str, Any], lane: str, browser: str
) -> list[dict[str, Any]] | None:
    """The contracts one host runs in one browser, or None when that pair is not scheduled."""
    if browser not in scheduled_browsers(matrix) or browser not in matrix[
        "partitions"
    ].get(lane, {}):
        return None
    selected = required_contracts(matrix, load_contracts())
    if "selected_contracts" not in matrix:
        return selected
    chosen = decode_share(matrix["selected_contracts"], matrix["shares"][lane][browser])
    return [rule for rule in selected if rule["id"] in chosen]


def partitions(matrix: dict[str, Any], lane: str, browser: str) -> int:
    """The shards one host runs in one browser."""
    count = matrix["partitions"][lane][browser]
    if type(count) is not int or count < 1:
        raise ValueError(f"Invalid partition count for {browser} on {lane}")
    return count


def specs(suites: list[dict[str, Any]]) -> Iterator[dict[str, Any]]:
    """Include nested renderer, feature and state groups from Playwright."""
    for suite in suites:
        yield from suite.get("specs", [])
        yield from specs(suite.get("suites", []))


def read(directory: Path, name: str) -> dict[str, Any]:
    """Read an object receipt, naming the missing or malformed source in diagnostics."""
    data = json.loads((directory / name).read_bytes())
    if not isinstance(data, dict):
        raise ValueError(f"{name} must contain an object")
    return data


def host_versions(
    directory: Path, lane: dict[str, str], *, shard: bool = False
) -> dict[str, Any]:
    """Check both discovery and what Comfy actually served after Manager startup."""
    actual = read(directory, "versions.json")
    if any(actual[key] != lane[key] for key in ("core", "frontend")):
        raise ValueError(
            "Installed core or frontend version differs from the scheduled host"
        )
    log = directory / "comfy.log"
    confirmed = False
    if log.is_file() and not actual.get("frontend_override_index_sha256"):
        # Historical hosts need not log a version. A conflicting version invalidates the run.
        with log.open(encoding="utf-8", errors="replace") as stream:
            for line in stream:
                match = re.search(r"\bcomfyui-frontend-package version:\s*(\S+)", line)
                if match:
                    confirmed = True
                if match and match[1] != actual["frontend"]:
                    raise ValueError(
                        f"Expected frontend {actual['frontend']}, Comfy started with {match[1]}. "
                        "Check Manager dependency repair in comfy.log and replay in an isolated environment."
                    )
    if shard and not confirmed:
        raise ValueError("Missing startup frontend identity in comfy.log")
    return actual


def write(directory: Path, name: str, data: object) -> None:
    """Record combined evidence under the same paths consumed by the incident reporter."""
    (directory / name).write_text(json.dumps(data, indent=2), encoding="utf-8")


def retain(source: Path, target: Path) -> None:
    """Expose raw attachments without duplicating large traces on the reporting runner."""
    if source.is_symlink():
        raise ValueError(f"Unexpected symbolic link in evidence: {source.name}")
    if target.exists():
        raise ValueError(f"Evidence path occurs in multiple shards: {target.name}")
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(source, target)
    except OSError:
        shutil.copyfile(source, target)


def merge_coverage(merged: dict[str, Any], incoming: dict[str, Any]) -> None:
    """Union real execution by scenario while requiring identical ownership and assertions."""
    if not incoming or (merged and incoming.keys() != merged.keys()):
        raise ValueError("Source coverage inventory differs between shards")
    for path, row in incoming.items():
        if not isinstance(row, dict) or not isinstance(row.get("reached"), list):
            raise ValueError(f"Invalid coverage for {path}")
        if path not in merged:
            merged[path] = row
        else:
            previous = merged[path]
            if {**previous, "reached": []} != {**row, "reached": []}:
                raise ValueError(f"Source coverage ownership differs for {path}")
            previous["reached"] = sorted(set(previous["reached"]) | set(row["reached"]))


def valid_sources(stamp: object) -> bool:
    """Require content digests for both the installed product and the assertions."""
    return isinstance(stamp, dict) and all(
        isinstance(stamp.get(key), str) and re.fullmatch("[0-9a-f]{64}", stamp[key])
        for key in ("product", "suite")
    )


def restrict_proofs(
    location: Path,
    scenarios: set[str] | None = None,
    *,
    inventory: bool = False,
    log_lines: list[int] | None = None,
) -> None:
    """Withdraw only the partitions responsible for invalid or missing evidence."""
    if not (location / "shard-index.json").is_file() or scenarios == set():
        return
    index = read(location, "shard-index.json")
    remaining = []
    if inventory:
        remaining = [
            name for name in index["accepted"] if not name.endswith("-shard-1")
        ]
    elif log_lines:
        starts = sorted(
            (line, name) for name, line in index.get("logStarts", {}).items()
        )
        if starts and min(log_lines) >= starts[0][0]:
            affected = {
                next(name for start, name in reversed(starts) if start <= line)
                for line in log_lines
            }
            remaining = [name for name in index["accepted"] if name not in affected]
    elif scenarios is not None:
        rejected = {index["scenarios"].get(title) for title in scenarios}
        remaining = [name for name in index["accepted"] if name not in rejected]
    if index["accepted"] != remaining:
        index["accepted"] = remaining
        write(location, "shard-index.json", index)


def comparable_versions(
    versions: dict[str, Any], stamp: dict[str, Any]
) -> dict[str, Any]:
    """Use content identity for clean checkouts, retaining all host and override fields."""
    if versions.get("sugar_status") or not valid_sources(stamp):
        return versions
    return {
        key: value
        for key, value in versions.items()
        if key not in ("sugar", "suite_commit")
    }


def assemble(
    raw: Path, evidence: Path, browser: str, lane: dict[str, str], count: int
) -> list[str]:
    """Retain completed observations and report acquisition errors for each exact partition."""
    name = f"{browser}-{lane['name']}"
    if Path(name).name != name or "/" in name or "\\" in name:
        raise ValueError("Invalid host artifact name")
    target = evidence / name
    target.mkdir(parents=True, exist_ok=False)
    expected: dict[str, dict[str, Any]] = {}
    errors: list[str] = []
    suites: list[dict[str, Any]] = []
    runner_errors: list[dict[str, Any]] = []
    scenarios: dict[str, str] = {}
    identity: dict[str, Any] = {}
    accepted: list[str] = []
    revisions: dict[str, dict[str, str]] = {}
    log_starts: dict[str, int] = {}
    next_line = 1
    coverage: dict[str, Any] = {}
    renderers: dict[str, Any] = {}
    stages: dict[str, str] = {"drill": "skipped", "inventory": "skipped"}
    installs: list[str] = []
    runtimes: list[str] = []
    with (target / "comfy.log").open("w", encoding="utf-8") as combined:
        for number in range(1, count + 1):
            shard = raw / f"{name}-shard-{number}"
            earlier_errors = len(errors)
            try:
                planned = read(
                    raw / "browser-plan", f"{browser}-{lane['name']}-{number}.json"
                )
                if not planned or expected.keys() & planned.keys():
                    raise ValueError("Empty or overlapping browser plan")
                if any(
                    not isinstance(row, dict)
                    or not isinstance(row.get("file"), str)
                    or type(row.get("line")) is not int
                    for row in planned.values()
                ):
                    raise ValueError("Invalid planned scenario source")
                expected.update(planned)
            except (OSError, ValueError) as error:
                errors.append(f"{shard.name}: planned scenarios unavailable: {error}")
                planned = {}
            try:
                stage = read(shard, "stages.json")
                installs.append(stage["install"])
                runtimes.append(stage["runtime"])
                if number == 1:
                    stages.update({key: stage[key] for key in ("drill", "inventory")})
                    for file in (
                        "touch-points.json",
                        "host-interfaces.json",
                        "ownership-review.json",
                        "local-characterizations.json",
                    ):
                        if (shard / file).is_file():
                            retain(shard / file, target / file)
                actual = host_versions(shard, lane, shard=True)
                stamp = read(shard, "pack-source.json")
                revisions[shard.name] = {
                    key: actual[key]
                    for key in ("sugar", "suite_commit")
                    if key in actual
                }
                receipts = {
                    "versions.json": comparable_versions(actual, stamp),
                    "pack-source.json": stamp,
                }
                if identity and identity != receipts:
                    raise ValueError(
                        "Installed host, product or suite differs between shards"
                    )
                if not identity:
                    identity = receipts
                    write(target, "versions.json", actual)
                    write(target, "pack-source.json", stamp)
                report = read(shard, "checks.json")
                if report["config"]["shard"] != {"current": number, "total": count}:
                    raise ValueError(
                        "Playwright executed a different shard than scheduled"
                    )
                here = []
                for spec in specs(report["suites"]):
                    assigned = planned.get(spec["title"])
                    if assigned and (
                        spec["file"].replace("\\", "/")
                        != assigned["file"].replace("\\", "/")
                        or spec["line"] != assigned["line"]
                    ):
                        raise ValueError(
                            f"Assertion source differs from the plan for {spec['title']}"
                        )
                    for test in spec["tests"]:
                        if test["projectName"] != browser:
                            raise ValueError(f"Unexpected browser for {spec['title']}")
                        here.append(spec["title"])
                if (
                    not here
                    or len(set(here)) != len(here)
                    or scenarios.keys() & set(here)
                ):
                    raise ValueError("Empty shard or duplicate scenario identity")
                if planned and set(here) != planned.keys():
                    raise ValueError(
                        "Executed collection differs from the assigned case list"
                    )
                scenarios.update(dict.fromkeys(here, shard.name))
                suites.extend(report["suites"])
                runner_errors.extend(report.get("errors", []))
                if stage["runtime"] != "success" and not any(
                    result.get("status") in {"failed", "timedOut"}
                    for spec in specs(report["suites"])
                    for test in spec["tests"]
                    for result in test["results"]
                ):
                    errors.append(
                        f"{shard.name}: runner ended {stage['runtime']} without a terminal assertion failure"
                    )
                for group in (
                    "artifacts",
                    "appearance",
                    "presentation",
                    "source-coverage",
                ):
                    for path in (shard / group).rglob("*"):
                        if path.is_file() and path.name != ".last-run.json":
                            retain(path, target / path.relative_to(shard))
                combined.write(f"\n--- {shard.name} ---\n")
                next_line += 2
                log_starts[shard.name] = next_line
                with (shard / "comfy.log").open(
                    encoding="utf-8-sig", errors="replace"
                ) as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), ""):
                        combined.write(chunk)
                        next_line += chunk.count("\n")
                upstream = read(shard, "upstream.json")
                if (target / "upstream.json").exists():
                    if upstream != read(target, "upstream.json"):
                        raise ValueError(
                            "Upstream source inventory differs between shards"
                        )
                else:
                    write(target, "upstream.json", upstream)
                merge_coverage(coverage, read(shard, "coverage-index.json"))
                if (shard / "renderer-module-review.json").is_file():
                    review = read(shard, "renderer-module-review.json")
                    if review.keys() & renderers.keys():
                        raise ValueError("Duplicate renderer discovery capture")
                    renderers.update(review)
                if (
                    len(errors) == earlier_errors
                    and not upstream.get("error")
                    and not report.get("errors")
                    and all(
                        test["results"] and test["results"][-1]["status"] == "passed"
                        for spec in specs(report["suites"])
                        for test in spec["tests"]
                    )
                ):
                    accepted.append(shard.name)
            except (
                OSError,
                ValueError,
                KeyError,
                TypeError,
                AttributeError,
                IndexError,
            ) as error:
                errors.append(f"{shard.name}: {error}")
    stages["install"] = "success" if installs == ["success"] * count else "failure"
    stages["runtime"] = "success" if runtimes == ["success"] * count else "failure"
    missing = sorted(expected.keys() - scenarios.keys())
    if missing:
        suites.append(
            {
                "specs": [
                    {
                        "title": title,
                        **expected[title],
                        "tests": [{"projectName": browser, "results": []}],
                    }
                    for title in missing
                ]
            }
        )
    write(target, "stages.json", stages)
    write(
        target,
        "checks.json",
        {
            "suites": suites,
            "errors": runner_errors + [{"message": error} for error in errors],
        },
    )
    write(
        target,
        "shard-index.json",
        {
            "scenarios": scenarios,
            "unobserved": missing,
            "errors": errors,
            "accepted": accepted,
            "revisions": revisions,
            "logStarts": log_starts,
        },
    )
    if coverage:
        write(target, "coverage-index.json", coverage)
    if renderers:
        write(target, "renderer-module-review.json", renderers)
    return errors
