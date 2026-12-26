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
"""Prove that a scenario reaching a browser-engine surface cannot lose its Firefox run."""

from __future__ import annotations

from pathlib import Path

from tools.compatibility.browser_plan import CaseSource
from tools.compatibility.browser_surfaces import (
    ScenarioDeclaration,
    declared_scenarios,
    look_contracts,
    untagged_browser_scenarios,
)
from tools.compatibility.contract_manifest import LiveContract
from tools.compatibility.scenario_index import browser_scenarios

SUGAR = Path(__file__).resolve().parents[3]

LIVE_COMFY = """
export interface Page {
  mouse: { move(x: number, y: number): Promise<void> };
  evaluate<T>(read: () => T): Promise<T>;
}
type Body = (fixtures: { page: Page }) => Promise<void>;
function declare(title: string, ...rest: [Body] | [object, Body]): void {
  void title;
  void rest;
}
export const test = Object.assign(declare, { extend: (_fixtures: object) => declare });
"""

HELPERS = """
import type { Page } from './LiveComfy.js';
export async function drag(page: Page): Promise<void> {
  await page.mouse.move(1, 2);
}
export async function nested(page: Page): Promise<void> {
  await drag(page);
}
export async function count(page: Page): Promise<number> {
  return page.evaluate(() => 1);
}
"""

SPEC = """
import { test } from '../support/LiveComfy.js';
import { count, nested } from '../support/Helpers.js';

test('reaches the pointer through two helpers', async ({ page }) => {
  await nested(page);
});

test('declares its browser dependence', { tag: '@browser' }, async ({ page }) => {
  await nested(page);
});

test('uses surface names only as its own variables', async ({ page }) => {
  const focus = await count(page);
  const mouse = { focus };
  void mouse;
});

const extended = test.extend({});
extended('reads computed style in the page', async ({ page }) => {
  await page.evaluate(() => getComputedStyle(document.body).color);
});
"""


def scenario_folder(root: Path) -> Path:
    """Lay out fixture specs the way the installed-host suite is laid out."""
    (root / "support").mkdir(parents=True)
    (root / "integration").mkdir()
    (root / "support" / "LiveComfy.ts").write_text(LIVE_COMFY, encoding="utf-8")
    (root / "support" / "Helpers.ts").write_text(HELPERS, encoding="utf-8")
    (root / "integration" / "fixture.live.ts").write_text(SPEC, encoding="utf-8")
    return root / "integration"


def test_surfaces_are_traced_through_helpers_and_extended_fixtures(
    tmp_path: Path,
) -> None:
    declarations = declared_scenarios(SUGAR, scenario_folder(tmp_path / "suite"))
    reached = {
        d["line"]: ([s["kind"] for s in d["surfaces"]], d["tags"]) for d in declarations
    }
    assert reached == {
        5: (["pointer"], []),
        9: (["pointer"], ["@browser"]),
        13: ([], []),
        20: (["style"], []),
    }
    via = next(d for d in declarations if d["line"] == 5)["surfaces"][0]["via"]
    assert "nested at" in via and "drag at" in via and "mouse at" in via


def test_an_untagged_surface_names_the_scenario_and_its_path(tmp_path: Path) -> None:
    declarations = declared_scenarios(SUGAR, scenario_folder(tmp_path / "suite"))
    untagged = untagged_browser_scenarios(declarations)
    assert len(untagged) == 2
    assert untagged[0].startswith(
        "tests/comfy_contract/integration/fixture.live.ts:5 reaches pointer ("
    )
    assert "fixture.live.ts:20 reaches style (getComputedStyle at" in untagged[1]


def test_a_tagged_or_surface_free_scenario_passes() -> None:
    declarations: list[ScenarioDeclaration] = [
        {"file": "a.live.ts", "line": 1, "tags": [], "surfaces": []},
        {
            "file": "a.live.ts",
            "line": 2,
            "tags": ["@browser"],
            "surfaces": [{"kind": "focus", "via": "focus at a.live.ts:3"}],
        },
    ]
    assert untagged_browser_scenarios(declarations) == []


def test_the_firefox_index_lists_tagged_scenarios_as_playwright_reports_them() -> None:
    listed = {
        "plain": CaseSource(file="a.live.ts", line=1, tags=[]),
        "engine": CaseSource(file="a.live.ts", line=2, tags=["browser"]),
    }
    assert browser_scenarios(listed) == ["engine"]


def test_scenarios_that_draw_measure_or_style_make_their_contract_a_look_check() -> (
    None
):
    contracts: list[LiveContract] = [
        {
            "id": "menu",
            "evidence": {"kind": "assertion"},
            "test": "menu paints",
            "owners": [],
            "assumption": "",
            "repair": "",
        },
        {
            "id": "frame",
            "evidence": {"kind": "assertion"},
            "test": "frame aligns",
            "owners": [],
            "assumption": "",
            "repair": "",
        },
        {
            "id": "reference",
            "evidence": {"kind": "assertion"},
            "test": "reference matches",
            "owners": [],
            "assumption": "",
            "repair": "",
            "appearance_states": ["open"],
        },
        {
            "id": "typing",
            "evidence": {"kind": "assertion"},
            "test": "typing commits",
            "owners": [],
            "assumption": "",
            "repair": "",
        },
    ]
    listed = {
        "fluent menu paints": CaseSource(file="a.live.ts", line=1, tags=["browser"]),
        "frame aligns": CaseSource(file="a.live.ts", line=2, tags=["browser"]),
        "reference matches": CaseSource(file="a.live.ts", line=3, tags=[]),
        "typing commits": CaseSource(file="a.live.ts", line=4, tags=["browser"]),
    }
    declarations: list[ScenarioDeclaration] = [
        {
            "file": "a.live.ts",
            "line": line,
            "tags": ["@browser"],
            "surfaces": [{"kind": kind, "via": ""}],
        }
        for line, kind in ((1, "appearance"), (2, "layout"), (4, "text input"))
    ]
    assert look_contracts(contracts, listed, declarations) == [
        "frame",
        "menu",
        "reference",
    ]


def test_the_installed_host_suite_tags_every_browser_dependent_scenario() -> None:
    assert untagged_browser_scenarios(declared_scenarios(SUGAR)) == []
