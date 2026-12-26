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
"""Resolve exact upstream versions before running or caching any compatibility checks."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen

import proven
from contract_cases import firefox_cases, load_contracts, required_contracts
from shards import partition_count
from tools.compatibility.browser_plan import encode_share
from tools.compatibility.select_proof import SelectionError, contracts_for_host

CORE = "https://api.github.com/repos/Comfy-Org/ComfyUI"
BROWSERS = ("chromium", "firefox")
# The lane serving the newest frontend on the newest release's core, which does not pin it.
STANDALONE_LANE = "standalone-frontend"
CONTROL = (
    Path(__file__).resolve().parents[2]
    / "Sugar/tests/comfy_contract/support/control.json"
)


def fetch(url: str) -> Any:
    """Read upstream release metadata with bounded requests."""
    headers = {"User-Agent": "SugarCubes-compatibility"}
    if url.startswith(CORE + "/") and (token := os.environ.get("GH_TOKEN")):
        headers["Authorization"] = f"Bearer {token}"
    with urlopen(Request(url, headers=headers), timeout=30) as response:
        return json.load(response)


def core_lane(ref: str, name: str) -> dict[str, str]:
    """Resolve a tag or upstream branch to its immutable commit and shipped frontend."""
    commit = fetch(f"{CORE}/commits/{ref}")["sha"]
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("ComfyUI returned an invalid commit identity")
    file = fetch(f"{CORE}/contents/requirements.txt?ref={commit}")
    requirements = base64.b64decode(file["content"]).decode("utf-8")
    pin = re.search(r"(?m)^comfyui-frontend-package==(\d+\.\d+\.\d+)\s*$", requirements)
    if not pin:
        raise ValueError(f"Missing frontend pin on {ref}")
    return {"name": name, "core": commit, "frontend": pin[1]}


def resolve() -> list[dict[str, str]]:
    """Resolve the development control, three recent stable pairs and the latest standalone UI."""
    lanes = [{"name": "control", **json.loads(CONTROL.read_text(encoding="utf-8"))}]
    releases = fetch(CORE + "/releases?per_page=100")
    stable = sorted(
        (r for r in releases if not r["draft"] and not r["prerelease"]),
        key=lambda release: release["published_at"],
        reverse=True,
    )
    count = 3
    for release in stable[:count]:
        tag = release["tag_name"]
        if not re.fullmatch(r"v\d+\.\d+\.\d+", tag):
            raise ValueError(f"Unrecognized ComfyUI release tag {tag!r}")
        lanes.append(core_lane(tag, tag))
    if len(lanes) != count + 1:
        raise ValueError(f"Could not resolve {count} recent ComfyUI releases")
    newest = fetch("https://pypi.org/pypi/comfyui-frontend-package/json")["info"][
        "version"
    ]
    if not re.fullmatch(r"\d+\.\d+\.\d+", newest):
        raise ValueError("PyPI returned an unexpected stable frontend version")
    if newest != lanes[1]["frontend"]:
        lanes.append({**lanes[1], "name": STANDALONE_LANE, "frontend": newest})
    head = core_lane("HEAD", "upstream-head")
    if head["core"] != lanes[1]["core"]:
        lanes.append(head)
    return lanes


def plan_matrix(
    lanes: list[dict[str, str]], selection: dict[str, Any] | None
) -> dict[str, Any]:
    """Schedule each host and browser a change needs, with that host's share and shard count.

    Without a traced selection every host runs every contract in both browsers. A traced
    selection gives each host the share ``select_proof`` assigns it, exactly as a local host run
    reads it; a host and browser left with nothing to run, or Firefox with no browser-dependent
    case, is not scheduled. The control runs every selected contract. A selection that needs no
    host proof schedules no host, and its plan is scoped, so the run reuses and marks nothing.
    """
    proof = None if selection is None else selection["host_proof"]
    if proof == "none":
        return {
            "include": [],
            "browsers": [],
            "partitions": {},
            "selected_contracts": {},
        }
    if proof not in (None, "required"):
        raise ValueError(f"Unknown host proof {proof!r} in the selection")
    traced = selection is not None and selection["selected_contracts"] is not None
    rules = load_contracts()
    plan: dict[str, Any] = {"include": [], "browsers": list(BROWSERS), "partitions": {}}
    if traced:
        assert selection is not None
        selected = selection["selected_contracts"]
        plan["selected_contracts"] = selected
        plan["browsers"] = [b for b in BROWSERS if b in selection["browsers"]]
        plan["shares"] = {}
        rules = required_contracts(plan, rules)
    for lane in lanes:
        for browser in plan["browsers"]:
            contracts = rules
            if traced:
                assert selection is not None
                try:
                    share = contracts_for_host(
                        selection,
                        f"{lane['core']}@{lane['frontend']}",
                        browser == "firefox",
                    )
                except SelectionError:
                    continue
                assert share is not None
                contracts = [rule for rule in rules if rule["id"] in share]
                if browser == "firefox" and not firefox_cases(contracts):
                    continue
                plan["shares"].setdefault(lane["name"], {})[browser] = encode_share(
                    selected, share
                )
            plan["partitions"].setdefault(lane["name"], {})[browser] = partition_count(
                contracts, browser
            )
        if lane["name"] in plan["partitions"]:
            plan["include"].append(lane)
    return plan


def main() -> None:
    """Publish one immutable matrix, its jobs and its cache identity to GitHub Actions."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--github-output")
    parser.add_argument(
        "--selection",
        type=Path,
        help="The change selection select_proof stored; omit to schedule the full matrix",
    )
    parser.add_argument(
        "--reuse",
        metavar="BRANCH",
        help="Leave out the jobs whose identical inputs already passed on this branch",
    )
    parser.add_argument(
        "--drilled",
        action="store_true",
        help="The run also proves the control alerts, which the timer leaves out",
    )
    parser.add_argument(
        "--marks",
        action="store_true",
        help="The run is trusted to mark what it proves; only a run of every contract does",
    )
    parser.add_argument(
        "--sample",
        type=int,
        help="Repeat one already-proven job, chosen by this number, to measure flakiness",
    )
    options = parser.parse_args()
    selection = (
        json.loads(options.selection.read_text(encoding="utf-8"))
        if options.selection
        else None
    )
    plan = plan_matrix(resolve(), selection)
    matrix = json.dumps(plan, separators=(",", ":"))
    if options.github_output:
        root = CONTROL.parents[4]
        trees = subprocess.check_output(
            [
                "git",
                "rev-parse",
                "HEAD:Sugar",
                "HEAD:.github/compatibility",
                "HEAD:.github/workflows/sugar-upstream-compatibility.yml",
            ],
            cwd=root,
        )
        sources = proven.evidence_sources(root)
        drill_sources = proven.evidence_sources(root, with_drills=True)

        def proof(job: dict[str, Any], drilled: bool) -> str:
            """Bind the reporter only to the job that actually exercises it."""
            inputs = drill_sources if drilled and proven.drills(job) else sources
            return proven.identity(inputs, job, drilled)

        jobs = [
            {
                "host": lane,
                "browser": browser,
                "shard": {"current": index, "total": total},
            }
            for lane in plan["include"]
            for browser, total in plan["partitions"][lane["name"]].items()
            for index in range(1, total + 1)
        ]
        for job in jobs:
            job["proof"] = proof(job, options.drilled)
        proofs = {proven.artifact(job): job["proof"] for job in jobs}
        recalled: list[dict[str, Any]] = []
        sampled = None
        key = hashlib.sha256(trees + matrix.encode()).hexdigest()
        complete = False
        refused: dict[str, int] = {}
        if options.reuse and "selected_contracts" not in plan:
            # A job that also proved the control alerts covers the same job without them.
            drilled = {
                proof(job, False): proof(job, True)
                for job in jobs
                if proven.drills(job)
            }
            jobs, recalled, sampled, refused, complete = proven.reuse(
                jobs,
                os.environ["GITHUB_REPOSITORY"],
                options.reuse,
                key,
                options.sample,
                drilled,
            )
        with open(options.github_output, "a", encoding="utf-8") as output:
            output.write(f"matrix={matrix}\n")
            output.write(f"key={key}\ncomplete={str(complete).lower()}\n")
            output.write(
                "jobs=" + json.dumps({"include": jobs}, separators=(",", ":")) + "\n"
            )
            output.write(f"pending={'true' if jobs else 'false'}\n")
            # A traced share of the contracts is not the evidence a full job leaves.
            marks = options.marks and "selected_contracts" not in plan
            output.write(f"marks={'true' if marks else 'false'}\n")
            output.write("recall=" + json.dumps(recalled, separators=(",", ":")) + "\n")
            output.write("proofs=" + json.dumps(proofs, separators=(",", ":")) + "\n")
            output.write("refused=" + json.dumps(refused, separators=(",", ":")) + "\n")
            output.write(f"sampled={sampled or ''}\n")
        print(
            f"{len(jobs)} shard job(s) run; {len(recalled)} reuse kept evidence"
            + (f"; flakiness sample: {sampled}" if sampled else "")
        )
    else:
        print(matrix)


if __name__ == "__main__":
    main()
