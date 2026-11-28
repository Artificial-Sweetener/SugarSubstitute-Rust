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
"""Verify that the real-host test inventory and its repair pointers survive source changes."""

from __future__ import annotations

import json
import os
import sys
import subprocess
import tomllib
import pytest
from pathlib import Path
from typing import Any, Iterator

from tools.compatibility.inventory import ROOT, SUPPORT, Touch, backend
from tools.compatibility.ownership import check_legacy_growth, verify_ownership


def _tests(suites: list[dict[str, Any]]) -> Iterator[str]:
    """Read the actual collected titles including parameterized state combinations."""
    for suite in suites:
        yield from (spec["title"] for spec in suite.get("specs", []))
        yield from _tests(suite.get("suites", []))


def test_live_outcomes_have_repair_pointers(tmp_path: Path) -> None:
    """Fail when a real-host scenario or a recorded contract loses its counterpart."""
    output = subprocess.check_output(
        [
            "node",
            "node_modules/@playwright/test/cli.js",
            "test",
            "--config",
            "scripts/compatibility/playwright.config.ts",
            "--list",
            "--reporter=json",
        ],
        cwd=ROOT,
        text=True,
        encoding="utf-8",
        env={
            **os.environ,
            "SUGAR_COMFY_URL": "http://127.0.0.1:1",
            "SUGAR_COMPAT_OUTPUT": str(tmp_path),
        },
    )
    report = json.loads(output)
    assert not report["errors"]
    titles = set(_tests(report["suites"]))
    assert titles
    contracts = tomllib.loads(
        (SUPPORT / "host-contracts.toml").read_text(encoding="utf-8")
    )["contract"]
    for title in titles:
        matches = [c for c in contracts if c["test"] in title]
        assert len(matches) == 1, (title, matches)
    for contract in contracts:
        assert any(contract["test"] in title for title in titles), contract["id"]
        assert all((ROOT / owner).is_file() for owner in contract["owners"])
        assert contract["assumption"] and contract["repair"]


def test_host_source_inventory_matches_checkout() -> None:
    """Require updates to the source ledger when an adapter's observable dependency changes."""
    subprocess.run(
        [sys.executable, "-m", "tools.compatibility.inventory"],
        cwd=ROOT,
        check=True,
    )


def test_ownership_rejects_a_second_implementation_and_a_missing_owner(
    tmp_path: Path,
) -> None:
    """A refreshed dependency snapshot cannot authorize bypassing a declared interface."""
    policy = tmp_path / "owners.toml"
    owner = "sugarcubes/model_library/infrastructure/comfy_architecture_detector.py"
    policy.write_text(
        f'[[interaction]]\nname="detect models"\nowner="{owner}"\n'
        'dependencies=["host import target comfy.model_detection"]\n',
        encoding="utf-8",
    )
    uses = [Touch(owner, 3, "host import target", "comfy.model_detection")]
    assert verify_ownership(policy, uses) == {
        "host import target comfy.model_detection": owner
    }
    for snippet in (
        "from comfy import model_detection as impl",
        "from comfy.model_detection import detect_unet_config",
        "import comfy as cm\ncm.model_detection",
        'import importlib\nimportlib.import_module("comfy.model_detection")',
    ):
        other = tmp_path / "consumer.py"
        other.write_text(snippet, encoding="utf-8")
        with pytest.raises(ValueError, match="consumer.py:") as failure:
            verify_ownership(policy, [*uses, *backend(str(other))])
        assert f"use {owner}" in str(failure.value)
    with pytest.raises(ValueError, match="no longer implements"):
        verify_ownership(policy, [])
    policy.write_text(policy.read_text(encoding="utf-8") * 2, encoding="utf-8")
    with pytest.raises(ValueError, match="repeated host interaction"):
        verify_ownership(policy, uses)


def test_private_host_members_cannot_gain_a_new_or_grandfathered_caller(
    tmp_path: Path,
) -> None:
    """Allow historical callers to shrink while enforcing ownership on every new direct contact."""
    policy = tmp_path / "policy.toml"
    base = (
        'protected_kinds=["host private member"]\n'
        '[[interaction]]\nname="links"\nowner="links.ts"\n'
        'dependencies=["host private member _links"]\n'
        '[legacy]\n"host private member _nodes"=["cards.ts"]\n'
    )
    policy.write_text(base, encoding="utf-8")
    owner = Touch("links.ts", 2, "host private member", "_links")
    old = Touch("cards.ts", 3, "host private member", "_nodes")
    verify_ownership(policy, [owner, old])
    with pytest.raises(ValueError, match="new.ts:5"):
        verify_ownership(
            policy, [owner, old, Touch("new.ts", 5, old.kind, old.assumption)]
        )
    with pytest.raises(ValueError, match="retired legacy"):
        verify_ownership(policy, [owner])
    with pytest.raises(ValueError, match="New legacy"):
        check_legacy_growth(base.replace('["cards.ts"]', '["cards.ts","new.ts"]'), base)
    check_legacy_growth(base.partition("[legacy]")[0], base)
    with pytest.raises(ValueError, match="Removed Comfy ownership"):
        check_legacy_growth(
            base.replace('protected_kinds=["host private member"]', ""), base
        )
