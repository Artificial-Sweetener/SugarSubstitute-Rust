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
"""Describe the documented Comfy entry point and the operation SugarCubes performs on it."""

import tomllib
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from .observation import Touch

DOCUMENTED_FILE = "documented-api.toml"
_REGISTER = (
    Path(__file__).resolve().parents[2]
    / "tests/comfy_contract/support"
    / DOCUMENTED_FILE
)
_TABLES = {
    "binding": {"export", "source"},
    "call": {"call", "source"},
    "members": {"receiver", "source", "data", "methods"},
}


@dataclass(frozen=True, slots=True)
class DocumentedApi:
    """The bindings, calls and members Comfy's documentation publishes for extensions.

    Each operation on a documented binding is inventoried separately.
    """

    bindings: Mapping[str, str]
    calls: Mapping[str, str]
    data: Mapping[str, frozenset[str]]
    methods: Mapping[str, frozenset[str]]
    sources: Mapping[str, str]

    def binding(self, entry: Touch) -> tuple[str, str] | None:
        """Identify the exact public binding, including the module string of its declaration."""
        if entry.kind == "host module export":
            binding = entry.assumption
        elif entry.kind == "module, endpoint or setting":
            binding = entry.native_dependency.removeprefix("host module export ")
            if (
                entry.native_dependency == binding
                or binding.partition("#")[0] != entry.assumption
            ):
                return None
        else:
            return None
        url = self.bindings.get(binding)
        return (binding, url) if url else None

    def call(self, entry: Touch) -> str | None:
        """Verify a direct invocation on the documented imported API receiver."""
        return None if entry.native_dependency else self.calls.get(entry.public_call)

    def reads(self, entry: Touch) -> bool:
        """Accept a plain read of documented data, subject to any more specific operation."""
        receiver, _, member = entry.plain_read.partition(".")
        return not entry.native_dependency and member in self.data.get(receiver, ())

    def excuses(self, entry: Touch) -> str | None:
        """Name the entry that lets an observation stand without an owner."""
        if found := self.binding(entry):
            return f"binding {found[0]}"
        if self.call(entry):
            return f"call {entry.public_call}"
        return f"data {entry.plain_read}" if self.reads(entry) else None

    def member_source(self, receiver: str, member: str) -> str | None:
        """Return where a receiver's member is documented, as data or as a method."""
        if member in self.data.get(receiver, ()) or member in self.methods.get(
            receiver, ()
        ):
            return self.sources[receiver]
        return None


def load_documented(text: str) -> DocumentedApi:
    """Read the register, refusing a record that names no published source."""
    document = tomllib.loads(text)
    if document.get("schema") != 1 or set(document) - {"schema", *_TABLES}:
        raise ValueError(f"{DOCUMENTED_FILE}: unsupported schema or table")
    for table, fields in _TABLES.items():
        for record in document.get(table, []):
            if set(record) - fields or not str(record.get("source", "")).startswith(
                "https://"
            ):
                raise ValueError(
                    f"{DOCUMENTED_FILE}: a [[{table}]] record states {sorted(fields)} "
                    f"and an https source: {record}"
                )
    members = document.get("members", [])
    return DocumentedApi(
        {record["export"]: record["source"] for record in document.get("binding", [])},
        {record["call"]: record["source"] for record in document.get("call", [])},
        {record["receiver"]: frozenset(record.get("data", [])) for record in members},
        {
            record["receiver"]: frozenset(record.get("methods", []))
            for record in members
        },
        {record["receiver"]: record["source"] for record in members},
    )


@cache
def documented_api() -> DocumentedApi:
    """Read the register beside the contract tests once."""
    return load_documented(_REGISTER.read_text(encoding="utf-8"))


def documented_import(entry: Touch) -> tuple[str, str] | None:
    """Identify the exact public binding, including the module string of its static declaration."""
    return documented_api().binding(entry)


def documented_read(entry: Touch) -> bool:
    """Accept a plain read of documented data, subject to any more specific native operation."""
    return documented_api().reads(entry)


def documented_call(entry: Touch) -> str | None:
    """Verify a direct invocation on the documented imported API receiver."""
    return documented_api().call(entry)


_FRONTEND_OBJECTS = (
    "https://docs.comfy.org/custom-nodes/js/javascript_objects_and_hijacking"
)


