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
"""Prove that the pack's own collaborators and markers are not mistaken for host contact.

Each case has a negative control: the same shape reaching the host is still observed.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _observe(tmp_path: Path, files: dict[str, str]) -> list[tuple[str, str, str]]:
    for name, source in files.items():
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(source, encoding="utf-8")
    (tmp_path / "tsconfig.json").write_text(
        '{"compilerOptions":{"module":"esnext","target":"es2022","strict":true},"files":[]}',
        encoding="utf-8",
    )
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input=json.dumps(sorted(files)),
            text=True,
        )
    )
    return sorted((row["path"], row["kind"], row["assumption"]) for row in rows)


def test_a_first_party_class_is_a_collaborator_and_an_interface_is_not(
    tmp_path: Path,
) -> None:
    feature = "frontend/ComfyFeature.ts"
    rows = _observe(
        tmp_path,
        {
            "frontend/ComfyLocalGraph.ts": (
                "export class ComfyLocalGraph {\n  key(): string {\n    return 'k';\n  }\n}\n"
            ),
            "frontend/ComfyGraph.ts": (
                "export class ComfyGraph {\n  nodes(): number {\n    return 0;\n  }\n}\n"
            ),
            feature: (
                "import { ComfyLocalGraph } from './ComfyLocalGraph.js';\n"
                "import { ComfyGraph } from './ComfyGraph.js';\n"
                "interface LogApi {\n  getRawLogs(): string[];\n}\n"
                "export class ComfyFeature {\n"
                "  readonly #graph = new ComfyLocalGraph();\n"
                "  readonly #canvas = new ComfyGraph();\n"
                "  readonly #api: LogApi;\n"
                "  constructor(api: LogApi) {\n    this.#api = api;\n  }\n"
                "  key(): string {\n    return this.#graph.key();\n  }\n"
                "  nodes(): number {\n    return this.#canvas.nodes();\n  }\n"
                "  logs(): string[] {\n    return this.#api.getRawLogs();\n  }\n"
                "}\n"
            ),
        },
    )
    adapter = [
        row[2] for row in rows if row[0] == feature and row[1] == "host adapter member"
    ]
    assert adapter == ["api.getRawLogs", "canvas.nodes"]


def test_a_bundle_reader_constant_of_only_the_packs_markers_names_no_host_source(
    tmp_path: Path,
) -> None:
    reader = "frontend/ComfySlotOffsetSync.ts"
    rows = _observe(
        tmp_path,
        {
            reader: (
                "export const MEASURED = 'data-sc-measured-sockets';\n"
                "export const OFF_GRAPH = '.sugarcubes-card, .sugarcubes-masonry';\n"
                "export const GAP = '--sc-gap';\n"
                "export const MIXED = '.lg-node, .sugarcubes-card';\n"
                "export const HOST_ATTRIBUTE = 'data-node-id';\n"
                "export const METHOD = /\\bderivedSlotAnchorOf\\s*\\(/;\n"
            ),
        },
    )
    discovered = [
        row[2] for row in rows if row[0] == reader and row[1] == "bundle discovery"
    ]
    assert discovered == [
        "'.lg-node, .sugarcubes-card'",
        "'data-node-id'",
        "/\\bderivedSlotAnchorOf\\s*\\(/",
    ]
