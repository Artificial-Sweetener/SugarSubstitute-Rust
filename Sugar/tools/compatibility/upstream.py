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

from tools.compatibility.inventory import (
    NATIVE_CONTROL_PATTERNS,
    SCRIPT_SUFFIXES,
    SUPPORT,
)
from tools.compatibility.upstream_core import python_definitions

# Scope common property names to LiteGraph's group implementation in the installed source map.
GROUP_SOURCE_FIELDS = {
    "LGraphGroup.title": re.compile(r"\bthis\.title\b|^\s*(?:get|set)\s+title\s*\("),
    **{
        f"LGraphGroup.{field}": re.compile(
            rf"^\s*(?:readonly\s+)?_{field}\s*[:=]|^\s*(?:get|set)\s+{field}\s*\("
        )
        for field in ("pos", "size")
    },
    "LGraphGroup._bounding": re.compile(r"^\s*(?:readonly\s+)?_bounding\s*[:=]"),
}


SCOPED_SOURCE_FIELDS = {
    "LGraphNode.showAdvanced": (
        "/litegraph/src/LGraphNode.ts",
        re.compile(r"^\s*(?:(?:get|set)\s+showAdvanced\(|showAdvanced\??:)"),
    ),
    "LGraphNode.isWidgetVisible": (
        "/litegraph/src/LGraphNode.ts",
        re.compile(r"^\s*isWidgetVisible\("),
    ),
    "DOMWidget.isVisible": (
        "/src/scripts/domWidget.ts",
        re.compile(r"^\s*isVisible\(\):\s*boolean\s*\{"),
    ),
    **{
        f"VueRuntime.{field}": (
            "/@vue/runtime-core/dist/runtime-core.esm-bundler.js",
            re.compile(pattern),
        )
        for field, pattern in {
            "component": r"\b(?:initialVNode|vnode)\.component\s*=",
            "props": r"\binstance\.props\s*=",
            "emit": r"\binstance\.emit\s*=\s*emit\.bind\(",
            "proxy": r"\binstance\.proxy\s*=\s*new Proxy\(",
            "$watch": r"^\s*\$watch:.*\binstanceWatch\b",
        }.items()
    },
    "LGraphNodeVue.nodeData": (
        "/vueNodes/components/LGraphNode.vue",
        re.compile(r"^\s*(?:readonly\s+)?nodeData\??:\s*\w+"),
    ),
    "LGraphNode serialize widgets_values": (
        "/litegraph/src/LGraphNode.ts",
        re.compile(
            r"\b\w+\.widgets_values(?:\[\w+\])?\s*=|\breturn\s*\{\s*widgets_values:"
        ),
    ),
    "LGraphNode restore widgets_values": (
        "/litegraph/src/LGraphNode.ts",
        re.compile(
            r"\bwidget\.value\s*=\s*info\.widgets_values|Array\.from\(info\.widgets_values\b|^\s*info\.widgets_values_named\s*\?\?"
        ),
    ),
    "LGraph.asSerialisable definitions.subgraphs": (
        "/litegraph/src/LGraph.ts",
        re.compile(r"\b\w+\.definitions\s*=\s*\{\s*subgraphs\b"),
    ),
    "LGraph.configure definitions.subgraphs": (
        "/litegraph/src/LGraph.ts",
        re.compile(r"\b\w+\.definitions\??\.subgraphs\b"),
    ),
    "BaseWidget.value": (
        "/litegraph/src/widgets/BaseWidget.ts",
        re.compile(r"^\s*[a-zA-Z].*\bthis\.value\b"),
    ),
    "BaseWidget.options": (
        "/litegraph/src/widgets/BaseWidget.ts",
        re.compile(r"^\s*[a-zA-Z].*\bwidget\.options\b"),
    ),
    "WidgetInputNumber.widget": (
        "/vueNodes/widgets/components/WidgetInputNumber.vue",
        re.compile(r"\bprops\.widget\b"),
    ),
    "WidgetSelectDefault.options": (
        "/vueNodes/widgets/components/WidgetSelectDefault.vue",
        re.compile(r"\bwidget\.options\b"),
    ),
    **{
        f"NodeSlot.{field}": (
            "/litegraph/src/node/NodeSlot.ts",
            re.compile(rf"\bthis\.{field}\b"),
        )
        for field in ("name", "type", "label")
    },
    **{
        f"SubgraphSlot.{field}": (
            "/litegraph/src/subgraph/SubgraphSlotBase.ts",
            re.compile(rf"\b(?:this|slot)\.{field}\b"),
        )
        for field in ("name", "type")
    },
}


