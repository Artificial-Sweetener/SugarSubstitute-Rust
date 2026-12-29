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
from collections.abc import Iterator
from pathlib import Path
from typing import Literal, NotRequired, TypedDict

from tools.compatibility.inventory import (
    NATIVE_CONTROL_PATTERNS,
    SCRIPT_SUFFIXES,
    SUPPORT,
)
from tools.compatibility.upstream_core import python_definitions
from tools.compatibility.upstream_names import (
    GROUP_SOURCE_FIELDS,
    SCOPED_SOURCE_FIELDS,
    frontend_names,
)


class FrontendDefinition(TypedDict):
    """Locate dependencies in the original mapped files or installed assets."""

    sha256: str
    anchors: str
    lines: dict[str, list[int]]


class FrontendInventory(TypedDict):
    """Pair symbol locations with the definitions in the same representation."""

    frontend: dict[str, list[str]]
    definitions: dict[str, FrontendDefinition]


class UpstreamInventory(FrontendInventory):
    """Retain deployed locations for comparisons with hosts that omit source maps."""

    frontendMode: Literal["mapped", "bundled"]
    bundled: NotRequired[FrontendInventory]
    consumers: dict[str, list[str]]
    core: dict[str, str]
    coreDefinitions: dict[str, dict[str, object]]


def node_attachment_lines(source_name: str, source: str) -> list[int]:
    """Locate the node owner slot and its native attach/detach writes in the shipped engine."""
    module = Path(source_name).stem
    if module == "LGraphNode":
        pattern = r"^\s*(?:(?:public|protected|private|override|readonly|accessor)\s+)*(?:(?:get|set)\s+graph\s*\(|graph[?!]?\s*(?::[^=()]+)?=\s*(?:null|undefined)\b)"
    elif module == "LGraph":
        pattern = r"\bnode\.graph\s*=(?!=)"
    else:
        return []
    field = re.compile(pattern)
    return [n for n, line in enumerate(source.splitlines(), 1) if field.search(line)]


def frontend_files(directory: Path, *, bundled: bool) -> Iterator[tuple[str, str]]:
    """Read the installed distribution without substituting an upstream checkout."""
    if bundled:
        html = (directory / "index.html").read_text(encoding="utf-8")
        entries = re.findall(
            r"""<script\b[^>]*\bsrc=["'](?:\./|/)?(assets/[\w.-]+\.js)["']""", html
        )
        if not entries or not all((directory / name).is_file() for name in entries):
            raise ValueError("Missing installed frontend entry module")
        for file in sorted((directory / "assets").rglob("*")):
            if file.suffix in {".js", ".css"} and file.is_file():
                text = file.read_text(encoding="utf-8-sig")
                name = file.relative_to(directory).as_posix()
                if name in entries and not text.strip():
                    raise ValueError("Empty installed frontend entry module")
                yield name, text
        return
    mappings = sorted(directory.glob("**/*.js.map")) + sorted(
        directory.glob("**/*.css.map")
    )
    for mapping in mappings:
        document = json.loads(mapping.read_bytes())
        for name, source in zip(
            document.get("sources", []), document.get("sourcesContent", [])
        ):
            if not source:
                continue
            yield name, source


