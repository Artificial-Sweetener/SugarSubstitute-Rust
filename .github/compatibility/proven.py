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
"""Reuse a host shard's judged evidence while everything it was produced from is unchanged.

A shard job is identified by its inputs: the SugarCubes tree, the qualification tooling, the
workflow, the host's ComfyUI commit and frontend version, the browser and the partition. When a
default-branch run of every contract has reported, it keeps a ledger of the jobs whose steps all
passed and whose host and browser the report left without an unreviewed finding, each with the
run that holds its evidence. A later full run reads the recent ledgers, checks that each evidence
artifact still exists, and schedules only the jobs without one; the report reads the kept
evidence of the others from the runs that produced it and judges all of it again.

A failed job and a job whose evidence raised an unreviewed finding are recorded as unproven, so
they are exercised again. A ledger or an artifact that has expired means the job runs; it never means
the job is taken as passed. Ledgers are read from the default branch of this repository alone.

A flakiness sample repeats one job whose identical inputs already passed. Any difference in its
outcome is nondeterminism, because nothing it depends on changed.

Fetch the evidence of the jobs a run did not repeat, then record what the run proved::

    python proven.py recall --plan '<recall output of releases.py>' --into raw-shards
    python proven.py ledger --proofs '<proofs output>' --plan '<recall output>' \\
        --raw raw-shards --evidence evidence --run 123 --output proven-jobs.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Sugar"))
from tools.compatibility.impact import EVIDENCE_JUDGES  # noqa: E402

LEDGER = "proven-jobs"
# Each ledger carries forward what its run reused, so the newest few hold everything current.
LEDGERS_READ = 8

Reader = Callable[..., str]
Entry = dict[str, str]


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
    tooling = [line for line in listed if line.partition("	")[2] not in EVIDENCE_JUDGES]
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


def split(
    jobs: list[dict[str, Any]],
    held: dict[str, Entry],
    kept: Callable[[str], set[str]],
    sample: int | None = None,
    superset: dict[str, str] | None = None,
) -> tuple[list[dict[str, Any]], list[Entry], str | None]:
    """Separate the jobs that must run from those whose kept evidence a run still holds.

    ``superset`` names, for a job's identity, the identity of the same job doing more; evidence
    of the larger job stands in for the smaller one.

    ``sample`` picks one job with kept evidence to run again as the flakiness sample; successive
    numbers walk through every job. The third value names the sampled job, if any.
    """
    scheduled, proven = [], []
    for job in jobs:
        name = artifact(job)
        entry = held.get(job["proof"]) or held.get(
            (superset or {}).get(job["proof"], "")
        )
        if entry and entry["name"] == name and name in kept(entry["run"]):
            proven.append((job, entry))
        else:
            scheduled.append(job)
    sampled = None
    if sample is not None and proven:
        job, entry = proven.pop(sample % len(proven))
        scheduled.append(job)
        sampled = entry["name"]
    return scheduled, [entry for _, entry in proven], sampled


def read_ledgers(repo: str, branch: str, read: Reader = gh) -> dict[str, Entry]:
    """Read what recent default-branch runs proved, the newest run deciding each identity."""
    listed = json.loads(
        read(
            "api",
            f"repos/{repo}/actions/artifacts?name={LEDGER}&per_page=100",
            "--jq",
            "[.artifacts[] | select(.expired == false) | select(.workflow_run.head_branch"
            f' == "{branch}" and .workflow_run.head_repository_id =='
            " .workflow_run.repository_id) | .workflow_run.id]",
        )
        or "[]"
    )
    held: dict[str, Entry] = {}
    for run in sorted({int(run) for run in listed})[-LEDGERS_READ:]:
        with tempfile.TemporaryDirectory() as temp:
            try:
                read(
                    "run",
                    "download",
                    str(run),
                    "--repo",
                    repo,
                    "--name",
                    LEDGER,
                    "--dir",
                    temp,
                )
                ledger = json.loads((Path(temp) / f"{LEDGER}.json").read_bytes())
            except (subprocess.SubprocessError, OSError, ValueError) as error:
                print(f"Ledger of run {run} is unavailable: {error}")
                continue
        for proof, entry in ledger.items():
            if entry is None:
                held.pop(proof, None)
            elif (
                re.fullmatch("[0-9a-f]{64}", proof)
                and isinstance(entry, dict)
                and re.fullmatch(r"[A-Za-z0-9_.-]+", str(entry.get("name")))
                and str(entry.get("run")).isdigit()
            ):
                held[proof] = {"name": entry["name"], "run": str(entry["run"])}
    return held


def reuse(
    jobs: list[dict[str, Any]],
    repo: str,
    branch: str,
    sample: int | None = None,
    superset: dict[str, str] | None = None,
    read: Reader = gh,
) -> tuple[list[dict[str, Any]], list[Entry], str | None]:
    """Ask GitHub which of these jobs a run on ``branch`` already proved with identical inputs."""
    artifacts: dict[str, set[str]] = {}

    def kept(run: str) -> set[str]:
        if run not in artifacts:
            artifacts[run] = set(
                read(
                    "api",
                    "--paginate",
                    f"repos/{repo}/actions/runs/{run}/artifacts?per_page=100",
                    "--jq",
                    ".artifacts[] | select(.expired == false) | .name",
                ).splitlines()
            )
        return artifacts[run]

    return split(jobs, read_ledgers(repo, branch, read), kept, sample, superset)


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


def judged_clean(name: str, raw: Path, evidence: Path) -> bool:
    """Tell whether a shard job passed every stage and its host raised nothing unreviewed."""
    pair = name.rsplit("-shard-", 1)[0]
    try:
        stages = json.loads((raw / name / "stages.json").read_bytes())
        if not (evidence / pair).is_dir():
            return False
        findings = evidence / pair / "review-findings.json"
        rows = json.loads(findings.read_bytes()) if findings.is_file() else []
    except (OSError, ValueError):
        return False
    return (
        stages.get("install") == "success"
        and stages.get("runtime") == "success"
        and "failure" not in (stages.get("drill"), stages.get("inventory"))
        and all(row.get("reviewed") for row in rows)
    )


def ledger(
    proofs: dict[str, str],
    plan: list[Entry],
    raw: Path,
    evidence: Path,
    run: str,
) -> dict[str, Entry | None]:
    """Record each job this run proved, with the run that holds its evidence.

    A job this run judged and did not prove is recorded as unproven, which withdraws what an
    earlier run recorded for the same inputs.
    """
    holders = {entry["name"]: entry["run"] for entry in plan}
    return {
        proof: (
            {"name": name, "run": holders.get(name, run)}
            if judged_clean(name, raw, evidence)
            else None
        )
        for name, proof in proofs.items()
    }


def main() -> None:
    """Fetch the evidence this run reuses, or record what the run proved."""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fetch = commands.add_parser("recall")
    fetch.add_argument("--plan", required=True)
    fetch.add_argument("--into", required=True, type=Path)
    keep = commands.add_parser("ledger")
    keep.add_argument("--proofs", required=True)
    keep.add_argument("--plan", required=True)
    keep.add_argument("--raw", required=True, type=Path)
    keep.add_argument("--evidence", required=True, type=Path)
    keep.add_argument("--run", required=True)
    keep.add_argument("--output", required=True, type=Path)
    options = parser.parse_args()
    plan = json.loads(options.plan or "[]")
    if options.command == "recall":
        missing = recall(plan, options.into, os.environ["GITHUB_REPOSITORY"])
        print(
            f"Reused the kept evidence of {len(plan) - len(missing)} of {len(plan)} shard job(s)."
        )
        return
    proofs = json.loads(options.proofs)
    proven = ledger(proofs, plan, options.raw, options.evidence, options.run)
    options.output.write_text(json.dumps(proven, indent=2), encoding="utf-8")
    print(
        f"{sum(1 for entry in proven.values() if entry)} of {len(proofs)} shard job(s)"
        " are proven for their inputs."
    )


if __name__ == "__main__":
    main()
