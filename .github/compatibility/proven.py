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
passed and whose results the report admitted for their assigned scenarios, each with the
run that holds its evidence. A later full run reads the recent ledgers, checks that each evidence
artifact still exists, and schedules only the jobs without one; the report reads the kept
evidence of the others from the runs that produced it and judges all of it again.

A failed or rejected job is exercised again. A missing artifact also causes a retry.
Ledgers are read from the default branch of this repository alone.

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

from witness import EVIDENCE_SCHEMA

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Sugar"))
from tools.compatibility.impact import EVIDENCE_JUDGES  # noqa: E402

LEDGER = "proven-jobs"
# Each ledger carries forward what its run reused, so the newest few hold everything current.
LEDGERS_READ = 8

# A job whose evidence failed review runs once more, then its evidence is kept and judged again
# without the job running: the same inputs fail the same way until one of them changes.
REFUSALS_HELD = 2

Reader = Callable[..., str]
Entry = dict[str, Any]


def gh(*arguments: str) -> str:
    """Read from GitHub with the workflow's own token."""
    return subprocess.check_output(["gh", *arguments], text=True)


def evidence_sources(root: Path, *, with_drills: bool = False) -> bytes:
    """Name every committed input of a shard's evidence that is not the host itself."""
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
    # The installed host runs entirely out of Sugar. Only the failure drills import the reporter.
    if not with_drills:
        return trees.encode()
    listed = subprocess.check_output(
        ["git", "ls-tree", "-r", "HEAD", "--", ".github/compatibility"],
        cwd=root,
        text=True,
    ).splitlines()
    tooling = [
        line for line in listed if line.partition("\t")[2] not in EVIDENCE_JUDGES
    ]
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
    without them never stands in for a job that owes them. The sources carry the registers, the
    scenarios, the product and the recorded host forms; the capture shape the reporter reads is
    named apart, so evidence captured in another shape is exercised again instead of recalled.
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
            EVIDENCE_SCHEMA,
        ],
        separators=(",", ":"),
    )
    return hashlib.sha256(sources + described.encode()).hexdigest()


def artifact(job: dict[str, Any]) -> str:
    """Name the evidence artifact a shard job uploads."""
    return f"{job['browser']}-{job['host']['name']}-shard-{job['shard']['current']}"


def split(
    jobs: list[dict[str, Any]],
    held: dict[str, Entry | None],
    kept: Callable[[str], set[str]],
    sample: int | None = None,
    superset: dict[str, str] | None = None,
) -> tuple[list[dict[str, Any]], list[Entry], str | None, dict[str, int]]:
    """Separate the jobs that must run from those whose kept evidence a run still holds.

    Kept evidence that failed review ``REFUSALS_HELD`` times stands for its job as well: the
    report judges it again, so recording a finding as reviewed settles the job without a rerun.
    The last value counts, for each job that runs, the refusals its inputs already have.

    ``superset`` names, for a job's identity, the identity of the same job doing more; evidence
    of the larger job stands in for the smaller one.

    ``sample`` picks one job with kept evidence to run again as the flakiness sample; successive
    numbers walk through every job. The third value names the sampled job, if any.
    """
    scheduled, proven, refused = [], [], []
    refusals: dict[str, int] = {}
    for job in jobs:
        name = artifact(job)
        fallback = (superset or {}).get(job["proof"], "")
        entry = held.get(job["proof"], held.get(fallback))
        count = entry.get("refused", 0) if entry and entry["name"] == name else 0
        if not entry or entry["name"] != name or name not in kept(entry["run"]):
            scheduled.append(job)
        elif not count:
            proven.append((job, entry))
            continue
        elif count >= REFUSALS_HELD:
            refused.append(entry)
            continue
        else:
            scheduled.append(job)
        if count:
            refusals[name] = count
    sampled = None
    if sample is not None and proven:
        job, entry = proven.pop(sample % len(proven))
        scheduled.append(job)
        sampled = entry["name"]
    return scheduled, [entry for _, entry in proven] + refused, sampled, refusals


