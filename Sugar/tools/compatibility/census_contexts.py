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
"""Account for code that runs outside the page's module graph and bytes fetched at runtime.

Dedicated workers, scripts native code injects into a WebView and resources requested through
computed URLs never appear as static imports, so the import graph alone cannot show them.
Each is a reviewed declaration that the census checks against the source in both directions.
"""

from __future__ import annotations

import posixpath
import re
from collections.abc import Mapping
from pathlib import Path

from tools.compatibility.census_scope import Diagnostic, Membership

WORKER_SITE = re.compile(r"\bnew\s+Worker\s*\(")
EMBEDDED_TEXT = re.compile(
    r"""include_(?:str|bytes)!\s*\(\s*(?P<manifest>concat!\s*\(\s*env!\s*\(\s*"CARGO_MANIFEST_DIR"\s*\)\s*,\s*)?"(?P<path>[^"]+)\"""",
    re.DOTALL,
)
PAGE_SCRIPT_KINDS = (".js", ".mjs", ".css", ".html")


def _entries(declarations: Mapping[str, object], table: str) -> list[dict[str, str]]:
    """Read one array of declaration tables as string mappings."""
    raw = declarations.get(table, [])
    if not isinstance(raw, list):
        raise ValueError(f"[[{table}]] must be an array of tables")
    return [{str(k): str(v) for k, v in entry.items()} for entry in raw]


def _line_of(text: str, needle: str) -> int | None:
    """Return the one-based line of the first occurrence of a literal, if any."""
    offset = text.find(needle)
    return None if offset < 0 else text.count("\n", 0, offset) + 1


def worker_contexts(
    root: Path, membership: Membership, declarations: Mapping[str, object]
) -> tuple[list[dict[str, object]], list[Diagnostic]]:
    """Match every dedicated-worker construction in Sugar's frontend to a declared worker."""
    declared = _entries(declarations, "worker")
    loaders = {entry["loader"] for entry in declared}
    problems: list[Diagnostic] = []
    for path in sorted(membership.files):
        if not (path.startswith("Sugar/frontend/") and path.endswith(".ts")):
            continue
        text = (root / path).read_text(encoding="utf-8-sig")
        for site in WORKER_SITE.finditer(text):
            if path not in loaders:
                line = text.count("\n", 0, site.start()) + 1
                problems.append(
                    Diagnostic(
                        "undeclared worker",
                        f"{path}:{line}",
                        "This module starts a dedicated worker that no census [[worker]] "
                        "declares. Declare its script, source and deployed file.",
                        "P6",
                    )
                )
    records: list[dict[str, object]] = []
    for entry in declared:
        loader_text = (
            (root / entry["loader"]).read_text(encoding="utf-8-sig")
            if entry["loader"] in membership.files
            else ""
        )
        script_line = _line_of(loader_text, entry["script"])
        missing = [
            name
            for name in ("loader", "source", "deployed")
            if entry[name] not in membership.files
        ]
        if script_line is None:
            missing.append("script literal")
        for name in missing:
            problems.append(
                Diagnostic(
                    "missing worker input",
                    entry["loader"],
                    f"Declared worker {entry['script']} lost its {name}.",
                    entry["review"],
                )
            )
        records.append({**entry, "line": script_line, "complete": not missing})
    return records, problems


def _embedded(path: str, text: str) -> list[tuple[str, int]]:
    """Resolve page-script includes in one Rust source, relative to the file or its crate."""
    found: list[tuple[str, int]] = []
    for match in EMBEDDED_TEXT.finditer(text):
        target = match["path"]
        if not target.endswith(PAGE_SCRIPT_KINDS):
            continue
        if match["manifest"]:
            crate = (
                path.split("/src/", 1)[0]
                if "/src/" in path
                else posixpath.dirname(path)
            )
            resolved = posixpath.normpath(crate + "/" + target.lstrip("/"))
        else:
            resolved = posixpath.normpath(
                posixpath.join(posixpath.dirname(path), target)
            )
        found.append((resolved, text.count("\n", 0, match.start()) + 1))
    return found


def injected_scripts(
    root: Path, membership: Membership, declarations: Mapping[str, object]
) -> tuple[list[dict[str, object]], list[Diagnostic]]:
    """Compare page scripts embedded by native code with the reviewed injected-script list."""
    declared = {entry["script"]: entry for entry in _entries(declarations, "injected")}
    observed: dict[str, tuple[str, int]] = {}
    for path in sorted(membership.files):
        if path.endswith(".rs"):
            text = (root / path).read_text(encoding="utf-8-sig", errors="replace")
            for target, line in _embedded(path, text):
                observed.setdefault(target, (path, line))
    problems = [
        Diagnostic(
            "undeclared injected script",
            f"{embedder}:{line}",
            f"Native code embeds {target} into a page or guest. Declare it as [[injected]] "
            "with its embedder and review phase.",
            "P10",
        )
        for target, (embedder, line) in sorted(observed.items())
        if target not in declared
    ]
    records: list[dict[str, object]] = []
    for script, entry in sorted(declared.items()):
        seen = observed.get(script)
        if (
            script not in membership.files
            or seen is None
            or seen[0] != entry["embedder"]
        ):
            problems.append(
                Diagnostic(
                    "missing injected script",
                    script,
                    f"The declared script is not embedded by {entry['embedder']} "
                    "or is no longer in the repository.",
                    entry["review"],
                )
            )
        records.append(
            {**entry, "line": seen[1] if seen else None, "complete": seen is not None}
        )
    return records, problems


def resource_inputs(
    root: Path, membership: Membership, declarations: Mapping[str, object]
) -> tuple[list[dict[str, object]], list[Diagnostic]]:
    """Follow each declared runtime byte input from its authored copy to its first read."""
    records: list[dict[str, object]] = []
    problems: list[Diagnostic] = []
    for entry in _entries(declarations, "resource"):
        gaps: list[str] = []
        for name in ("deployed", "source", "consumer", "first_use"):
            if entry[name] not in membership.files:
                gaps.append(f"{name} {entry[name]} is not in the repository")
        if (
            not gaps
            and membership.blobs[entry["deployed"]] != membership.blobs[entry["source"]]
        ):
            gaps.append("deployed bytes differ from the authored copy")
        consumer = (
            (root / entry["consumer"]).read_text(encoding="utf-8-sig")
            if entry["consumer"] in membership.files
            else ""
        )
        request = _line_of(consumer, f"'{entry['literal']}'")
        deployed_consumer = (
            "Sugar/web/"
            + entry["consumer"].removeprefix("Sugar/frontend/").removesuffix(".ts")
            + ".js"
        )
        resolved = posixpath.normpath(
            posixpath.join(posixpath.dirname(deployed_consumer), entry["literal"])
        )
        if request is None:
            gaps.append("the consumer no longer requests this literal")
        elif resolved != entry["deployed"]:
            gaps.append(f"the literal resolves to {resolved}")
        reader = (
            (root / entry["first_use"]).read_text(encoding="utf-8-sig")
            if entry["first_use"] in membership.files
            else ""
        )
        first = _line_of(reader, entry["first_use_expression"])
        if first is None:
            gaps.append("the first read no longer uses this input")
        problems.extend(
            Diagnostic("broken resource chain", entry["deployed"], gap, entry["review"])
            for gap in gaps
        )
        records.append(
            {
                **entry,
                "request_line": request,
                "first_use_line": first,
                "complete": not gaps,
            }
        )
    return records, problems
