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
"""Record which spec file declares the scenarios of each installed-host contract."""

from __future__ import annotations

import json
import tempfile
from collections.abc import Mapping, Sequence
from pathlib import Path

from tools.compatibility.browser_plan import CaseSource, collect
from tools.compatibility.contract_manifest import SUPPORT, LiveContract

INDEX_NAME = "scenario-files.json"


def listed_scenarios(sugar: Path) -> dict[str, CaseSource]:
    """List every installed-host scenario the way the runner collects it.

    Titles built at run time (renderer forms, editor profiles) only exist in Playwright's own
    listing, so the index is read from it rather than from the spec sources.
    """
    with tempfile.TemporaryDirectory() as output:
        return collect(sugar, Path(output), "chromium", [])


def scenario_files(
    contracts: Sequence[LiveContract], scenarios: Mapping[str, CaseSource]
) -> dict[str, list[str]]:
    """Group contract IDs by the spec file that declares their scenarios.

    Every scenario must belong to exactly one contract and every contract to exactly one file,
    because selection runs whole contracts and a spec change must reach all of them.
    """
    files: dict[str, set[str]] = {}
    homes: dict[str, set[str]] = {}
    for title, source in scenarios.items():
        owners = [c["id"] for c in contracts if c["test"] in title]
        if len(owners) != 1:
            raise ValueError(
                f"Scenario {title!r} matches {len(owners)} installed-host contracts; register it once"
            )
        files.setdefault(source["file"], set()).add(owners[0])
        homes.setdefault(owners[0], set()).add(source["file"])
    if missing := sorted({c["id"] for c in contracts} - homes.keys()):
        raise ValueError(f"Installed-host contracts without a scenario: {missing}")
    if split := sorted(k for k, v in homes.items() if len(v) > 1):
        raise ValueError(f"Installed-host contracts split across spec files: {split}")
    return {file: sorted(ids) for file, ids in sorted(files.items())}


def load_scenario_files(support: Path = SUPPORT) -> dict[str, list[str]]:
    """Read the reviewed spec-to-contract index that selection uses."""
    index: dict[str, list[str]] = json.loads((support / INDEX_NAME).read_bytes())
    return index


def write_scenario_files(
    index: Mapping[str, list[str]], support: Path = SUPPORT
) -> None:
    """Store the index beside the contract register it is derived from."""
    (support / INDEX_NAME).write_text(
        json.dumps(index, indent=2) + "\n", encoding="utf-8"
    )