def source_symbols(
    directory: Path, wanted: set[str], anchors: set[str], *, bundled: bool = False
) -> tuple[dict[str, list[str]], dict[str, FrontendDefinition]]:
    """Index the installed assets or the original files embedded in their maps."""
    found: dict[str, set[str]] = defaultdict(set)
    definitions: dict[str, FrontendDefinition] = {}
    seen: set[tuple[str, int]] = set()
    dotted = {word for word in wanted if word.startswith("Comfy.")}
    literals = re.compile(r"""(["'\x60])(Comfy(?:\.[\w$-]+)+\.?)\1""")

    def symbols_in(text: str, targets: set[str]) -> set[str]:
        words = targets.intersection(re.findall(r"[\w$-]+", text))
        if dotted and "Comfy." in text:
            words.update(
                targets.intersection(match[2] for match in literals.finditer(text))
            )
        return words

    for name, source in frontend_files(directory, bundled=bundled):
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
        terms = symbols_in(text, wanted - SCOPED_SOURCE_FIELDS.keys())
        scoped: dict[str, list[int]] = {}
        for symbol in wanted & SCOPED_SOURCE_FIELDS.keys():
            suffix, field = SCOPED_SOURCE_FIELDS[symbol]
            if name.endswith(suffix):
                scoped[symbol] = [
                    number
                    for number, line in enumerate(source.splitlines(), 1)
                    if field.search(line)
                ]
        if "LGraphNode.graph" in wanted:
            scoped["LGraphNode.graph"] = node_attachment_lines(name, text)
        if Path(name).stem == "LGraphGroup":
            for symbol in wanted & GROUP_SOURCE_FIELDS.keys():
                pattern = GROUP_SOURCE_FIELDS[symbol]
                scoped[symbol] = [
                    number
                    for number, line in enumerate(text.splitlines(), 1)
                    if pattern.search(line)
                ]
        terms.update(symbol for symbol, numbers in scoped.items() if numbers)
        for word in terms:
            found[word].add(name)
        matched = terms & anchors
        if matched:
            lines: dict[str, list[int]] = defaultdict(list)
            for number, line in enumerate(text.splitlines(), 1):
                for symbol in symbols_in(line, matched):
                    lines[symbol].append(number)
            lines.update({symbol: scoped[symbol] for symbol in matched & scoped.keys()})
            definitions[name] = {
                "sha256": hashlib.sha256(source.encode()).hexdigest(),
                "anchors": ", ".join(sorted(matched)),
                "lines": dict(sorted(lines.items())),
            }
    if not seen or (bundled and any("#" not in s for s in anchors) and not definitions):
        raise ValueError("No usable installed frontend sources")
    return {key: sorted(paths) for key, paths in sorted(found.items())}, definitions


def installed_module_exports(
    directory: Path, symbols: set[str]
) -> tuple[dict[str, list[str]], dict[str, FrontendDefinition]]:
    """Locate consumed exports in the ES modules served at the extension's actual import URLs."""
    bindings: dict[str, set[str]] = defaultdict(set)
    for symbol in symbols:
        module, separator, name = symbol.partition("#")
        if separator and re.fullmatch(r"/scripts/(?:[\w.-]+/)*[\w.-]+\.js", module):
            bindings[module.lstrip("/")].add(name)
    references: dict[str, list[str]] = {}
    definitions: dict[str, FrontendDefinition] = {}
    for path, names in bindings.items():
        source = (directory / path).resolve()
        if not source.is_relative_to(directory.resolve()) or not source.is_file():
            continue
        content = source.read_bytes()
        lines: dict[str, list[int]] = defaultdict(list)
        for number, line in enumerate(content.decode("utf-8-sig").splitlines(), 1):
            for name in names.intersection(re.findall(r"[\w$]+", line)):
                lines[f"/{path}#{name}"].append(number)
        if "*" in names:
            lines[f"/{path}#*"] = [1]
        for symbol in lines:
            references[symbol] = [path]
        definitions[path] = {
            "sha256": hashlib.sha256(content).hexdigest(),
            "anchors": ", ".join(f"/{path}#{name}" for name in sorted(names)),
            "lines": dict(sorted(lines.items())),
        }
    return references, definitions


