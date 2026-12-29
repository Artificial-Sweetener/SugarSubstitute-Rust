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
"""Name the frontend source members each SugarCubes host dependency resolves to."""

from __future__ import annotations

import re

from tools.compatibility.inventory import (
    NATIVE_CONTROL_PATTERNS,
)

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
        # Vue provides h and render. Comfy's sources define its own private functions.
        return {symbol} & {
            "extractVueNodeData",
            "requestSlotLayoutSyncForAllNodes",
            "showNodeOptions",
        }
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
            "host graph root graph ",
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
            "host canvas history callback ",
            "host history callback ",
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
