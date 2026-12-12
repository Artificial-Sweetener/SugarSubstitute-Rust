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
"""Tie each reconciled host behavior to its own assertions in a single installed run."""

from __future__ import annotations

import json
import re
from collections import Counter
from functools import cache
from pathlib import Path
from typing import TYPE_CHECKING, Any

from contract_cases import SUPPORT, case_prefixes, load_contracts

if TYPE_CHECKING:
    from report import Check


def validate_inventory(
    inventory: dict[str, list[dict[str, Any]]], contracts: set[str], component: Path
) -> None:
    """Catch drift in the inventory even when a job schedules only one behavior."""
    seen: set[str] = set()
    for setup, rows in inventory.items():
        if not setup.strip() or not rows:
            raise ValueError(f"Empty host setup {setup!r}")
        for row in rows:
            key = row["id"]
            if not key or key in seen:
                raise ValueError(f"Empty or repeated host behavior {key!r}")
            seen.add(key)
            if not row["behavior"].strip() or not row["owners"]:
                raise ValueError(f"Missing intended behavior or repair owner for {key}")
            if not row.get("upstream") or not all(
                row.get(key, "").strip() for key in ("applicability", "evidence")
            ):
                raise ValueError(
                    f"Missing host dependency, applicability or expected evidence for {key}"
                )
            for owner in row["owners"]:
                path = (component / owner).resolve()
                if (
                    Path(owner).is_absolute()
                    or not path.is_relative_to(component)
                    or not path.is_file()
                ):
                    raise ValueError(
                        f"Unknown SugarCubes repair owner for {key}: {owner}"
                    )
            refs = row["contracts"]
            if len(set(refs)) != len(refs) or not set(refs) <= contracts:
                raise ValueError(f"Unknown or repeated contract for {key}: {refs}")


@cache
def host_behavior_inventory() -> dict[str, list[dict[str, Any]]]:
    """Load the complete inventory independently of a particular CI selection."""
    inventory = json.loads((SUPPORT / "host-behaviors.json").read_bytes())
    validate_inventory(
        inventory, {rule["id"] for rule in load_contracts()}, SUPPORT.parents[2]
    )
    return inventory


def behavior_exceptions(check: Check, field: str) -> set[str]:
    """Return the behavior IDs the installed scenario explicitly could not exercise."""
    return {
        key
        for state in check.host_states
        if isinstance(state, dict) and isinstance(state.get(field), list)
        for key in state[field]
        if isinstance(key, str)
    }


@cache
def claimed_behaviors(contract: str) -> frozenset[str]:
    """Identify every registered behavior that needs this scenario."""
    return frozenset(
        item["id"]
        for rows in host_behavior_inventory().values()
        for item in rows
        if contract in item["contracts"]
    )


def write_inventory_results(
    location: Path,
    inventory: dict[str, list[dict[str, Any]]],
    contracts: list[dict[str, Any]],
    browsers: tuple[str, ...],
    grouped: dict[str, list[Check]],
    comparisons: dict[tuple[str, str], str],
) -> dict[str, Counter[str]]:
    """Preserve missing coverage and distinguish a failed shared setup from a failed behavior."""
    rules = {rule["id"]: rule for rule in contracts}
    claims = Counter(
        contract
        for rows in inventory.values()
        for item in rows
        for contract in item["contracts"]
    )
    results: dict[str, Any] = {}
    for setup, rows in inventory.items():
        for item in rows:
            key = item["id"]
            if key in results:
                raise ValueError(f"Repeated host behavior {key}")
            receipts = {}
            for browser in browsers:
                observations: list[dict[str, Any]] = []
                for contract in item["contracts"]:
                    rule = rules.get(contract)
                    for prefix in case_prefixes(rule) if rule else [""]:
                        matches = [
                            check
                            for check in grouped.get(contract, [])
                            if check.browser == browser
                            and (not prefix or check.name.startswith(prefix + " "))
                        ]
                        if len(matches) > 1:
                            raise ValueError(
                                f"Ambiguous {key} evidence for {contract} {prefix} on {browser}"
                            )
                        if not matches:
                            observations.append(
                                {
                                    "contract": contract,
                                    "form": prefix,
                                    "result": "Not run",
                                }
                            )
                            continue
                        check = matches[0]
                        verdict = check.installed_assertion
                        failures = check.failure_observations
                        unmet = [
                            state
                            for state in check.host_states
                            if isinstance(state, dict)
                            and isinstance(state.get("unreachedBehaviors"), list)
                            and key in state["unreachedBehaviors"]
                        ]
                        unavailable = [
                            state
                            for state in check.host_states
                            if isinstance(state, dict)
                            and isinstance(state.get("unavailableBehaviors"), list)
                            and key in state["unavailableBehaviors"]
                        ]
                        if unmet:
                            verdict = "Unverified"
                        elif unavailable:
                            verdict = "Unavailable on this host"
                        if verdict == "Failed on real Comfy" and claims[contract] > 1:
                            marker = re.compile(
                                r"(?<![\w-])" + re.escape(key) + r"(?![\w-])"
                            )
                            failures = tuple(
                                (line, message)
                                for line, message in failures
                                if marker.search(message)
                            )
                            if not failures:
                                verdict = "Unverified"
                        observations.append(
                            {
                                "contract": contract,
                                "form": prefix,
                                "scenario": check.name,
                                "result": verdict,
                                "comparison": comparisons.get((check.name, browser)),
                                "source": f"{check.source}:{check.line}",
                                "failures": list(failures),
                                "artifacts": list(check.attachments),
                                "unreached": unmet,
                                "unavailable": unavailable,
                            }
                        )
                states = {row["result"] for row in observations}
                if not observations:
                    status = "No check assigned"
                elif "Failed on real Comfy" in states:
                    status = "Failed on real Comfy"
                elif states == {"Unavailable on this host"}:
                    status = "Unavailable on this host"
                elif states == {"Passed on real Comfy"}:
                    status = "Passed on real Comfy"
                else:
                    status = "Unverified"
                receipts[browser] = {"result": status, "checks": observations}
            results[key] = {
                "setup": setup,
                "behavior": item["behavior"],
                "owners": item["owners"],
                "upstream": item["upstream"],
                "applicability": item["applicability"],
                "evidence": item["evidence"],
                "browsers": receipts,
            }
    (location / "host-behavior-results.json").write_text(
        json.dumps(results, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return {
        browser: Counter(row["browsers"][browser]["result"] for row in results.values())
        for browser in browsers
    }
