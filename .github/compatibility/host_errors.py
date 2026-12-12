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
"""Identify Python exceptions whose recorded stack actually entered the installed pack."""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class BackendFrame:
    """Keep both the checkout location and the operation Python identified in the traceback."""

    path: str
    line: int
    function: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}" + (
            f" in {self.function}" if self.function else ""
        )

    @property
    def operation(self) -> str:
        """Name the file and function without its line, which moves whenever the file is edited."""
        return self.path + (f" in {self.function}" if self.function else "")


def sugar_tracebacks(log: Path) -> dict[tuple[str, tuple[BackendFrame, ...]], list[int]]:
    """Group repeated exceptions while retaining every affected job's log position."""
    failures: dict[tuple[str, tuple[BackendFrame, ...]], list[int]] = {}
    with log.open(encoding="utf-8-sig", errors="replace") as stream:
        start = 0
        frames: list[BackendFrame] = []
        for number, raw in enumerate(stream, 1):
            line = raw.rstrip()
            if line == "Traceback (most recent call last):":
                start = number
                frames = []
            elif start and (
                frame := re.match(
                    r'^\s+File "([^"]+)", line (\d+)(?:, in (.+))?$', line
                )
            ):
                path = frame[1].replace("\\", "/")
                if "/custom_nodes/SugarCubes/" in path:
                    relative = "Sugar/" + path.partition("/custom_nodes/SugarCubes/")[2]
                elif core := re.search(r"/comfy-[^/]+/comfy/(.+)$", path):
                    relative = "ComfyUI/" + core[1]
                else:
                    continue
                frames.append(BackendFrame(relative, int(frame[2]), frame[3] or ""))
            elif start and line and not line[0].isspace():
                if any(item.path.startswith("Sugar/") for item in frames) and re.match(
                    r"^[\w.]+(?::|$)", line
                ):
                    failures.setdefault((line, tuple(frames)), []).append(start)
                start = 0
    return failures


def backend_repair_context(
    frames: tuple[BackendFrame, ...],
    rules: list[dict[str, Any]],
    sites: dict[tuple[str, str], list[int]],
) -> list[str]:
    """Explain exact inventoried stack sites and qualify a sole module owner as a repair lead."""
    pack = [frame for frame in reversed(frames) if frame.path.startswith("Sugar/")]
    matches: dict[str, tuple[str, BackendFrame, dict[str, Any]]] = {}
    for frame in pack:
        path = frame.path.removeprefix("Sugar/")
        owners = [rule for rule in rules if rule["owner"] == path]
        for rule in owners:
            if any(
                frame.line in sites.get((path, key), ()) for key in rule["dependencies"]
            ):
                matches.setdefault(rule["name"], ("Inventoried operation", frame, rule))
    if pack and not matches:
        owner_path = pack[0].path.removeprefix("Sugar/")
        owners = [rule for rule in rules if rule["owner"] == owner_path]
        if len(owners) == 1:
            rule = owners[0]
            matches[rule["name"]] = (
                "Reviewed interface in the innermost SugarCubes module",
                pack[0],
                rule,
            )
    lines = []
    for name, (reason, frame, rule) in matches.items():
        lines.extend(
            [
                f"  - {reason} · `{frame}` · {name}. {rule['behavior']}",
                "    Replay "
                + ", ".join(f"`{fixture}`" for fixture in rule["fixtures"])
                + ".",
            ]
        )
    return lines


def backend_error_highlights(
    failures: dict[tuple[str, tuple[BackendFrame, ...]], list[str]],
    rules: list[dict[str, Any]],
    sites: dict[tuple[str, str], list[int]],
) -> list[str]:
    """Group equivalent repair leads while the detailed report retains each complete stack."""
    groups: dict[
        tuple[str, BackendFrame, BackendFrame | None, tuple[str, ...]], set[str]
    ] = {}
    for (exception, frames), hosts in failures.items():
        pack = next(
            frame for frame in reversed(frames) if frame.path.startswith("Sugar/")
        )
        core = next(
            (frame for frame in reversed(frames) if frame.path.startswith("ComfyUI/")),
            None,
        )
        repairs = tuple(backend_repair_context(frames, rules, sites))
        groups.setdefault((exception, pack, core, repairs), set()).update(hosts)
    lines = []
    for (exception, pack, core, repairs), hosts in groups.items():
        lines.extend(
            [
                f"- **{', '.join(sorted(hosts))}** · `{exception}` · `{pack}`"
                + (f" · ComfyUI frame `{core}`" if core else ""),
                *repairs,
                "",
            ]
        )
    return lines
