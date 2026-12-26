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
"""Separate discovery failures and overdue or incomplete qualifications from product incidents."""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timedelta, timezone

from issue_alert import gh

WORKFLOW = "sugar-upstream-compatibility.yml"
DEADLINE = timedelta(hours=3)


def incident(repo: str, subject: str, problem: str, url: str) -> None:
    """Keep one bot-owned issue per outage, and close only that outage on recovery."""
    title = f"SugarCubes compatibility monitoring · {subject}"
    marker = f"<!-- sugarcubes-monitor:{subject} -->"
    numbers = gh(
        "api",
        "--paginate",
        f"repos/{repo}/issues?state=open&per_page=100",
        "--jq",
        '.[] | select(.pull_request == null and .user.login == "github-actions[bot]"'
        f' and .title == {json.dumps(title)} and ((.body // "") | startswith({json.dumps(marker)}))) | .number',
    ).splitlines()
    if problem and not numbers:
        gh(
            "issue",
            "create",
            "--repo",
            repo,
            "--title",
            title,
            "--body",
            f"{marker}\n{problem}\n\nCompatibility is unverified. [Inspect the run]({url}).",
        )
    if not problem:
        for number in numbers:
            gh(
                "issue",
                "close",
                number,
                "--repo",
                repo,
                "--comment",
                f"Monitoring recovered. [Successful check]({url}).",
            )


def discover(
    repo: str, branch: str, complete: bool, now: datetime, url: str, revision: str
) -> None:
    """Dispatch an incremental comparison only when work remains and no watch is active."""
    response = gh(
        "api",
        f"repos/{repo}/actions/workflows/{WORKFLOW}/runs?branch={branch}&per_page=100",
    )
    watches = [
        run
        for run in json.loads(response)["workflow_runs"]
        if (
            run["event"] in {"schedule", "workflow_dispatch"}
            or (run["event"] == "push" and run["head_sha"] == revision)
        )
        and run["status"] != "completed"
    ]
    late = [
        run
        for run in watches
        if now - datetime.fromisoformat(run["created_at"]) >= DEADLINE
    ]
    incident(
        repo,
        "overdue qualification",
        "The compatibility run has been outstanding for three hours." if late else "",
        late[-1]["html_url"] if late else url,
    )
    if not complete and not watches:
        gh(
            "workflow",
            "run",
            WORKFLOW,
            "--repo",
            repo,
            "--ref",
            branch,
            "-f",
            "watch=true",
        )


def main() -> None:
    """Run only from the trusted default branch with issue and Actions permissions."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["discovery", "qualification", "dispatch"])
    parser.add_argument("--complete", default="")
    args = parser.parse_args()
    repo = os.environ["GITHUB_REPOSITORY"]
    url = f"{os.environ['GITHUB_SERVER_URL']}/{repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    if args.stage == "dispatch":
        discover(
            repo,
            os.environ["GITHUB_REF_NAME"],
            args.complete == "true",
            datetime.now(timezone.utc),
            url,
            os.environ["GITHUB_SHA"],
        )
        return
    messages = {
        "discovery": "The upstream release lookup or qualification dispatch failed.",
        "qualification": "The host comparison could not establish a complete verdict. Check installation, missing receipts and exhausted retries.",
    }
    incident(
        repo, args.stage, "" if args.complete == "true" else messages[args.stage], url
    )


if __name__ == "__main__":
    main()