def frontend_consumers(
    entries: dict[str, list[str]],
) -> tuple[dict[str, set[str]], set[str]]:
    """Map native frontend symbols in every authored browser source to their callers."""
    consumers: dict[str, set[str]] = defaultdict(set)
    anchors: set[str] = set()
    for path, values in entries.items():
        if Path(path).suffix not in SCRIPT_SUFFIXES | {".css", ".html"}:
            values = [
                entry
                for entry in values
                if path.endswith(".py")
                and entry
                in {
                    "backend serialized workflow collection definitions.subgraphs",
                    "backend serialized widget values widgets_values",
                }
            ]
        for entry in values:
            for symbol in frontend_names(entry):
                consumers[symbol].add(path)
                if (
                    (
                        entry.startswith(
                            (
                                "module, endpoint or setting Comfy.",
                                "host private member ",
                                "host Vue mount landmark ",
                                "host node landmark ",
                                "host node flags ",
                                "host canvas event coordinate ",
                                "host viewport zoom ",
                                "host active viewport singleton ",
                                "host node drop callback ",
                                "host node connection observer ",
                                "host application graph fallback ",
                                "host checked application graph ",
                                "host control landmark ",
                                "host palette class ",
                                "native component ",
                                "host type removal ",
                                "host node factory ",
                                "host terminal feed method ",
                                "host graph drawing element ",
                                "host collapsed layout width ",
                                "host clipboard deserializer ",
                                "host canvas selection ",
                                "host canvas final menu ",
                                "host layout source symbol ",
                                "bundle discovery ",
                                "host runtime function ",
                                "native function consumer ",
                                "host selector or token ",
                                "CSS custom property ",
                            )
                        )
                        and len(symbol) >= 6
                    )
                    or symbol in SCOPED_SOURCE_FIELDS
                    or symbol in GROUP_SOURCE_FIELDS
                    or entry.rpartition(" ")[0] in NATIVE_CONTROL_PATTERNS
                    or entry
                    in {
                        "host group title field title",
                        "host socket data type type",
                        "host node owning graph graph",
                        "host graph extra field extra",
                        "host node execution mode mode",
                        "backend native node execution mode mode",
                    }
                    or (
                        entry == "host application canvas record canvas"
                        and symbol == "canvasEl"
                    )
                    or symbol == "ComfyCommandImpl"
                    or entry
                    in {
                        "host link endpoint origin_id",
                        "host link endpoint target_id",
                        "host link endpoint origin_slot",
                        "host link endpoint target_slot",
                        "host node root graph rootGraph",
                        "host graph root graph rootGraph",
                        "host graph history beforeChange",
                        "host graph history afterChange",
                        "host subgraph predicate isSubgraphNode",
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
                    or entry
                    in {
                        "host editor graph identity displayed graph against root",
                        "host canvas graph transition setGraph",
                        "host canvas graph transition openSubgraph",
                    }
                    or (
                        entry.startswith("host socket link field ")
                        and symbol in {"getInputLink", "getOutputNodes"}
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
                    or entry.startswith(
                        (
                            "host settings operation ",
                            "host slot position ",
                            "host API event dispatcher ",
                            "host workflow persistence hook ",
                        )
                    )
                    or (
                        entry == "host UI registry settings"
                        and symbol == "ComfySettingsDialog"
                    )
                ):
                    anchors.add(symbol)
    return consumers, anchors


def installed_frontend_root(python: Path) -> Path:
    """Locate the static frontend actually served by the qualification interpreter."""
    package = subprocess.check_output(
        [
            str(python),
            "-c",
            "import importlib.util as u; print(u.find_spec('comfyui_frontend_package').submodule_search_locations[0])",
        ],
        text=True,
    ).strip()
    return Path(package) / "static"


def record_dependencies(
    checkout: Path, python: Path, output: Path, frontend_root: Path | None = None
) -> None:
    """Retain upstream definitions alongside runtime evidence for source-level diagnosis."""
    entries = json.loads(
        (SUPPORT / "host-dependencies.json").read_text(encoding="utf-8")
    )
    frontend_root = frontend_root or installed_frontend_root(python)
    consumers, anchors = frontend_consumers(entries)
    has_maps = any(frontend_root.rglob("*.js.map"))
    bundle_symbols, bundle_files = source_symbols(
        frontend_root, set(consumers), anchors, bundled=True
    )
    module_sources, module_files = installed_module_exports(
        frontend_root, set(consumers)
    )
    bundle_symbols.update(module_sources)
    bundle_files.update(module_files)
    if has_maps:
        symbols, definitions = source_symbols(frontend_root, set(consumers), anchors)
        symbols.update(module_sources)
        definitions.update(module_files)
    else:
        symbols, definitions = bundle_symbols, bundle_files
    signatures, core_definitions = python_definitions(checkout, entries)
    result: UpstreamInventory = {
        "frontendMode": "mapped" if has_maps else "bundled",
        "frontend": symbols,
        "definitions": definitions,
        "consumers": {key: sorted(paths) for key, paths in consumers.items()},
        "core": signatures,
        "coreDefinitions": core_definitions,
    }
    if has_maps:
        result["bundled"] = {"frontend": bundle_symbols, "definitions": bundle_files}
    (output / "upstream.json").write_text(
        json.dumps(result, indent=2), encoding="utf-8"
    )
