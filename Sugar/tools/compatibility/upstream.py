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
"""Locate SugarCubes' upstream dependencies in a shipped ComfyUI core and frontend."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path
from typing import TypedDict

from tools.compatibility.inventory import SCRIPT_SUFFIXES, SUPPORT
from tools.compatibility.upstream_core import python_definitions


def frontend_names(entry: str) -> set[str]:
    """Resolve literal native selectors, component names, chunk capabilities and host identifiers."""
    category, _, value = entry.partition(" ")
    if entry == "host extension registry extensionManager":
        return {"extensionManager"}
    if entry in {
        "host workflow registry workflow",
        "host selected workflow activeWorkflow",
    }:
        return {entry.rsplit(" ", 1)[-1], "useWorkflowStore"}
    if entry.startswith("native component consumer "):
        return {entry.removeprefix("native component consumer ")}
    if entry.startswith("native CSS consumer "):
        return {entry.removeprefix("native CSS consumer ")}
    if entry.startswith("CSS custom property "):
        return {entry.removeprefix("CSS custom property ")}
    if entry.startswith("register host extension "):
        return {"registerExtension"}
    if entry.startswith(("registered extension hook ", "registered extension field ")):
        field = entry.rsplit(".", 1)[-1]
        return (
            {"registerExtension"} if field == "name" else {"registerExtension", field}
        )
    if entry.startswith("host settings operation "):
        return {entry.removeprefix("host settings operation ")}
    if entry.startswith("host node position "):
        return {entry.rsplit(" ", 1)[-1], "setPos"}
    if entry.startswith("host node size "):
        return {entry.rsplit(" ", 1)[-1], "setSize"}
    if entry.startswith("host widget flag "):
        return {entry.rsplit(" ", 1)[-1], "isWidgetVisible"}
    if entry.startswith("host node class "):
        return {entry.rsplit(" ", 1)[-1], "registerNodeType"}
    if entry == "host widget identity name":
        return {"name", "addCustomWidget"}
    if entry == "host node widget list widgets":
        return {"widgets", "addCustomWidget"}
    if entry == "host UI registry settings":
        return {"settings", "ComfySettingsDialog"}
    if entry.startswith("host selector or token "):
        value = entry.removeprefix("host selector or token ")
        if value.startswith("["):
            match = re.fullmatch(r'\[data-testid=["\']([\w.-]+)["\']\]', value)
            return {match[1]} if match else set()
        return {value.lstrip(".#")}
    if entry.startswith(("host member ", "host adapter member ", "typed host member ")):
        match = re.search(r"(?:\.|\?\.)([A-Za-z_$][\w$]*)$", entry)
        return {match[1]} if match else set()
    if entry.startswith("host Vue mount landmark "):
        return {entry.removeprefix("host Vue mount landmark ").strip("[]")}
    if entry.startswith(
        (
            "dynamic member ",
            "native component ",
            "host private member ",
            "host node landmark ",
            "host node attachment ",
            "host widget change hook ",
            "host previous widget value ",
            "host node identity ",
            "host link endpoint ",
            "host graph hook ",
            "host editor canvas ",
        )
    ):
        return {entry.rsplit(" ", 1)[-1]}
    if entry.startswith("bundle discovery "):
        name = entry.removeprefix("bundle discovery ").strip("'\u0022")
        return {name} if name.isidentifier() else set()
    if category == "DOM":
        match = re.fullmatch(r'lookup ["\']([\w-]+)["\']', value)
        return {match[1]} if match else set()
    return set()


class FrontendDefinition(TypedDict):
    """Index reviewed dependencies at the original lines shipped in a frontend source map."""

    sha256: str
    anchors: str
    lines: dict[str, list[int]]


def source_symbols(
    directory: Path, wanted: set[str], anchors: set[str]
) -> tuple[dict[str, list[str]], dict[str, FrontendDefinition]]:
    """Find referring frontend sources in the exact installed release's source maps."""
    found: dict[str, set[str]] = defaultdict(set)
    definitions: dict[str, FrontendDefinition] = {}
    seen: set[tuple[str, int]] = set()
    mappings = sorted(directory.glob("**/*.js.map")) + sorted(
        directory.glob("**/*.css.map")
    )
    if not mappings:
        raise ValueError("The installed frontend has no source maps")
    for mapping in mappings:
        document = json.loads(mapping.read_bytes())
        for name, source in zip(
            document.get("sources", []), document.get("sourcesContent", [])
        ):
            if not source:
                continue
            if "node_modules/" in name:
                package_path = name.rsplit("node_modules/", 1)[-1]
                if not package_path.startswith(
                    (
                        "@comfyorg/",
                        "@vue/",
                        "vue/",
                        "pinia/",
                        "primevue/",
                        "@primevue/",
                        "reka-ui/",
                        "@primeuix/",
                    )
                ):
                    continue
                name = "node_modules/" + package_path
            key = (name, hash(source))
            if key in seen:
                continue
            seen.add(key)
            # The interpolation delimiter ends a literal prefix such as node-header-.
            text = source.replace("${", " {")
            terms = wanted.intersection(re.findall(r"[\w$-]+", text))
            for word in terms:
                found[word].add(name)
            matched = terms & anchors
            if matched:
                lines: dict[str, list[int]] = defaultdict(list)
                for number, line in enumerate(text.splitlines(), 1):
                    for symbol in matched.intersection(re.findall(r"[\w$-]+", line)):
                        lines[symbol].append(number)
                definitions[name] = {
                    "sha256": hashlib.sha256(source.encode()).hexdigest(),
                    "anchors": ", ".join(sorted(matched)),
                    "lines": dict(sorted(lines.items())),
                }
    return {key: sorted(paths) for key, paths in sorted(found.items())}, definitions


