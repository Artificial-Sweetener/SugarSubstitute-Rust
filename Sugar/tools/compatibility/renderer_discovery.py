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
"""Locate retained renderer markers in the shipped JavaScript after a failed browser discovery."""

from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import urlsplit

from .upstream import installed_frontend_root


def record_renderer_sources(output: Path, python: Path, frontend: Path | None) -> None:
    """Distinguish a missing marker from an installed chunk outside the visited module graph."""
    receipts = {}
    names: set[str] = set()
    for path in (output / "artifacts").glob(
        "**/attachments/native-module-discovery-*.json"
    ):
        document = json.loads(path.read_bytes())
        replay = document.get("replay", {})
        if replay.get("locations"):
            names.update(replay["locations"])
            receipts[path] = document
    if not names:
        return
    directory = frontend or installed_frontend_root(python)
    terms = {name: name.encode() for name in names}
    shipped: dict[str, list[str]] = {name: [] for name in terms}
    files = sorted(directory.rglob("*.js"))
    for file in files:
        source = file.read_bytes()
        for name, term in terms.items():
            if term in source:
                shipped[name].append("/" + file.relative_to(directory).as_posix())
    report = {}
    for path, document in receipts.items():
        replay = document["replay"]
        visited = {urlsplit(url).path for url in replay["modules"]}
        report[path.relative_to(output).as_posix()] = {
            "outcome": replay["outcome"],
            "visitedCount": len(replay["modules"]),
            "componentExports": replay["componentExports"],
            "javascriptFiles": len(files),
            "markers": {
                name: {
                    "shipped": shipped[name],
                    "outsideTraversal": [
                        url for url in shipped[name] if url not in visited
                    ],
                }
                for name in sorted(replay["locations"])
            },
        }
    (output / "renderer-module-review.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
