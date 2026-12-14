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
"""Prove the compiler collector reports host access that hides the member it reaches.

A member a local subtype inherits from a host type is reported under the host type that declares it.

Each line of the fixture states what the collector must report for it, so a rule that also
flags legitimate code fails here with the line it misread.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from tools.compatibility.inventory import ROOT

ERASED_KINDS = {"computed host member", "host type erasure", "computed host event"}
FIXTURE = """\
interface ComfyHostApi {
  fetchApi(route: string): Promise<unknown>;
  addEventListener(type: string, listener: () => void): void;
}
interface ComfyNode { title: string }
interface CubeNode extends ComfyNode { cube: true }
declare const api: ComfyHostApi;
declare const node: ComfyNode;
declare const name: string;
declare const install: 'addEventListener';
declare const known: 'fetchApi' | 'addEventListener';
const listen = 'status';
class LocalBus { addEventListener(type: string, listener: () => void): void { void type; void listener; } }
void api[name as keyof ComfyHostApi]; // computed host member ComfyHostApi
void api[(['fetch', 'Api'].join('')) as 'fetchApi']; // computed host member ComfyHostApi
void api['fetchApi']; // none
void api[known]; // none
void (api as unknown as { fetchApi(route: string): void }).fetchApi('/x'); // host type erasure ComfyHostApi
void (node as CubeNode).cube; // none
(api as unknown as EventTarget)[install]('status', () => undefined); // host type erasure ComfyHostApi
const options = { route: '/x' } as const; void options; // none
api.addEventListener(name, () => undefined); // computed host event ComfyHostApi.addEventListener
api.addEventListener('status', () => undefined); // none
api.addEventListener(listen, () => undefined); // none
new LocalBus().addEventListener(name, () => undefined); // none
declare const cube: CubeNode;
cube.title = 'renamed'; // typed host member ComfyNode.title
void cube.cube; // none
declare const key: string;
void cube[key as 'title']; // computed host member ComfyNode
void (cube as unknown as { close(): void }).close(); // host type erasure ComfyNode
interface LocalShape { size: number }
interface LocalPanel extends LocalShape { open: boolean }
declare const panel: LocalPanel;
void panel[key as 'size']; // none
void (panel as unknown as { close(): void }).close(); // none
"""


def observed(tmp_path: Path) -> set[tuple[int, str]]:
    (tmp_path / "tsconfig.json").write_text('{"files":[]}', encoding="utf-8")
    (tmp_path / "fixture.ts").write_text(FIXTURE, encoding="utf-8")
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    return {
        (row["line"], f"{row['kind']} {row['assumption']}")
        for row in rows
        if row["kind"] in ERASED_KINDS
        or (row["kind"], row["assumption"]) == ("typed host member", "ComfyNode.title")
    }


def expected() -> set[tuple[int, str]]:
    return {
        (number, match[1])
        for number, line in enumerate(FIXTURE.splitlines(), start=1)
        if (match := re.search(r"// (?!none)(.+)$", line))
    }


def test_erased_and_inherited_access_is_reported_and_legitimate_code_is_not(
    tmp_path: Path,
) -> None:
    assert observed(tmp_path) == expected()
