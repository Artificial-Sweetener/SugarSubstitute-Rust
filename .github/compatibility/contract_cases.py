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
"""Resolve the registered real-host outcomes and variants required by the scheduled matrix."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Sugar"))
from tools.compatibility.contract_manifest import (
    SUPPORT as SUPPORT,
    load_contracts as reviewed_contracts,
)
from tools.compatibility.scenario_index import load_browser_scenarios

BROWSERS = ("chromium", "firefox")


def load_contracts() -> list[dict[str, Any]]:
    """Read the same expanded ownership as the SugarCubes PR selector."""
    return [dict(rule) for rule in reviewed_contracts(SUPPORT)]


def scheduled_browsers(matrix: dict[str, Any]) -> tuple[str, ...]:
    """Read the browsers a matrix runs; matrices without a browser choice run both."""
    browsers = matrix.get("browsers", list(BROWSERS))
    if (
        not isinstance(browsers, list)
        or not browsers
        or len(set(browsers)) != len(browsers)
        or set(browsers) - set(BROWSERS)
    ):
        raise ValueError(f"Invalid scheduled browsers: {browsers!r}")
    return tuple(b for b in BROWSERS if b in browsers)


def runs_in(browser: str, case: str) -> bool:
    """Firefox runs only the scenarios tagged as reaching a browser-engine surface."""
    return browser != "firefox" or case in load_browser_scenarios(SUPPORT)


def firefox_cases(contracts: list[dict[str, Any]]) -> set[str]:
    """Name the browser-dependent scenarios of the given contracts, which Firefox runs."""
    return {
        title
        for title in load_browser_scenarios(SUPPORT)
        if any(contract["test"] in title for contract in contracts)
    }


def case_runs_in(browser: str, contract: dict[str, Any], prefix: str) -> bool:
    """Tell whether a browser runs the contract's case with this prefix (see `runs_in`)."""
    return browser != "firefox" or any(
        not prefix or title.startswith(prefix + " ")
        for title in firefox_cases([contract])
    )


def contract_for_case(
    contracts: list[dict[str, Any]], name: str
) -> dict[str, Any] | None:
    """Attribute a scenario only when its title identifies one repair contract."""
    matches = [contract for contract in contracts if contract["test"] in name]
    return matches[0] if len(matches) == 1 else None


def case_prefixes(contract: dict[str, Any]) -> list[str]:
    """Expand the same renderer and host forms for scheduling and receipt validation."""
    prefixes = contract.get("case_prefixes")
    if source := contract.get("case_prefix_source"):
        prefixes = [
            form["case"] for form in json.loads((SUPPORT / source).read_bytes())
        ]
    if directory := contract.get("recorded_profile_directory"):
        root = SUPPORT.parents[2] / directory
        prefixes = [
            f"{path.parent.name} {path.stem}" for path in sorted(root.glob("*/*.json"))
        ]
    if prefixes is None:
        return [""]
    if (
        not isinstance(prefixes, list)
        or not prefixes
        or not all(isinstance(p, str) and p.strip() for p in prefixes)
    ):
        raise ValueError(f"Invalid real-host case prefixes for {contract['id']}")
    if len(set(prefixes)) != len(prefixes):
        raise ValueError(f"Repeated real-host prefix for {contract['id']}")
    return prefixes


def required_contracts(
    matrix: dict[str, Any], rules: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Require a nonempty, exact manifest selection for scoped changes and all contracts otherwise."""
    if "selected_contracts" not in matrix:
        return rules
    selected = matrix["selected_contracts"]
    if not isinstance(selected, dict) or not selected:
        raise ValueError("Invalid contract selection")
    required = [rule for rule in rules if rule["id"] in selected]
    if {rule["id"]: rule["test"] for rule in required} != selected:
        raise ValueError(
            "Selected contract IDs or titles differ from the reviewed manifest"
        )
    return required
