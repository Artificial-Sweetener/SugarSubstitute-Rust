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
"""Run independently of Actions. Notify a local operator on missing discovery and recovery."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable

WORKFLOW = "sugar-upstream-discovery.yml"
MAX_AGE = timedelta(minutes=45)


def health(repo: str, now: datetime) -> str:
    """Count only successful default-branch discovery, including the dispatch decision."""

    def get(resource: str):
        return json.loads(
            subprocess.check_output(
                ["gh", "api", f"repos/{repo}{resource}"], text=True, timeout=30
            )
        )

    try:
        branch = get("")["default_branch"]
        runs = get(f"/actions/workflows/{WORKFLOW}/runs?branch={branch}&per_page=100")[
            "workflow_runs"
        ]
        for run in runs:
            if run["conclusion"] != "success" or run["event"] not in (
                "schedule",
                "workflow_dispatch",
            ):
                continue
            age = now - datetime.fromisoformat(run["run_started_at"])
            if timedelta(0) <= age < MAX_AGE:
                return ""
    except (
        subprocess.SubprocessError,
        OSError,
        ValueError,
        TypeError,
        KeyError,
    ) as error:
        return f"Cannot read GitHub discovery status ({type(error).__name__})."
    return "No successful upstream discovery in the last 45 minutes."


def check(state: Path, repo: str, problem: str, notify: Callable[[str], None]) -> bool:
    """Persist a transition only after delivery, so a failed notification is retried."""
    previous = state.read_text(encoding="utf-8") if state.exists() else ""
    if previous != problem:
        message = problem or "Upstream discovery recovered."
        notify(f"{repo} · {message}")
        state.parent.mkdir(parents=True, exist_ok=True)
        temporary = state.with_suffix(state.suffix + ".tmp")
        temporary.write_text(problem, encoding="utf-8")
        temporary.replace(state)
    return not problem


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument(
        "--notify", type=Path, help="Local program accepting a single message argument"
    )
    args = parser.parse_args()

    def notify(message: str) -> None:
        if args.notify:
            subprocess.run([str(args.notify), message], check=True, timeout=30)
        else:
            print(message, file=sys.stderr, flush=True)

    problem = health(args.repo, datetime.now(timezone.utc))
    raise SystemExit(int(not check(args.state, args.repo, problem, notify)))


if __name__ == "__main__":
    main()
