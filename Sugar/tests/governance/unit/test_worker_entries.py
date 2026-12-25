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
"""Prove every worker the pack starts is declared and stays inert in the page that imports it.

ComfyUI imports each served `.js` file into its page, so a worker entry that subscribes or runs
anything at module scope does so in the page too, even while its worker works.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from tools.compatibility.inventory import ROOT
from tools.compatibility.observation import Touch
from tools.compatibility.worker_realm import (
    WorkerDeclaration,
    declared_workers,
    worker_findings,
)

WORKER_KINDS = {
    "worker entry",
    "unresolved worker entry",
    "worker entry top level",
    "worker entry ungated",
}
REALM = """\
export function installInDedicatedWorker(install: (port: object) => void): boolean {
  install(globalThis);
  return true;
}
"""
GATED = """\
import { installInDedicatedWorker } from './DedicatedWorkerRealm.js';
const greeting = 'ready';
function answer(port: object): void {
  void port;
  void greeting;
}
installInDedicatedWorker(answer);
"""
FILES = {
    "DedicatedWorkerRealm.ts": REALM,
    "GatedWorker.ts": GATED,
    "UngatedWorker.ts": "self.addEventListener('message', () => undefined);\n",
    "AssignedWorker.ts": """\
import { installInDedicatedWorker } from './DedicatedWorkerRealm.js';
const port = makePort();
function makePort(): object {
  return {};
}
self.onmessage = null;
installInDedicatedWorker(() => void port);
""",
    "StaticWorker.ts": """\
import { installInDedicatedWorker } from './DedicatedWorkerRealm.js';
class Listener {
  static readonly installed = self.addEventListener('message', () => undefined);
  handle(): void {
    self.postMessage('ok');
  }
}
installInDedicatedWorker(() => undefined);
""",
    "ShadowWorker.ts": """\
function installInDedicatedWorker(install: () => void): void {
  install();
}
installInDedicatedWorker(() => self.addEventListener('message', () => undefined));
""",
    "loader.ts": """\
declare const name: string;
const deployed = (path: string): string => new URL(path, import.meta.url).href;
new Worker(new URL('./GatedWorker.js', import.meta.url), { type: 'module' });
new Worker(deployed('./GatedWorker.js'));
new Worker(new URL('./UngatedWorker.js', import.meta.url));
new Worker(new URL('./AssignedWorker.js', import.meta.url));
new Worker(new URL('./StaticWorker.js', import.meta.url));
new Worker(new URL('./ShadowWorker.js', import.meta.url));
new Worker(name);
new Worker(new URL(name, import.meta.url));
""",
}
EXPECTED = {
    ("loader.ts", 3, "worker entry", "GatedWorker.ts"),
    ("loader.ts", 4, "worker entry", "GatedWorker.ts"),
    ("loader.ts", 5, "worker entry", "UngatedWorker.ts"),
    ("UngatedWorker.ts", 1, "worker entry top level", ""),
    ("UngatedWorker.ts", 1, "worker entry ungated", ""),
    ("loader.ts", 6, "worker entry", "AssignedWorker.ts"),
    ("AssignedWorker.ts", 2, "worker entry top level", ""),
    ("AssignedWorker.ts", 6, "worker entry top level", ""),
    ("loader.ts", 7, "worker entry", "StaticWorker.ts"),
    ("StaticWorker.ts", 2, "worker entry top level", ""),
    ("loader.ts", 8, "worker entry", "ShadowWorker.ts"),
    ("ShadowWorker.ts", 4, "worker entry top level", ""),
    ("ShadowWorker.ts", 1, "worker entry ungated", ""),
    ("loader.ts", 9, "unresolved worker entry", "name"),
    ("loader.ts", 10, "unresolved worker entry", "new URL(name, import.meta.url)"),
}


def collected(tmp_path: Path) -> list[Touch]:
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler",'
        '"target":"es2022","lib":["es2022","dom"]},"files":[]}',
        encoding="utf-8",
    )
    for name, text in FILES.items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(sorted(FILES)),
            text=True,
        )
    )
    return [
        Touch(row["path"], row["line"], row["kind"], row["assumption"])
        for row in rows
        if row["kind"] in WORKER_KINDS
    ]


def test_started_entries_resolve_and_only_a_gated_top_level_is_inert(
    tmp_path: Path,
) -> None:
    observed = {
        (
            entry.path,
            entry.line,
            entry.kind,
            entry.assumption if "entry" == entry.kind.split()[-1] else "",
        )
        for entry in collected(tmp_path)
    }
    assert observed == EXPECTED


def test_a_declared_gated_worker_passes_and_every_other_worker_fails(
    tmp_path: Path,
) -> None:
    entries = collected(tmp_path)
    declared = (
        WorkerDeclaration("loader.ts", "GatedWorker.ts"),
        WorkerDeclaration("retired.ts", "RetiredWorker.ts"),
    )
    findings = worker_findings(entries, declared)
    assert not any("GatedWorker.ts" in finding for finding in findings)
    assert any(
        f.startswith("loader.ts:5 starts worker entry UngatedWorker.ts, which")
        for f in findings
    )
    assert any(
        f.startswith("UngatedWorker.ts: worker entry does not") for f in findings
    )
    assert any(
        f.startswith("loader.ts:9 starts a worker from `name`") for f in findings
    )
    assert any(
        f.startswith("AssignedWorker.ts:6 worker entry runs `self.onmessage = null;`")
        for f in findings
    )
    assert findings[-1].startswith(
        "retired.ts: declared worker entry RetiredWorker.ts is no longer started"
    )


def test_the_census_declares_each_worker_by_the_script_its_loader_starts() -> None:
    census = """\
[[worker]]
loader = "Sugar/frontend/a/Loader.ts"
script = "../b/EntryWorker.js"
source = "Sugar/frontend/b/EntryWorker.ts"
deployed = "Sugar/web/b/EntryWorker.js"
review = "shipped-form"
"""
    assert declared_workers(census) == (
        WorkerDeclaration("frontend/a/Loader.ts", "frontend/b/EntryWorker.ts"),
    )
    with pytest.raises(ValueError, match="starts ./Other.js"):
        declared_workers(census.replace("../b/EntryWorker.js", "./Other.js"))
