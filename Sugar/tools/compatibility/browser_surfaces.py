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
"""Require the browser tag on every installed-host scenario that reaches a browser-engine surface.

Firefox runs only tagged scenarios, so an untagged scenario that renders, measures layout or
style, types text, moves focus, drives the pointer, uses the clipboard or a file picker, or
reloads the page would silently lose its Firefox proof.
"""

from __future__ import annotations

import json
import subprocess
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import TypedDict

from tools.compatibility.browser_plan import CaseSource
from tools.compatibility.contract_manifest import SUPPORT, LiveContract
from tools.compatibility.scenario_index import BROWSER_TAG
from tools.compatibility.support_snapshot import write_snapshot

LOOK_INDEX_NAME = "look-contracts.json"
# Pixels, layout and computed style are what a host's look is made of.
LOOK_SURFACES = frozenset({"appearance", "layout", "style"})


class Surface(TypedDict):
    """One browser-engine surface and the call path that first reaches it."""

    kind: str
    via: str


class ScenarioDeclaration(TypedDict):
    """A scenario declaration with its declared tags and the surfaces it reaches."""

    file: str
    line: int
    tags: list[str]
    surfaces: list[Surface]


def declared_scenarios(
    sugar: Path, integration: Path | None = None
) -> list[ScenarioDeclaration]:
    """Trace every scenario declaration through the helpers it calls.

    ``integration`` names another scenario folder, laid out like the installed-host suite with
    ``support/LiveComfy.ts`` beside it.
    """
    folder = [str(integration)] if integration else []
    output = subprocess.check_output(
        [
            "node",
            "--import",
            "tsx",
            "scripts/compatibility/browser-surfaces.ts",
            *folder,
        ],
        cwd=sugar,
        encoding="utf-8",
    )
    declarations: list[ScenarioDeclaration] = json.loads(output)
    return declarations


def untagged_browser_scenarios(
    declarations: Sequence[ScenarioDeclaration],
) -> list[str]:
    """Name each untagged declaration that reaches a surface, with the path that reaches it."""
    return [
        f"tests/comfy_contract/integration/{declaration['file']}:{declaration['line']} reaches "
        + "; ".join(f"{s['kind']} ({s['via']})" for s in declaration["surfaces"])
        for declaration in declarations
        if declaration["surfaces"] and BROWSER_TAG not in declaration["tags"]
    ]


def look_contracts(
    contracts: Sequence[LiveContract],
    scenarios: Mapping[str, CaseSource],
    declarations: Sequence[ScenarioDeclaration],
) -> list[str]:
    """List the contracts that check the look: reference images, pixels, layout or style.

    These run on every host, because two hosts that take the same code path can still draw it
    differently.
    """
    looks = {
        (d["file"], d["line"])
        for d in declarations
        if LOOK_SURFACES & {surface["kind"] for surface in d["surfaces"]}
    }
    ids = {c["id"] for c in contracts if c.get("appearance_states")}
    for title, source in scenarios.items():
        if (source["file"], source["line"]) in looks:
            ids.update(c["id"] for c in contracts if c["test"] in title)
    return sorted(ids)


def load_look_contracts(support: Path = SUPPORT) -> frozenset[str]:
    """Read the reviewed list of contracts that check the look."""
    ids: list[str] = json.loads((support / LOOK_INDEX_NAME).read_bytes())
    return frozenset(ids)


def write_look_contracts(ids: Sequence[str], support: Path = SUPPORT) -> None:
    """Store the look contracts beside the other scenario indexes."""
    write_snapshot(support / LOOK_INDEX_NAME, list(ids))