def completion(key: str, entries: dict[str, Entry | None]) -> str:
    """Bind a successful comparison to every accepted job and its evidence holder."""
    if not key or not entries or any(not e or "refused" in e for e in entries.values()):
        return ""
    identity = json.dumps([key, entries], sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(identity.encode()).hexdigest()


def read_ledgers(
    repo: str,
    branch: str,
    read: Reader = gh,
    *,
    needed: set[str] | None = None,
    superset: dict[str, str] | None = None,
) -> tuple[dict[str, Entry | None], str]:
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
    held: dict[str, Entry | None] = {}
    latest = ""
    runs = sorted({int(run) for run in listed}, reverse=True)[:LEDGERS_READ]
    for run in runs:
        if needed is not None and needed <= held.keys():
            break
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
                # This run may have withdrawn any older proof.
                break
        if not isinstance(ledger, dict):
            break
        if run == runs[0]:
            latest = ledger.pop("completion", "")
        for proof, entry in ledger.items():
            if proof in held or not re.fullmatch("[0-9a-f]{64}", proof):
                continue
            held[proof] = None
            if (
                isinstance(entry, dict)
                and isinstance(entry.get("name"), str)
                and re.fullmatch(r"[A-Za-z0-9_.-]+", entry["name"])
                and type(entry.get("refused", 0)) is int
                and entry.get("refused", 0) >= 0
                and str(entry.get("run")).isdigit()
            ):
                held[proof] = {"name": entry["name"], "run": str(entry["run"])}
                refused = entry.get("refused")
                if isinstance(refused, int) and refused > 0:
                    held[proof]["refused"] = refused
        # Each ledger is one judgment. Resolve the two variants before reading an
        # older ledger, even when the old artifact has a different run number.
        for ordinary, drilled in (superset or {}).items():
            if drilled in held:
                held.setdefault(ordinary, held[drilled])
            elif ordinary in held:
                entry = held[ordinary]
                if not entry or "refused" in entry:
                    # A sample can withdraw the shared host proof. It cannot supply
                    # the extra drill evidence a manual qualification owes.
                    held[drilled] = None
    return held, latest


def reuse(
    jobs: list[dict[str, Any]],
    repo: str,
    branch: str,
    key: str,
    sample: int | None = None,
    superset: dict[str, str] | None = None,
    read: Reader = gh,
) -> tuple[list[dict[str, Any]], list[Entry], str | None, dict[str, int], bool]:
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

    held, latest = read_ledgers(
        repo, branch, read, needed={job["proof"] for job in jobs}, superset=superset
    )
    scheduled, recalled, sampled, refused = split(jobs, held, kept, sample, superset)
    proofs = {artifact(job): job["proof"] for job in jobs}
    entries = {proofs[item["name"]]: item for item in recalled}
    complete = bool(latest and not scheduled and latest == completion(key, entries))
    return scheduled, recalled, sampled, refused, complete


def recall(plan: list[Entry], into: Path, repo: str, read: Reader = gh) -> list[str]:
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
    """Require positive admission of this partition and successful acquisition stages."""
    pair = name.rsplit("-shard-", 1)[0]
    try:
        stages = json.loads((raw / name / "stages.json").read_bytes())
        index = json.loads((evidence / pair / "shard-index.json").read_bytes())
        if not isinstance(stages, dict) or not isinstance(index, dict):
            return False
        accepted = index.get("accepted")
    except (OSError, ValueError):
        return False
    return (
        stages.get("install") == "success"
        and stages.get("runtime") == "success"
        and "failure" not in (stages.get("drill"), stages.get("inventory"))
        and isinstance(accepted, list)
        and name in accepted
    )


def ledger(
    proofs: dict[str, str],
    plan: list[Entry],
    raw: Path,
    evidence: Path,
    run: str,
    refusals: dict[str, int] | None = None,
) -> dict[str, Entry | None]:
    """Record how this run judged each job, with the run that holds its evidence.

    A job this run did not prove is recorded as refused, which withdraws what an earlier run
    recorded for the same inputs. ``refusals`` counts the earlier refusals of the jobs that ran;
    evidence recalled and refused again keeps its count, because the job did not run.
    """
    holders = {entry["name"]: entry for entry in plan}
    judged: dict[str, Entry | None] = {}
    for name, proof in proofs.items():
        recalled = holders.get(name)
        entry: Entry = {"name": name, "run": recalled["run"] if recalled else run}
        if not judged_clean(name, raw, evidence):
            earlier = recalled.get("refused", 0) if recalled else 0
            entry["refused"] = earlier or (refusals or {}).get(name, 0) + 1
        judged[proof] = entry
    return judged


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
    keep.add_argument("--compatible-key", default="")
    keep.add_argument("--refused", default="")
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
    proven = ledger(
        proofs,
        plan,
        options.raw,
        options.evidence,
        options.run,
        json.loads(options.refused or "{}"),
    )
    record = {**proven, "completion": completion(options.compatible_key, proven)}
    options.output.write_text(json.dumps(record, indent=2), encoding="utf-8")
    print(
        f"{sum(1 for entry in proven.values() if entry and 'refused' not in entry)}"
        f" of {len(proofs)} shard job(s)"
        " are proven for their inputs."
    )


if __name__ == "__main__":
    main()
