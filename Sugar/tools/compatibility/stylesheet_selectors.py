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
"""Report the classes and ids an authored stylesheet selects.

A rule can anchor on a Comfy class the host selector signatures do not know. Every class or id in
selector position is reported unless it carries the pack's own prefix or a host signature already
reports it, so each one is owned or reviewed. `scripts/compatibility/style-selectors.ts` applies
the same rule to stylesheet text written in TypeScript.
"""

from __future__ import annotations

import re

from tools.compatibility.observation import Touch

_COMMENT = re.compile(r"/\*.*?\*/", re.DOTALL)
_RULE = re.compile(r"([^{}]*)\{")
_HIDDEN = re.compile(r"""\[[^\]]*\]|"[^"]*"|'[^']*'""")
_ATOM = re.compile(r"[.#][A-Za-z_][\w-]*")
_REPORTED = re.compile(
    r"[.#](?:sc-|sugarcubes-|sugarprompt-|comfy|lg-|p-|litegraph|litecontextmenu"
    r"|graph-canvas|actionbar-container)"
)


def _blank(match: re.Match[str]) -> str:
    return " " * len(match[0])


def stylesheet_selectors(path: str, contents: str) -> list[Touch]:
    """Return each unprefixed class and id in a stylesheet's selectors, with its position."""
    visible = _COMMENT.sub(_blank, contents)
    entries: list[Touch] = []
    for rule in _RULE.finditer(visible):
        prelude = rule[1]
        start = rule.start(1) + prelude.rfind(";") + 1
        selectors = _HIDDEN.sub(_blank, visible[start : rule.end(1)])
        # An at-rule's prelude names no element: `@media (min-width: 1.5em)` selects nothing.
        if selectors.lstrip().startswith("@"):
            continue
        for atom in _ATOM.finditer(selectors):
            if _REPORTED.match(atom[0]):
                continue
            offset = start + atom.start()
            entries.append(
                Touch(
                    path,
                    contents.count("\n", 0, offset) + 1,
                    "style selector atom",
                    atom[0],
                    "Class or id selected by an authored stylesheet.",
                    column=offset - contents.rfind("\n", 0, offset),
                )
            )
    return entries
