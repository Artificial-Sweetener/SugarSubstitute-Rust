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
"""Verify the scanners report stylesheet anchors, computed imports and executable text."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from tools.compatibility import inventory
from tools.compatibility.contact_review import (
    REVIEW_FILE,
    classify,
    contact_findings,
    load_classes,
)
from tools.compatibility.inventory import ROOT, SUPPORT
from tools.compatibility.observation import Touch
from tools.compatibility.ownership import pending_entries
from tools.compatibility.python_inventory import python_observations
from tools.compatibility.raw_contact import raw_contact_findings

SURFACE = "frontend/comfyui/ui/surface"
REPORTED = (
    "style selector atom",
    "style selector attribute",
    "computed style selector",
    "computed module import",
    "opaque script",
)


def scan(root: Path, sources: dict[str, str]) -> set[tuple[str, int, str, str]]:
    """Run the TypeScript scanner over a source tree; return file, line, kind and assumption."""
    (root / "tsconfig.json").write_text(
        '{"compilerOptions":{"strict":true,"target":"ES2022","module":"ES2022",'
        '"moduleResolution":"bundler","lib":["ES2022","DOM"]}}'
    )
    for name, text in sources.items():
        file = root / SURFACE / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
    observations = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=root,
            input=json.dumps([f"{SURFACE}/{name}" for name in sources]),
            text=True,
        )
    )
    return {
        (Path(row["path"]).name, row["line"], row["kind"], row["assumption"])
        for row in observations
        if row["kind"] in REPORTED
    }


def test_stylesheet_text_reports_each_class_it_anchors_on_where_it_is_spelled(
    tmp_path: Path,
) -> None:
    found = scan(
        tmp_path,
        {
            "Landmarks.ts": (
                "export const CARD = '.foreign-card';\n"
                "export const PARTS = Object.freeze({ row: '.foreign-part-row' });\n"
            ),
            "Styles.ts": (
                "import { CARD, PARTS } from './Landmarks.js';\n"
                "declare function pick(): string;\n"
                "const scoped = (root: string): string =>"
                " `${root} .foreign-inner { gap: 0; }`;\n"
                "export const STYLE = `\n"
                "  .sc-own, .sugarcubes-panel #sugarprompt-field { color: red; }\n"
                "  .side-tool-bar-container.small-bar { display: none; }\n"
                '  [class~="foreign-tabs"] > [id^="foreign-dock"] { top: 0; }\n'
                '  [data-host-flag="on"] .sc-own { margin: 0; }\n'
                '  .sc-own[data-open="true"] { margin: 0; }\n'
                "  ${CARD} ${PARTS.row} { color: blue; }\n"
                "  ${pick()} { color: green; }\n"
                "  .sc-row-${pick()} { color: green; }\n"
                "  .foreign-row-${pick()} { color: green; }\n"
                "` + scoped('.sc-root');\n"
                "export const LABEL = 'Open the .foreign-prose menu';\n"
                "export const VALUE = { ratio: 0.5, name: '#ffffff' };\n"
            ),
        },
    )
    assert found == {
        ("Landmarks.ts", 1, "style selector atom", ".foreign-card"),
        ("Landmarks.ts", 2, "style selector atom", ".foreign-part-row"),
        ("Styles.ts", 3, "style selector atom", ".foreign-inner"),
        ("Styles.ts", 6, "style selector atom", ".side-tool-bar-container"),
        ("Styles.ts", 6, "style selector atom", ".small-bar"),
        ("Styles.ts", 7, "style selector atom", ".foreign-tabs"),
        ("Styles.ts", 7, "style selector atom", "#foreign-dock"),
        ("Styles.ts", 8, "style selector attribute", "data-host-flag"),
        ("Styles.ts", 11, "computed style selector", "pick()"),
        ("Styles.ts", 13, "style selector atom", ".foreign-row-${}"),
    }


def test_a_class_the_host_signatures_know_keeps_its_own_kind(tmp_path: Path) -> None:
    file = f"{SURFACE}/Known.ts"
    source = tmp_path / file
    source.parent.mkdir(parents=True)
    (tmp_path / "tsconfig.json").write_text('{"compilerOptions":{"strict":true}}')
    source.write_text(
        "export const STYLE = `.comfy-menu-button .p-button { gap: 0; }`;\n"
    )
    observations = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps([file]),
            text=True,
        )
    )
    kinds = {(row["kind"], row["assumption"]) for row in observations}
    assert ("host selector or token", ".comfy-menu-button") in kinds
    assert ("host selector or token", ".p-button") in kinds
    assert not any(kind.startswith("style selector") for kind, _ in kinds)


def test_code_loaded_or_run_from_text_is_reported_and_plain_data_is_not(
    tmp_path: Path,
) -> None:
    found = scan(
        tmp_path,
        {
            "Fixed.ts": "export const fixed = 1;\n",
            "Run.ts": (
                "const target = './Fixed.js';\n"
                "void import(target);\n"
                "void import('./Fixed.js');\n"
                "eval('1');\n"
                "new Function('return 1');\n"
                "globalThis.eval('2');\n"
                "document.createElement('script');\n"
                "document.createElement('div');\n"
                "new Blob(['x'], { type: 'text/javascript' });\n"
                "new Blob(['x'], { type: 'text/plain' });\n"
                "setTimeout('run()', 1);\n"
                "setTimeout(() => undefined, 1);\n"
            ),
        },
    )
    assert found == {
        ("Run.ts", 2, "computed module import", "target"),
        ("Run.ts", 4, "opaque script", "eval"),
        ("Run.ts", 5, "opaque script", "Function"),
        ("Run.ts", 6, "opaque script", "eval"),
        ("Run.ts", 7, "opaque script", "script element"),
        ("Run.ts", 9, "opaque script", "JavaScript Blob"),
        ("Run.ts", 11, "opaque script", "setTimeout"),
    }


def test_a_python_module_named_at_run_time_is_reported() -> None:
    rows = python_observations(
        "backend/loader.py",
        "import importlib\n"
        "import sys\n"
        'OWN = "sugarcubes.runtime"\n'
        'HOST = "comfy.model_management"\n'
        "def load(name):\n"
        "    importlib.import_module(name)\n"
        "    importlib.import_module(OWN)\n"
        "    importlib.import_module(HOST)\n"
        "    importlib.import_module(__name__)\n"
        "    sys.modules.get(name)\n"
        "    sys.modules[name]\n"
        '    sys.modules["json"]\n'
        "    return __import__(name)\n"
        'SHADOWED = "sugarcubes.other"\n'
        "def again(SHADOWED):\n"
        "    importlib.import_module(SHADOWED)\n",
    )
    assert [
        (row.line, row.assumption)
        for row in rows
        if row.kind == "computed Python import"
    ] == [
        (6, "name"),
        (8, "HOST"),
        (10, "name"),
        (11, "name"),
        (13, "name"),
        (16, "SHADOWED"),
    ]


def test_a_stylesheet_reports_each_unprefixed_class_and_id_it_selects(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(inventory, "ROOT", tmp_path)
    (tmp_path / "panel.css").write_text(
        "/* .commented-out { color: red } */\n"
        ".sc-own, .foreign-row > #foreign-id { color: red; }\n"
        "@media (min-width: 10.5px) { .foreign-in-media.sc-own { top: 0; } }\n"
        ".sugarcubes-panel .p-button { margin: 0.5em; }\n"
    )
    assert [
        (touch.line, touch.assumption)
        for touch in inventory.native_edges("panel.css")
        if touch.kind == "style selector atom"
    ] == [(2, ".foreign-row"), (2, "#foreign-id"), (3, ".foreign-in-media")]


def test_the_registers_refuse_each_reported_kind_in_a_file_that_has_no_owner() -> None:
    file = "frontend/comfyui/ui/surface/Unreviewed.ts"
    run_as_code = [
        Touch(file, 4, "opaque script", "eval"),
        Touch(file, 5, "computed module import", "target"),
    ]
    anchored = [
        Touch(file, 7, "style selector atom", ".foreign-card"),
        Touch(file, 8, "style selector attribute", "data-host-flag"),
        Touch(file, 9, "computed style selector", "pick()"),
        Touch("backend/unreviewed.py", 3, "computed Python import", "name"),
    ]
    policy = (SUPPORT / "host-ownership.toml").read_text(encoding="utf-8")
    assert raw_contact_findings(pending_entries(policy, run_as_code, {})) == [
        f"{file}:4 opaque script eval: raw Comfy contact. Call the owning adapter, or "
        "add one with its [[interaction]] in host-ownership.toml.",
        f"{file}:5 computed module import target: raw Comfy contact. Call the owning "
        "adapter, or add one with its [[interaction]] in host-ownership.toml.",
    ]
    classes = load_classes((SUPPORT / REVIEW_FILE).read_text(encoding="utf-8"))
    findings = contact_findings(classify(classes, anchored, {}), classes)
    remedy = (
        "unexplained Comfy contact. Give it an owner in host-ownership.toml, or list "
        "it under {} in reviewed-contact.toml once it is reviewed."
    )
    assert [finding for finding in findings if "unexplained" in finding] == [
        "backend/unreviewed.py:3 computed Python import name: "
        + remedy.format("computed-python-import"),
        f"{file}:7 style selector atom .foreign-card: " + remedy.format("style-atom"),
        f"{file}:8 style selector attribute data-host-flag: "
        + remedy.format("style-attribute"),
        f"{file}:9 computed style selector pick(): "
        + remedy.format("computed-style-selector"),
    ]