def frontend_consumers(
    entries: dict[str, list[str]],
) -> tuple[dict[str, set[str]], set[str]]:
    """Map native frontend symbols in every authored browser source to their callers."""
    consumers: dict[str, set[str]] = defaultdict(set)
    anchors: set[str] = set()
    for path, values in entries.items():
        if Path(path).suffix not in SCRIPT_SUFFIXES | {".css", ".html"}:
            continue
        for entry in values:
            for symbol in frontend_names(entry):
                consumers[symbol].add(path)
                if (
                    (
                        entry.startswith(
                            (
                                "host private member ",
                                "host Vue mount landmark ",
                                "host node landmark ",
                                "native component ",
                                "bundle discovery ",
                                "host selector or token ",
                                "CSS custom property ",
                            )
                        )
                        and len(symbol) >= 6
                    )
                    or entry
                    in {
                        "host link endpoint origin_id",
                        "host link endpoint target_id",
                    }
                    or (
                        entry
                        in {
                            "host node widget list widgets",
                            "host widget identity name",
                        }
                        and symbol == "addCustomWidget"
                    )
                    or (
                        entry.startswith("host node class ")
                        and symbol == "registerNodeType"
                    )
                    or (
                        entry.startswith("host widget flag ")
                        and symbol == "isWidgetVisible"
                    )
                    or (entry.startswith("host node position ") and symbol == "setPos")
                    or (entry.startswith("host node size ") and symbol == "setSize")
                    or (
                        entry.startswith(
                            (
                                "register host extension ",
                                "registered extension hook ",
                                "registered extension field ",
                            )
                        )
                        and symbol == "registerExtension"
                    )
                    or (
                        entry == "host extension registry extensionManager"
                        and symbol == "extensionManager"
                    )
                    or (
                        entry
                        in {
                            "host workflow registry workflow",
                            "host selected workflow activeWorkflow",
                        }
                        and symbol == "useWorkflowStore"
                    )
                    or entry.startswith("host settings operation ")
                    or (
                        entry == "host UI registry settings"
                        and symbol == "ComfySettingsDialog"
                    )
                ):
                    anchors.add(symbol)
    return consumers, anchors


def record_dependencies(checkout: Path, python: Path, output: Path) -> None:
    """Retain upstream definitions alongside runtime evidence for source-level diagnosis."""
    entries = json.loads(
        (SUPPORT / "host-dependencies.json").read_text(encoding="utf-8")
    )
    package = subprocess.check_output(
        [
            str(python),
            "-c",
            "import importlib.util as u; print(u.find_spec('comfyui_frontend_package').submodule_search_locations[0])",
        ],
        text=True,
    ).strip()
    consumers, anchors = frontend_consumers(entries)
    symbols, definitions = source_symbols(
        Path(package) / "static", set(consumers), anchors
    )
    signatures, core_definitions = python_definitions(checkout, entries)
    result = {
        "frontend": symbols,
        "definitions": definitions,
        "consumers": {key: sorted(paths) for key, paths in consumers.items()},
        "core": signatures,
        "coreDefinitions": core_definitions,
    }
    (output / "upstream.json").write_text(
        json.dumps(result, indent=2), encoding="utf-8"
    )
