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
"""Compare the exact SugarCubes calls and lines exercised by the same browser scenario on two hosts."""

from __future__ import annotations

import json
from pathlib import Path
from typing import TypedDict


class SourceDelta(TypedDict):
    """Preserve the source and the exact named JS calls or Python lines unique to each replay."""

    source: str
    control_only: list[str | int]
    candidate_only: list[str | int]


class ScenarioDelta(TypedDict):
    """Keep each measurement tied to the scenario, browser and measurement technology."""

    scenario: str
    browser: str
    runtime: str
    sources: list[SourceDelta]


Samples = dict[tuple[str, str, str], dict[str, set[str | int]]]


def execution_samples(directory: Path, indexed: set[str]) -> Samples:
    """Read raw browser and server evidence, preserving empty captures and combining repeated observations."""
    samples: Samples = {}
    for path in sorted((directory / "source-coverage").glob("*.json")):
        sample = json.loads(path.read_bytes())
        if not isinstance(sample, dict):
            raise ValueError(f"Invalid source measurement in {path.name}")
        scenario, browser, runtime = (
            sample.get(key) for key in ("scenario", "browser", "runtime")
        )
        # Function ranges per module feed change selection, which reads them on its own.
        if runtime == "javascript-paths":
            continue
        observed = sample.get("observed")
        if (
            not all(isinstance(key, str) and key for key in (scenario, browser))
            or runtime not in ("javascript", "python")
            or not isinstance(observed, dict)
        ):
            raise ValueError(f"Invalid source measurement in {path.name}")
        sources = samples.setdefault((scenario, browser, runtime), {})
        for source, values in observed.items():
            if not isinstance(values, list) or not all(
                (
                    (isinstance(value, str) and bool(value))
                    if runtime == "javascript"
                    else (type(value) is int and value > 0)
                )
                for value in values
            ):
                raise ValueError(
                    f"Invalid {runtime} source measurement in {path.name}: {source}"
                )
            if source in indexed and values:
                sources.setdefault(source, set()).update(values)
    return samples


def execution_deltas(
    control: Samples, candidate: Samples, cases: set[tuple[str, str]]
) -> list[ScenarioDelta]:
    """Compare only paired captures for the same check. Missing telemetry cannot establish a missing call."""
    changes: list[ScenarioDelta] = []
    for key in sorted(control.keys() & candidate.keys()):
        scenario, browser, runtime = key
        if (scenario, browser) not in cases:
            continue
        before, after = control[key], candidate[key]
        changed: list[SourceDelta] = []
        for path in sorted(before.keys() | after.keys()):
            left, right = before.get(path, set()), after.get(path, set())
            if left != right:
                changed.append(
                    {
                        "source": path,
                        "control_only": sorted(left - right),
                        "candidate_only": sorted(right - left),
                    }
                )
        if changed:
            changes.append(
                {
                    "scenario": scenario,
                    "browser": browser,
                    "runtime": runtime,
                    "sources": changed,
                }
            )
    return changes


def describe(values: list[str | int]) -> str:
    """Bound the issue excerpt while preserving every value in the machine-readable evidence."""
    if not values:
        return "none"
    first = ", ".join(map(str, values[:6]))
    return f"{first} (+{len(values) - 6})" if len(values) > 6 else first


def repair_execution_excerpt(
    changes: list[ScenarioDelta], scenario: str, browser: str, owners: list[str]
) -> list[str]:
    """Show a failing feature's declared owners with observed execution differences in that specific browser."""
    examples: list[str] = []
    for capture in changes:
        if (capture["scenario"], capture["browser"]) != (scenario, browser):
            continue
        for change in capture["sources"]:
            if change["source"] not in owners:
                continue
            label = (
                "Python lines"
                if capture["runtime"] == "python"
                else "JavaScript functions"
            )

            examples.append(
                f"- `{change['source']}` · {label} · control only: {describe(change['control_only'])} · candidate only: {describe(change['candidate_only'])}"
            )
    return examples[:4]
