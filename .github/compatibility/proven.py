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
"""Reuse a host shard's passing evidence while everything it was produced from is unchanged.

A shard job is identified by its inputs: the SugarCubes tree, the qualification tooling, the
workflow, the host's ComfyUI commit and frontend version, the browser and the partition. A job
whose scenarios all passed leaves a marker named after that identity and the run that holds its
evidence. A later full run asks which identities are marked, checks that the evidence artifact
still exists, and schedules only the jobs without one; the report reads the kept evidence of the
others from the runs that produced it.

Only a passing shard is ever marked, so a failure is always exercised again. A marker or an
artifact that has expired means the job runs; it never means the job is taken as passed. Markers
are read from the default branch alone, which only its own runs can write.

A flakiness sample repeats one job whose identical inputs already passed. Any difference in its
outcome is nondeterminism, because nothing it depends on changed.

Fetch the evidence of the jobs a run did not repeat::

    python proven.py recall --plan '<recall output of releases.py>' --into raw-shards
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

MARKER = "sugar-proven-v1-"
# The reviewed record only changes how a report judges evidence, never the evidence itself.
REPORT_ONLY = ("reviewed-findings.json",)

Reader = Callable[..., str]


def gh(*arguments: str) -> str:
    """Read from GitHub with the workflow's own token."""
    return subprocess.check_output(["gh", *arguments], text=True)


def evidence_sources(root: Path) -> bytes:
    """Name every committed input of a shard's evidence that is not the host itself."""
    listed = subprocess.check_output(
        ["git", "ls-tree", "-r", "HEAD", "--", ".github/compatibility"],
        cwd=root,
        text=True,
    ).splitlines()
    tooling = [
        line
        for line in listed
        if not line.endswith(tuple("/" + n for n in REPORT_ONLY))
    ]
    trees = subprocess.check_output(
        [
            "git",
            "rev-parse",
            "HEAD:Sugar",
            "HEAD:.github/workflows/sugar-upstream-compatibility.yml",
        ],
        cwd=root,
        text=True,
    )
    return (trees + "\n".join(tooling)).encode()


def drills(job: dict[str, Any]) -> bool:
    """Tell whether this is the job that also proves the control alerts outside the timer."""
    return (
        job["host"]["name"] == "control"
        and job["browser"] == "chromium"
        and job["shard"]["current"] == 1
    )


def identity(sources: bytes, job: dict[str, Any], drilled: bool) -> str:
    """Fingerprint one shard job by everything its evidence depends on.

    ``drilled`` says the run exercises the control alerts, which the timer leaves out; evidence
    without them never stands in for a job that owes them.
    """
    host, shard = job["host"], job["shard"]
    described = json.dumps(
        [
            host["name"],
            host["core"],
            host["frontend"],
            job["browser"],
            shard["current"],
            shard["total"],
            drilled and drills(job),
        ],
        separators=(",", ":"),
    )
    return hashlib.sha256(sources + described.encode()).hexdigest()


def artifact(job: dict[str, Any]) -> str:
    """Name the evidence artifact a shard job uploads."""
    return f"{job['browser']}-{job['host']['name']}-shard-{job['shard']['current']}"


def marker(proof: str, run: str) -> str:
    """Name the marker a passing shard leaves for its identity and its run."""
    return f"{MARKER}{proof}-run-{run}"


def marked_runs(keys: Iterable[str]) -> dict[str, list[str]]:
    """Read the runs holding evidence for each identity, newest run first."""
    runs: dict[str, list[str]] = {}
    for key in keys:
        match = re.fullmatch(re.escape(MARKER) + r"([0-9a-f]{64})-run-(\d+)", key)
        if match:
            runs.setdefault(match[1], []).append(match[2])
    for held in runs.values():
        held.sort(key=int, reverse=True)
    return runs


def split(
    jobs: list[dict[str, Any]],
    runs: dict[str, list[str]],
    kept: Callable[[str], set[str]],
    sample: int | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, str]], str | None]:
    """Separate the jobs that must run from those whose kept evidence a run still holds.

    ``sample`` picks one job with kept evidence to run again as the flakiness sample; successive
    numbers walk through every job. The third value names the sampled job, if any.
    """
    scheduled, recalled, proven = [], [], []
    for job in jobs:
        name = artifact(job)
        holder = next(
            (run for run in runs.get(job["proof"], []) if name in kept(run)), None
        )
        if holder is None:
            scheduled.append(job)
        else:
            proven.append((job, {"name": name, "run": holder}))
    sampled = None
    if sample is not None and proven:
        job, entry = proven.pop(sample % len(proven))
        scheduled.append(job)
        sampled = entry["name"]
    recalled = [entry for _, entry in proven]
    return scheduled, recalled, sampled


def reuse(
    jobs: list[dict[str, Any]],
    repo: str,
    branch: str,
    sample: int | None = None,
    read: Reader = gh,
) -> tuple[list[dict[str, Any]], list[dict[str, str]], str | None]:
    """Ask GitHub which of these jobs already passed with identical inputs on ``branch``."""
    keys = read(
        "api",
        "--paginate",
        f"repos/{repo}/actions/caches?per_page=100&key={MARKER}&ref=refs/heads/{branch}",
        "--jq",
        ".actions_caches[].key",
    ).splitlines()
    held: dict[str, set[str]] = {}

    def kept(run: str) -> set[str]:
        if run not in held:
            held[run] = set(
                read(
                    "api",
                    "--paginate",
                    f"repos/{repo}/actions/runs/{run}/artifacts?per_page=100",
                    "--jq",
                    ".artifacts[] | select(.expired == false) | .name",
                ).splitlines()
            )
        return held[run]

    return split(jobs, marked_runs(keys), kept, sample)


def recall(
    plan: list[dict[str, str]], into: Path, repo: str, read: Reader = gh
) -> list[str]:
    """Place each kept evidence artifact where a job of this run would have uploaded it.

    Evidence that can no longer be fetched is named and left absent, which the report states as
    an incomplete shard; the job runs again once its artifact has expired.
    """
    missing = []
    for entry in plan:
        name, run = entry["name"], entry["run"]
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", name) or not run.isdigit():
            raise ValueError("Unexpected recalled evidence")
        try:
            read(
                "run",
                "download",
                run,
                "--repo",
                repo,
                "--name",
                name,
                "--dir",
                str(into / name),
            )
        except (subprocess.SubprocessError, OSError) as error:
            print(f"Kept evidence {name} of run {run} is unavailable: {error}")
            missing.append(name)
    return missing


def main() -> None:
    """Fetch the evidence this run reuses."""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fetch = commands.add_parser("recall")
    fetch.add_argument("--plan", required=True)
    fetch.add_argument("--into", required=True, type=Path)
    options = parser.parse_args()
    plan = json.loads(options.plan or "[]")
    missing = recall(plan, options.into, os.environ["GITHUB_REPOSITORY"])
    print(
        f"Reused the kept evidence of {len(plan) - len(missing)} of {len(plan)} shard job(s)."
    )


if __name__ == "__main__":
    main()