def api_status(entry: Touch) -> str:
    """Distinguish documented callback names from internal data read inside those callbacks."""
    if entry.editor_schema_field:
        return f"SugarCubes editor wire field defined by {entry.editor_schema_field}. The released schema and generated TypeScript declaration identify its owner."
    if entry.kind == "editor page navigation parameter":
        return "SugarCubes editor navigation parameter carried on the Comfy page URL. Native editors can retain the session when Comfy removes the parameters."
    if entry.kind in {"editor page bridge member", "dynamic member"}:
        if entry.assumption == "uxpHost":
            return "Photoshop UXP WebView bridge injected into the Comfy page by the editor."
        if entry.assumption == "sugarcubesPanelHost":
            return "SugarCubes native editor bridge injected into the Comfy page for this navigation."
    if entry.kind == "bundled editor row landmark":
        return "SugarPrompt uses the DOM emitted by its bundled @codemirror/view package. Inspect the version pinned in Sugar/package-lock.json and the measured rows inside the installed Comfy surface."
    if entry.kind == "prompt editor widget element":
        return "SugarPrompt assigns this selector's class or data attribute to a browser element it creates here."
    if entry.kind == "prompt editor widget lookup":
        return f"SugarPrompt queries a widget it creates in {entry.declaration_owner}. The widget element entries identify the emitting lines."
    if entry.kind == "browser canvas operation":
        return "Browser-declared member on a canvas allocated by the extension. Host placement and renderer callbacks are tracked at their own source sites."
    if entry.kind == "editor application member":
        return "The application receiver originates in the Photoshop module. Exercise this field through the editor integration."
    if entry.kind == "host server message sender" and entry.assumption == "send_sync":
        return "Documented server message API. Check the event payload, delivery thread and subscription lifetime at the consuming feature. https://docs.comfy.org/development/comfyui-server/comms_messages"
    if source := documented_call(entry):
        return f"Direct invocation of documented {entry.public_call}. {source}"
    if documented_read(entry):
        return f"Direct read of documented frontend data {entry.plain_read}. {_FRONTEND_OBJECTS}"
    if entry.kind in {
        "product CSS custom property",
        "product CSS property pattern",
        "product theme role",
    }:
        return "SugarCubes presentation property measured on the installed host."
    if entry.kind == "frontend type import":
        return "TypeScript declaration import erased before the extension loads."
    if public := documented_import(entry):
        return f"Documented frontend module binding {public[0]}. {public[1]}"
    if (
        entry.kind in {"host module export", "module, endpoint or setting"}
        and entry.assumption.partition("#")[0] == "/scripts/ui.js"
    ):
        return "Legacy frontend module. The pinned frontend marks scripts/ui.js as deprecated."
    if entry.kind == "register host extension":
        return "Documented registration: https://docs.comfy.org/custom-nodes/js/javascript_hooks"
    field = entry.assumption.rsplit(".", 1)[-1]
    if entry.kind == "registered extension field":
        guide = {
            "commands": "javascript_commands_keybindings",
            "menuCommands": "javascript_topbar_menu",
            "name": "javascript_overview",
        }.get(field)
        if guide:
            return f"Documented extension declaration. https://docs.comfy.org/custom-nodes/js/{guide}"
    if entry.kind == "registered extension hook" and field in {
        "getCanvasMenuItems",
        "getNodeMenuItems",
    }:
        return "Documented context-menu callback. https://docs.comfy.org/custom-nodes/js/context-menu-migration"
    if entry.kind == "registered extension hook" and field in {
        "addCustomNodeDefs",
        "beforeRegisterNodeDef",
        "nodeCreated",
        "loadedGraphNode",
        "setup",
        "beforeConfigureGraph",
        "afterConfigureGraph",
        "registerCustomNodes",
    }:
        return "Documented callback: https://docs.comfy.org/custom-nodes/js/javascript_hooks"
    if entry.kind == "typed host member":
        receiver, _, member = entry.assumption.partition(".")
        if source := documented_api().member_source(receiver, member):
            return f"Documented frontend member name. Check the local operation and host behavior separately. {source}"
    if entry.kind == "node schema member":
        return "Documented V1 node schema member. Inspect the surrounding consumer operation. https://docs.comfy.org/custom-nodes/backend/server_overview"
    if entry.kind == "host prototype member":
        return f"Native prototype dependency. Comfy deprecates replacing prototype methods. {_FRONTEND_OBJECTS}"
    if entry.kind == "host selector or token":
        return "Frontend presentation implementation detail"
    if entry.kind in {
        "host member",
        "typed host member",
        "host adapter member",
        "dynamic attribute",
        "dynamic member",
    }:
        return "Native member or structural assumption. No documented stability guarantee recorded."
    if entry.kind in {
        "host layout source symbol",
        "bundle discovery",
        "native component",
        "native component consumer",
        "host runtime function",
        "native function consumer",
    }:
        return "Private frontend bundle or renderer implementation"
    if entry.kind in {
        "native wire route",
        "host transport",
        "readiness member",
        "module, endpoint or setting",
    }:
        return "Host transport, module or setting. The consumed payload and timing require compatibility checks."
    if entry.kind.endswith("host import"):
        return "Imported ComfyUI implementation. Its local call sites define the required behavior."
    return (
        "Host implementation dependency without a verified public stability guarantee"
    )
