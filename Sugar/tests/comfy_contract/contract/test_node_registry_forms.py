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
"""Pin the host registry forms used by preview, startup, importing and exporting."""

from __future__ import annotations

from collections import UserDict
from types import SimpleNamespace
import sys

import pytest

from sugarcubes.backend.self_update.comfy_start import comfy_registered_nodes
from sugarcubes.execution.spatial_probe_http import _registry
from sugarcubes.exporter import definition_snapshot
from sugarcubes.importer.runtime_definitions import RuntimeNodeDefinitions
from sugarcubes.input_canvas.infrastructure.comfy_mask_loader import load_native_mask
from sugarcubes.input_canvas.infrastructure.input_preview_settings import (
    InputPreviewSettings,
)


def test_loaded_registry_identity_snapshot_and_preview_dictionary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Startup checks live identity, probes take a string-key snapshot, mask loading requires dict."""
    registered = object()
    mapping: UserDict[object, object] = UserDict({"Source": registered, 42: object()})
    host = SimpleNamespace(NODE_CLASS_MAPPINGS=mapping)
    monkeypatch.setitem(sys.modules, "nodes", host)
    assert comfy_registered_nodes({"Source": registered})
    assert not comfy_registered_nodes({})
    snapshot = _registry()
    assert snapshot == {"Source": registered}
    mapping["Source"] = object()
    assert not comfy_registered_nodes({"Source": registered})
    assert snapshot["Source"] is registered
    with pytest.raises(ValueError, match="The mask loader is not registered"):
        load_native_mask("file.png", InputPreviewSettings("mask", "Source", "mask", {}))
    host.NODE_CLASS_MAPPINGS = None
    with pytest.raises(RuntimeError, match="active Comfy node registry is unavailable"):
        _registry()


def test_import_registry_lookups_preserve_lazy_loader_and_membership_semantics() -> (
    None
):
    """Import accepts membership-only registries and propagates a broken host membership operation."""
    host = SimpleNamespace(NODE_CLASS_MAPPINGS=["External"])
    calls: list[str] = []

    def load(name: str) -> object:
        calls.append(name)
        return host

    resolver = RuntimeNodeDefinitions(module_loader=load)
    assert resolver.has_definition("Embedded", {"Embedded": {}})
    assert resolver.has_definition("Nested", {}, subgraph_ids={"Nested"})
    assert not calls
    assert resolver.has_definition("External", {})
    assert not resolver.has_definition("Missing", {})
    host.NODE_CLASS_MAPPINGS = None
    with pytest.raises(TypeError):
        resolver.has_definition("Malformed", {})
    del host.NODE_CLASS_MAPPINGS
    assert not resolver.has_definition("Missing", {})
    assert calls == ["nodes"]


def test_export_registry_probes_presence_then_reads_the_live_mapping(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Preserve both host attribute reads and the mapping's native display label."""

    class Host:
        NODE_DISPLAY_NAME_MAPPINGS = UserDict({"External": "Local label"})
        reads = 0

        @property
        def NODE_CLASS_MAPPINGS(self) -> object:
            self.reads += 1
            return [] if self.reads == 1 else UserDict({"External": object()})

    host = Host()
    monkeypatch.setattr(
        definition_snapshot, "_load_comfy_runtime", lambda: (host, None)
    )
    definition = definition_snapshot.resolve_definition_via_nodes("External")
    assert definition is not None
    assert definition["display_name"] == "Local label"
    assert host.reads == 2
