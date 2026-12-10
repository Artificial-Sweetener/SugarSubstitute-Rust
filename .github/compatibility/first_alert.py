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
"""Report the first confirmed difference from matching, completed Comfy browser shards."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from contract_cases import contract_for_case, load_contracts
from host_state import first_measurement_change
from issue_alert import gh, publish_first
from report import (
    BROWSERS,
    MEASURED_DRIFT,
    Check,
    InterruptedChecks,
    checks,
    outcome_comparison,
    scenario_replay,
)
from shards import partitions, read


@dataclass(frozen=True)
class Shard:
    """Keep completed assertions with their installed product and test identity."""

    product: str
    suite: str
    observed: dict[tuple[str, str], Check]


def load_shard(
    directory: Path, lane: dict[str, str], browser: str, number: int, total: int
) -> Shard:
    """Read only the scheduled host and partition, retaining terminal cases after interruption."""
    versions = read(directory, "versions.json")
    if any(versions[key] != lane[key] for key in ("core", "frontend")):
        raise ValueError("Installed Comfy version differs from discovery")
    stamp = read(directory, "pack-source.json")
    product, suite = stamp["product"], stamp["suite"]
    if not all(
        isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value)
        for value in (product, suite)
    ):
        raise ValueError("Missing product or suite digest")
    if read(directory, "checks.json")["config"].get("shard") != {
        "current": number,
        "total": total,
    }:
        raise ValueError("Playwright observed a different partition")
    try:
        results = checks(directory / "checks.json", require_browser_errors=True)
    except InterruptedChecks as interrupted:
        results = interrupted.outcomes
    if any(project != browser for _, project in results):
        raise ValueError("Playwright observed a different browser")
    return Shard(product, suite, results)


@dataclass(frozen=True)
class Finding:
    """Identify a reproducible behavioral difference before the complete report arrives."""

    signature: str
    body: str


def first_difference(
    control: Shard,
    candidate: Shard,
    old: dict[str, str],
    new: dict[str, str],
    contracts: list[dict[str, Any]],
    run_url: str,
    shard: int,
) -> Finding | None:
    """Require positive control evidence for the same case, browser, sources and feature."""
    if (control.product, control.suite) != (candidate.product, candidate.suite):
        raise ValueError("Product or test sources differ from the control")
    for key, check in candidate.observed.items():
        before = control.observed.get(key)
        if not before or before.installed_assertion != "Passed on real Comfy":
            continue
        if (before.source, before.line) != (
            check.source,
            check.line,
        ) or check.installed_assertion == "Unverified":
            continue
        comparison = outcome_comparison(new["name"], check, before)
        if comparison not in {"New divergence", MEASURED_DRIFT}:
            continue
        rule = contract_for_case(contracts, check.name)
        if not rule:
            continue
        location, observation = (
            check.failure_observations
            or (
                (
                    f"{check.source}:{check.line}",
                    first_measurement_change(
                        before.comparable_states, check.comparable_states
                    ),
                ),
            )
        )[0]
        identity = [old, new, check.browser, check.name, location, observation]
        signature = hashlib.sha256(
            json.dumps(identity, sort_keys=True).encode()
        ).hexdigest()
        # Host assertion output stays inside a fence, even when the text itself includes Markdown.
        excerpt = observation[:2400]
        longest = max((len(group) for group in re.findall(r"`+", excerpt)), default=0)
        fence = "`" * max(3, longest + 1)
        body = "\n\n".join(
            [
                "## First confirmed SugarCubes compatibility change",
                f"{check.name} · {check.browser}",
                f"The control ({old['core']}, frontend {old['frontend']}) passed. "
                f"On {new['name']} ({new['core']}, frontend {new['frontend']}), the same scenario recorded a difference.",
                rule["assumption"],
                f"{fence}\n{excerpt}\n{fence}",
                f"Assertion at {location}. {rule['repair']}",
                "SugarCubes owners: " + ", ".join(rule["owners"]),
                f"Replay from Sugar in PowerShell\n\n```powershell\n{scenario_replay(check)}\n```",
                f"Browser evidence belongs to {check.browser}-{new['name']}-shard-{shard}. "
                "The final report will include the remaining checks.",
                f"[Run and failure artifacts]({run_url})",
            ]
        )
        return Finding(signature, body)
    return None


def read_actions(*arguments: str) -> str:
    """Retry a transient GitHub read without repeating an issue write."""
    for delay in (3, 12):
        try:
            return gh(*arguments)
        except (subprocess.SubprocessError, OSError) as error:
            print(f"Retrying Actions evidence lookup: {error}", file=sys.stderr)
            time.sleep(delay)
    return gh(*arguments)


def qualified_jobs_done(repo: str, run: str, attempt: str) -> bool:
    """Finish when GitHub has completed the qualification jobs for this run attempt."""
    statuses = read_actions(
        "api",
        "--paginate",
        f"repos/{repo}/actions/runs/{run}/attempts/{attempt}/jobs?per_page=100",
        "--jq",
        '.jobs[] | select(.name | startswith("qualify / ")) | .status',
    ).splitlines()
    return bool(statuses) and all(status == "completed" for status in statuses)


def watch(
    matrix: dict[str, Any],
    cache: Path,
    repo: str,
    run: str,
    attempt: str,
    url: str,
    recalled: dict[str, str] | None = None,
) -> Finding | None:
    """Compare each newly available pair once, independently of other browsers and hosts.

    ``recalled`` names the shard jobs this run did not repeat and the run keeping each one's
    evidence. A job of this run is compared with the kept evidence of its counterpart; a pair
    kept on both sides was compared by the runs that produced it.
    """
    recalled = recalled or {}
    lanes = matrix["include"]
    controls = [lane for lane in lanes if lane["name"] == "control"]
    if len(controls) != 1 or "selected_contracts" in matrix:
        raise ValueError("First alerts require a full matrix with one pinned control")
    control = controls[0]
    candidates = [lane for lane in lanes if lane is not control]
    pending = [
        (browser, number, lane)
        for browser in BROWSERS
        for number in range(1, partitions(matrix, "control", browser) + 1)
        for lane in candidates
    ]
    shards: dict[str, Shard | None] = {}
    contracts = load_contracts()

    def receipt(
        source: tuple[str, str], lane: dict[str, str], browser: str, number: int
    ) -> Shard | None:
        """Cache an immutable artifact after validating its installed sources and partition."""
        holder, artifact = source
        name = f"{holder}-{artifact}"
        if name not in shards:
            if not re.fullmatch(r"[A-Za-z0-9_.-]+", name):
                raise ValueError("Unexpected receipt name")
            directory = cache / name
            read_actions(
                "run",
                "download",
                holder,
                "--repo",
                repo,
                "--name",
                artifact,
                "--dir",
                str(directory),
            )
            try:
                shards[name] = load_shard(
                    directory,
                    lane,
                    browser,
                    number,
                    partitions(matrix, lane["name"], browser),
                )
            except (KeyError, ValueError, OSError) as error:
                print(
                    f"Incomplete first-alert receipt {name}: {error}", file=sys.stderr
                )
                shards[name] = None
        return shards[name]

    while pending:
        # Query terminal state before artifacts so the last upload cannot race an empty list.
        done = qualified_jobs_done(repo, run, attempt)
        available = set(
            read_actions(
                "api",
                "--paginate",
                f"repos/{repo}/actions/runs/{run}/artifacts?per_page=100",
                "--jq",
                ".artifacts[] | select(.expired == false) | .name",
            ).splitlines()
        )
        remaining = []
        for browser, number, lane in pending:
            sources = []
            for host in ("control", lane["name"]):
                kept = f"{browser}-{host}-shard-{number}"
                early = f"first-{attempt}-{kept}"
                if kept in recalled:
                    sources.append((recalled[kept], kept))
                elif early in available:
                    sources.append((run, early))
            if len(sources) == 2 and all(holder != run for holder, _ in sources):
                continue
            if len(sources) != 2:
                remaining.append((browser, number, lane))
                continue
            before = receipt(sources[0], control, browser, number)
            after = receipt(sources[1], lane, browser, number)
            if before and after:
                try:
                    finding = first_difference(
                        before, after, control, lane, contracts, url, number
                    )
                except ValueError as error:
                    print(f"Cannot pair {sources[1][1]}: {error}", file=sys.stderr)
                    continue
                if finding:
                    return finding
        pending = remaining
        if done or not pending:
            break
        time.sleep(30)
    return None


def main() -> None:
    """Publish only from the repository's trusted full upstream monitor."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", required=True)
    parser.add_argument(
        "--recall",
        default="[]",
        help="The shard jobs this run did not repeat and the runs keeping their evidence",
    )
    options = parser.parse_args()
    recalled = {entry["name"]: entry["run"] for entry in json.loads(options.recall)}
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())
    repo = os.environ["GITHUB_REPOSITORY"]
    if (
        os.environ.get("GITHUB_EVENT_NAME") not in {"schedule", "workflow_dispatch"}
        or event["repository"]["full_name"] != repo
        or os.environ["GITHUB_REF"]
        != "refs/heads/" + event["repository"]["default_branch"]
    ):
        parser.error("First alerts require a default-branch upstream comparison")
    run, attempt = os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_RUN_ATTEMPT"]
    url = f"{os.environ['GITHUB_SERVER_URL']}/{repo}/actions/runs/{run}/attempts/{attempt}"
    with tempfile.TemporaryDirectory() as temp:
        finding = watch(
            json.loads(options.matrix), Path(temp), repo, run, attempt, url, recalled
        )
    if finding:
        seen = datetime.now(timezone.utc).isoformat()
        delivered = publish_first(finding.body, finding.signature, repo)
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
            output.write(f"first_seen_at={seen}\n")
            if delivered:
                output.write(
                    "first_published_at="
                    + datetime.now(timezone.utc).isoformat()
                    + "\n"
                )


if __name__ == "__main__":
    main()