def frontend_names(entry: str) -> set[str]:
    """Resolve literal native selectors, component names, chunk capabilities and host identifiers."""
    category, _, value = entry.partition(" ")
    landmark, _, token = entry.rpartition(" ")
    if landmark == "bundled editor row landmark":
        return set()
    if landmark in NATIVE_CONTROL_PATTERNS:
        # Comfy builds these IDs in two components: the breadcrumb item and its subgraph key.
        if landmark == "host breadcrumb landmark" and token in {
            "subgraph-breadcrumb-item-subgraph-",
            "subgraph-breadcrumb-menu-subgraph-",
        }:
            return {token, token.removesuffix("subgraph-"), "subgraph-"}
        return {token}
    if entry.startswith(("host command object member ", "host command store lookup ")):
        return {entry.rsplit(" ", 1)[-1], "ComfyCommandImpl"}
    if entry.startswith("module, endpoint or setting Comfy."):
        return {entry.removeprefix("module, endpoint or setting ")}
    if entry.startswith("host module export "):
        return {entry.removeprefix("host module export ")}
    if entry.startswith(("host viewport zoom ", "host active viewport singleton ")):
        return {token}
    if entry.startswith("host canvas event coordinate "):
        return {token, "adjustMouseEvent", "processWidgetClick"}
    if entry.startswith("host node drop callback "):
        return {token, "addDropHandler", "adjustMouseEvent", "canvasX", "canvasY"}
    if entry == "host node connection observer onConnectionsChange":
        return {token, "disconnectInput"}
    if entry in {
        "host application graph fallback graph",
        "host checked application graph graph",
    }:
        return {"rootGraph", "setGraph", "openSubgraph"}
    if entry == "host application canvas record canvas":
        return {"canvasEl", "LGraphCanvas"}
    if entry == "host editor graph identity displayed graph against root":
        return {"setGraph", "openSubgraph"}
    if entry == "host extension registry extensionManager":
        return {"extensionManager"}
    if entry in {
        "host workflow registry workflow",
        "host selected workflow activeWorkflow",
    }:
        return {entry.rsplit(" ", 1)[-1], "useWorkflowStore"}
    if entry.startswith(("native function consumer ", "host runtime function ")):
        symbol = entry.rsplit(" ", 1)[-1]
        # Vue provides h and render. Comfy's sources define its own two private functions.
        return (
            {symbol}
            if symbol in {"extractVueNodeData", "requestSlotLayoutSyncForAllNodes"}
            else set()
        )
    if entry.startswith("native component consumer "):
        return {entry.removeprefix("native component consumer ")}
    if entry.startswith("host prototype member "):
        constructor, member = entry.removeprefix("host prototype member ").split(".", 1)
        return {constructor, member}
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
    if entry.startswith("host socket link field "):
        field = entry.rsplit(" ", 1)[-1]
        return {field, "getInputLink" if field == "link" else "getOutputNodes"}
    if entry in {
        "host node execution mode mode",
        "backend native node execution mode mode",
    }:
        return {"LGraphEventMode"}
    if entry.startswith("typed host member ComfyGroup."):
        field = entry.rsplit(".", 1)[-1]
        scoped = f"LGraphGroup.{field}"
        if scoped in GROUP_SOURCE_FIELDS:
            return {field, scoped}
    if landmark in {
        "host Vue mounted VNode",
        "host Vue mounted props",
        "host Vue field emitter",
        "host Vue field observer",
    }:
        return {f"VueRuntime.{token}"}
    if landmark == "host Vue card data":
        return {"LGraphNodeVue.nodeData"}
    if landmark in {"host node advanced state", "host node visibility predicate"}:
        return {f"LGraphNode.{token}"}
    if landmark == "host widget visibility predicate":
        return {"DOMWidget.isVisible"}
    if landmark == "host widget current text":
        return {"BaseWidget.value"}
    if landmark == "host widget option record":
        return {"BaseWidget.options", "WidgetSelectDefault.options"}
    if landmark == "host Vue field widget prop":
        return {"WidgetInputNumber.widget"}
    if landmark == "host socket display label":
        return {f"NodeSlot.{token}"}
    if landmark == "host subgraph port field":
        return {f"SubgraphSlot.{token}"}
    if entry == "host socket data type type":
        return {"NodeSlot.type"}
    if entry == "host group title field title":
        return {"LGraphGroup.title"}
    if entry == "host node owning graph graph":
        return {"LGraphNode.graph"}
    if entry in {
        "host serialized widget values widgets_values",
        "backend serialized widget values widgets_values",
    }:
        return {
            "LGraphNode serialize widgets_values",
            "LGraphNode restore widgets_values",
        }
    if entry in {
        "host serialized workflow collection subgraphs",
        "backend serialized workflow collection definitions.subgraphs",
    }:
        return {
            "LGraph.asSerialisable definitions.subgraphs",
            "LGraph.configure definitions.subgraphs",
        }
    if entry == "host graph extra field extra":
        # The native field and its accessors share this type in the shipped LiteGraph source.
        return {"LGraphExtra"}
    if entry == "host node flags flags":
        return {"flags", "collapse"}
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
    for prefix in (
        "host selector or token ",
        "native selector consumer ",
        "host control landmark ",
        "host palette class ",
        "host graph container landmark ",
    ):
        if not entry.startswith(prefix):
            continue
        value = entry.removeprefix(prefix)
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
            "host type removal ",
            "host node factory ",
            "host terminal feed method ",
            "host graph drawing element ",
            "host collapsed layout width ",
            "host clipboard deserializer ",
            "host canvas selection ",
            "host canvas final menu ",
            "host layout source symbol ",
            "dynamic member ",
            "native component ",
            "host private member ",
            "host node landmark ",
            "host node attachment ",
            "host node root graph ",
            "host subgraph predicate ",
            "host widget change hook ",
            "host previous widget value ",
            "host slot position ",
            "host API event dispatcher ",
            "host workflow persistence hook ",
            "host node identity ",
            "host link endpoint ",
            "host graph hook ",
            "host graph redraw ",
            "host graph history ",
            "host graph topology probe ",
            "host graph topology method ",
            "host graph observation slot ",
            "host editor canvas ",
            "host canvas graph transition ",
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


def source_symbols(
    directory: Path, wanted: set[str], anchors: set[str]
) -> tuple[dict[str, list[str]], dict[str, FrontendDefinition]]:
    """Find referring frontend sources in the exact installed release's source maps."""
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
                lines.update(
                    {symbol: scoped[symbol] for symbol in matched & scoped.keys()}
                )
                definitions[name] = {
                    "sha256": hashlib.sha256(source.encode()).hexdigest(),
                    "anchors": ", ".join(sorted(matched)),
                    "lines": dict(sorted(lines.items())),
                }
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
    symbols, definitions = source_symbols(frontend_root, set(consumers), anchors)
    module_sources, module_files = installed_module_exports(
        frontend_root, set(consumers)
    )
    symbols.update(module_sources)
    definitions.update(module_files)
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
