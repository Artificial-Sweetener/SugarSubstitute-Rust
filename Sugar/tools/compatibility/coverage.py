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
"""Relate directly asserted behavior and code reached during each real-host scenario."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

from tools.compatibility.inventory import ROOT, SUPPORT
from tools.compatibility.contract_manifest import load_contracts
from tools.testing.policy import load_test_policy


def record_coverage(output: Path) -> None:
    """Report all reviewed production sources, including paths with no raw host accesses."""
    paths: dict[str, list[str]] = json.loads(
        (SUPPORT / "host-dependencies.json").read_text(encoding="utf-8")
    )
    contracts = load_contracts(SUPPORT)
    policy = load_test_policy(ROOT / "TEST_POLICY.toml")
    dependencies = policy.host_dependencies
    if dependencies is None:
        raise ValueError(
            "Source coverage requires the reviewed production source scope"
        )
    observed: dict[str, list[str]] = defaultdict(list)
    for file in sorted((output / "source-coverage").glob("*.json")):
        sample = json.loads(file.read_text(encoding="utf-8"))
        for path, hits in sample["observed"].items():
            if hits:
                observed[path].append(f"{sample['browser']}: {sample['scenario']}")
    facts = {
        path: {
            "area": [area.name for area in policy.areas if area.owns(path)],
            "assumptions": len(paths.get(path, ())),
            "assertions": [
                contract["id"] for contract in contracts if path in contract["owners"]
            ],
            "reached": sorted(set(observed.get(path, []))),
        }
        for path in sorted(dependencies.scope)
    }
    (output / "coverage-index.json").write_text(
        json.dumps(facts, indent=2), encoding="utf-8"
    )
