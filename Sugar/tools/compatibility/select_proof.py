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
"""Print and record the installed-host proof a change needs; CI runs this same selection.

Run ``python -m tools.compatibility.select_proof --output selection.json`` from the component, then pass
``--selection selection.json`` to ``python -m tools.compatibility.host`` for each host; a host
runs only the contracts the selection assigns to it.
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Mapping
from pathlib import Path

from tools.compatibility.browser_surfaces import LOOK_INDEX_NAME, load_look_contracts
from tools.compatibility.contract_manifest import load_contracts
from tools.compatibility.changed_inputs import changed_inputs
from tools.compatibility.function_coverage import ChangedCode
from tools.compatibility.host_assignment import assign_hosts
from tools.compatibility.host_forms import source_digests
from tools.compatibility.host_register import (
    DIGEST_LENGTH,
    contract_reach,
    host_key,
    load_register,
)
from tools.compatibility.impact import (
    ROOT,
    SUPPORT_DIRECTORY,
    HostImpact,
    assess,
    describe,
    selected_contracts,
)


class SelectionError(ValueError):
    """A stored selection that asks a host for no proof or for a browser it did not select."""


def every_host_contracts(support: Path) -> frozenset[str]:
    """The contracts that check the look or the installed environment and run on every host."""
    contracts = load_contracts(support)
    looks = (
        load_look_contracts(support)
        if (support / LOOK_INDEX_NAME).is_file()
        else frozenset(c["id"] for c in contracts)
    )
    return looks | {c["id"] for c in contracts if c.get("environment")}


def host_contracts(impact: HostImpact, root: Path = ROOT) -> dict[str, list[str]]:
    """Assign a traced selection to the registered hosts it needs; unregistered hosts run all of it."""
    if impact.complete or not impact.contracts:
        return {}
    support = root / SUPPORT_DIRECTORY
    register = load_register(support)
    if not register["hosts"]:
        return {}
    reach = contract_reach(register)
    modules = {
        c["id"]: set(c["owners"]) | reach.get(c["id"], set()) | set(impact.touched)
        for c in load_contracts(support)
    }
    control = json.loads((support / "control.json").read_text(encoding="utf-8"))
    return assign_hosts(
        impact.contracts,
        modules,
        every_host_contracts(support),
        register["hosts"],
        {path: digest[:DIGEST_LENGTH] for path, digest in source_digests(root).items()},
        host_key(control),
    )


def describe_hosts(
    assigned: Mapping[str, list[str]], names: Mapping[str, list[str]]
) -> list[str]:
    """Say what each registered host runs, by its release names."""
    return [
        f"- {', '.join(names[key])}: "
        + (
            f"{len(ids)} contracts"
            if ids
            else "nothing; the control or another host covers"
            " every selected contract's adapter paths"
        )
        for key, ids in assigned.items()
    ]


def selection_record(base: str, candidate: str | None) -> tuple[dict[str, object], str]:
    """Return the stored selection and its explanation for a base and candidate."""
    impact = assess(
        changed_inputs(base, candidate, ROOT.parent),
        code=ChangedCode(base, candidate, ROOT.parent),
    )
    assigned = host_contracts(impact)
    record: dict[str, object] = {
        "base": base,
        "candidate": candidate or "working tree",
        "complete": impact.complete,
        "host_proof": "required" if impact.contracts else "none",
        "browsers": list(impact.browsers),
        "selected_contracts": selected_contracts(impact) or None,
        "hosts": assigned,
        # Selected for Firefox only; Chromium leaves them out.
        "chromium_skips": list(impact.chromium_skips),
        # A standalone host runs only these of a traced selection; None runs all it is given.
        "standalone_contracts": (
            None
            if impact.complete or not impact.contracts
            else sorted(
                set(impact.contracts) & every_host_contracts(ROOT / SUPPORT_DIRECTORY)
            )
        ),
    }
    explanation = describe(impact)
    if assigned:
        names = {
            key: host["names"]
            for key, host in load_register(ROOT / SUPPORT_DIRECTORY)["hosts"].items()
        }
        explanation += (
            "\n\nRegistered hosts (unregistered hosts run every selected contract):\n"
        )
        explanation += "\n".join(describe_hosts(assigned, names))
    return record, explanation


def contracts_for_host(
    record: Mapping[str, object], key: str, runs_firefox: bool, standalone: bool
) -> dict[str, str] | None:
    """Return the contracts a stored selection runs on one host; None runs every contract.

    A standalone host serves a newer frontend than its core pins; of a traced selection it runs
    only the contracts that check the look or the installed environment. Chromium leaves out the
    contracts selected for Firefox alone.
    """
    if record["host_proof"] == "none":
        raise SelectionError("The selection needs no installed-host proof")
    browsers = record["browsers"]
    if runs_firefox and not (isinstance(browsers, list) and "firefox" in browsers):
        raise SelectionError("The selection runs no scenario in Firefox")
    selected = record["selected_contracts"]
    if selected is None:
        return None
    if not isinstance(selected, dict):
        raise SelectionError("Malformed selected contracts")
    hosts = record.get("hosts") or {}
    if not isinstance(hosts, dict):
        raise SelectionError("Malformed host assignment")
    allowed = record.get("standalone_contracts") if standalone else None
    skipped = () if runs_firefox else record.get("chromium_skips") or ()
    if not isinstance(skipped, (list, tuple)):
        raise SelectionError("Malformed Chromium skips")
    mine = {
        str(k): str(v)
        for k, v in selected.items()
        if (key not in hosts or k in hosts[key])
        and (allowed is None or (isinstance(allowed, list) and k in allowed))
        and k not in skipped
    }
    if not mine:
        raise SelectionError("The selection assigns no contract to this host")
    return mine


def publish(
    record: Mapping[str, object], explanation: str, output: Path, summary: Path
) -> None:
    """Hand the selection to the workflow's later jobs and its run summary."""
    with output.open("a", encoding="utf-8") as stream:
        if record["selected_contracts"]:
            print(
                "selected_contracts="
                + json.dumps(record["selected_contracts"], separators=(",", ":")),
                file=stream,
            )
        print(f"host_proof={record['host_proof']}", file=stream)
    with summary.open("a", encoding="utf-8") as stream:
        print("### Installed-host compatibility selection\n", file=stream)
        print(explanation, file=stream)
        details = json.dumps(record, ensure_ascii=True, indent=2)
        print("```json", details.replace("`", "\\u0060"), "```", sep="\n", file=stream)


def main() -> None:
    """Select from the working tree by default, or between two commits."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="origin/main")
    parser.add_argument(
        "--candidate", help="Commit to compare; the working tree when omitted"
    )
    parser.add_argument("--output", type=Path, help="Store the selection for host runs")
    parser.add_argument("--github-output", type=Path)
    parser.add_argument("--summary", type=Path)
    args = parser.parse_args()
    record, explanation = selection_record(args.base, args.candidate)
    print(explanation)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    if args.github_output and args.summary:
        publish(record, explanation, args.github_output, args.summary)


if __name__ == "__main__":
    main()
