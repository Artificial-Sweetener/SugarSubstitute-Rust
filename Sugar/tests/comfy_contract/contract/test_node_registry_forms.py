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
from sugarcubes.execution.spatial_probe_registry import SpatialProbeRegistry
from sugarcubes.exporter import definition_snapshot
from sugarcubes.importer.runtime_definitions import RuntimeNodeDefinitions
from sugarcubes.output_saving.infrastructure.comfy_node_capabilities import (
    ComfySavingNodeCapabilities,
)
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


def test_export_and_spatial_readers_preserve_their_schema_selection_and_lifetimes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Export probes a qualified class per request. Spatial analysis probes once per admitted name."""
    reads: list[str] = []

    class Internal:
        pass

    class Reader(type):
        @property
        def GET_NODE_INFO_V1(cls) -> object:
            reads.append("read " + cls.__name__)

            def definition() -> UserDict[str, object]:
                reads.append("call " + cls.__name__)
                return UserDict(
                    {
                        "input": {"required": {"pixels": ("IMAGE",)}},
                        "output": ["IMAGE"],
                        "output_node": True,
                    }
                )

            return definition

    class Native(Internal, metaclass=Reader):
        pass

    class External(metaclass=Reader):
        RETURN_TYPES = ("MASK",)

        @classmethod
        def INPUT_TYPES(cls) -> dict[str, object]:
            return {"required": {"mask": ("MASK",)}}

    classes = {"Native": Native, "External": External}
    host = SimpleNamespace(NODE_CLASS_MAPPINGS=classes)
    monkeypatch.setattr(
        definition_snapshot, "_load_comfy_runtime", lambda: (host, Internal)
    )
    native = definition_snapshot.resolve_definition_via_nodes("Native")
    assert type(native) is dict and native["output"] == ["IMAGE"]
    external = definition_snapshot.resolve_definition_via_nodes("External")
    assert external is not None and external["output"] == ["MASK"]
    assert reads == ["read Native", "call Native"]
    registry = SpatialProbeRegistry(lambda: classes)
    for name in classes:
        contract = registry.contract(name)
        assert registry.contract(name) is contract
        assert registry.definition(name) == {
            "input": {"required": {"pixels": ("IMAGE",)}}
        }
    assert reads == [
        "read Native",
        "call Native",
        "read Native",
        "call Native",
        "read External",
        "call External",
    ]
    definition_snapshot.resolve_definition_via_nodes("Native")
    assert reads[-2:] == ["read Native", "call Native"]


def test_native_schema_readers_preserve_missing_invalid_and_throwing_factories(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A malformed modern schema never silently becomes a successful legacy export."""
    failure = RuntimeError("native schema failed")

    class Internal:
        GET_NODE_INFO_V1: object = None
        RETURN_TYPES = ("IMAGE",)

        @classmethod
        def INPUT_TYPES(cls) -> dict[str, object]:
            return {"required": {}}

    def fail() -> object:
        raise failure

    classes = {"Native": Internal}
    monkeypatch.setattr(
        definition_snapshot,
        "_load_comfy_runtime",
        lambda: (SimpleNamespace(NODE_CLASS_MAPPINGS=classes), Internal),
    )
    assert definition_snapshot.resolve_definition_via_nodes("Native") is None
    assert SpatialProbeRegistry(lambda: classes).definition("Native") == {
        "input": {"required": {}}
    }
    monkeypatch.setattr(Internal, "GET_NODE_INFO_V1", staticmethod(lambda: 7))
    assert definition_snapshot.resolve_definition_via_nodes("Native") is None
    with pytest.raises(ValueError, match="Native has an invalid schema"):
        SpatialProbeRegistry(lambda: classes).contract("Native")
    monkeypatch.setattr(Internal, "GET_NODE_INFO_V1", staticmethod(fail))
    with pytest.raises(RuntimeError) as exported:
        definition_snapshot.resolve_definition_via_nodes("Native")
    with pytest.raises(RuntimeError) as inspected:
        SpatialProbeRegistry(lambda: classes).contract("Native")
    assert exported.value is inspected.value is failure


def test_native_mask_loader_checks_then_rereads_the_live_input_method(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A replacement descriptor after validation is called instead of the first value."""
    reads: list[str] = []
    failure = RuntimeError("new schema failed")

    class Loader:
        @property
        def INPUT_TYPES(self) -> object:
            reads.append("read")
            if len(reads) == 1:
                return lambda: reads.append("old method")

            def replaced() -> object:
                reads.append("new method")
                raise failure

            return replaced

    monkeypatch.setitem(
        sys.modules, "nodes", SimpleNamespace(NODE_CLASS_MAPPINGS={"Loader": Loader})
    )
    with pytest.raises(RuntimeError) as error:
        load_native_mask("file.png", InputPreviewSettings("mask", "Loader", "mask", {}))
    assert error.value is failure
    assert reads == ["read", "read", "new method"]


def test_legacy_schema_consumers_keep_their_own_output_defaults_and_boolean_rules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Export accepts a truthy output flag. Spatial inspection and saver admission require True."""
    field = {"required": {"image": ("IMAGE",)}}
    node = SimpleNamespace(INPUT_TYPES=lambda: field, OUTPUT_NODE=1)
    classes = {"Custom": node}
    host = SimpleNamespace(NODE_CLASS_MAPPINGS=classes)
    monkeypatch.setitem(sys.modules, "nodes", host)
    monkeypatch.setattr(
        definition_snapshot, "_load_comfy_runtime", lambda: (host, None)
    )
    exported = definition_snapshot.resolve_definition_via_nodes("Custom")
    assert (
        exported is not None
        and exported["output"] == []
        and exported["output_node"] is True
    )
    spatial = SpatialProbeRegistry(lambda: classes).contract("Custom")
    assert spatial.outputs == () and spatial.output_node is False
    saver = ComfySavingNodeCapabilities()
    assert saver.qualified_class("Custom") is None
    assert not saver.image_output_class("Custom")
    node.OUTPUT_NODE = True
    assert saver.image_output_class("Custom")
    assert saver.qualified_class("Custom") is None


@pytest.mark.parametrize(
    "container",
    [
        "tuple",
        "list",
        "mapping",
        "object",
        "mapping-expands",
        "object-expands",
        "missing-mask",
        "missing-method",
    ],
)
def test_native_mask_method_keeps_batch_depth_async_results_and_expansion_policy(
    monkeypatch: pytest.MonkeyPatch,
    container: str,
) -> None:
    """The native node chooses its bound method, input list depth, result container and MASK slot."""
    sample = object()
    deliveries: list[tuple[object, object]] = []

    class Loader:
        INPUT_IS_LIST = 1
        RETURN_TYPES = ("IMAGE", "MASK")
        FUNCTION = "custom_decode" if container != "missing-method" else "removed"

        def INPUT_TYPES(self) -> dict[str, object]:
            return {
                "required": {
                    "image": ("COMBO", {"image_upload": True, "allow_batch": True}),
                    "level": ("INT", {}),
                }
            }

        async def custom_decode(self, image: object, level: object) -> object:
            deliveries.append((image, level))
            pair = (object(), sample)
            if container == "tuple":
                return pair
            if container == "list":
                return list(pair)
            if container == "missing-mask":
                return pair[:1]
            if container.startswith("mapping"):
                return {"expand": container.endswith("expands"), "result": pair}
            return SimpleNamespace(expand=container.endswith("expands"), result=pair)

    monkeypatch.setitem(
        sys.modules, "nodes", SimpleNamespace(NODE_CLASS_MAPPINGS={"Loader": Loader})
    )
    settings = InputPreviewSettings("mask", "Loader", "image", {"level": 2})
    if container.endswith("expands"):
        with pytest.raises(ValueError, match="Graph-expanding mask loaders"):
            load_native_mask("input.png", settings)
    elif container == "missing-mask":
        with pytest.raises(RuntimeError, match="no effective mask"):
            load_native_mask("input.png", settings)
    elif container == "missing-method":
        with pytest.raises(ValueError, match="execution function is unavailable"):
            load_native_mask("input.png", settings)
    else:
        assert load_native_mask("input.png", settings) is sample
    assert deliveries == (
        [] if container == "missing-method" else [([["input.png"]], [2])]
    )


def test_legacy_export_retains_portable_metadata_and_descriptor_order(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Keep output identity, optional fields and eager fallback evaluation in legacy exports."""
    reads: list[str] = []

    class Legacy:
        RETURN_TYPES = ("IMAGE", "MASK")
        OUTPUT_IS_LIST = (True, False)
        RETURN_NAMES = ["color", "alpha"]
        DESCRIPTION = "native help"
        RELATIVE_PYTHON_MODULE = "custom_nodes.fixture"
        CATEGORY = "test/legacy"
        DEPRECATED = 1
        EXPERIMENTAL = True
        API_NODE = False

        def __getattribute__(self, name: str) -> object:
            reads.append(name)
            return object.__getattribute__(self, name)

    node = Legacy()
    host = SimpleNamespace(
        NODE_CLASS_MAPPINGS={"Custom": node},
        NODE_DISPLAY_NAME_MAPPINGS={"Custom": "Custom node"},
    )
    monkeypatch.setattr(
        definition_snapshot, "_load_comfy_runtime", lambda: (host, None)
    )
    exported = definition_snapshot.resolve_definition_via_nodes("Custom")
    assert exported == {
        "input": {},
        "input_order": {},
        "output": ["IMAGE", "MASK"],
        "output_is_list": [True, False],
        "output_name": ["color", "alpha"],
        "name": "Custom",
        "display_name": "Custom node",
        "description": "native help",
        "python_module": "custom_nodes.fixture",
        "category": "test/legacy",
        "output_node": False,
        "deprecated": True,
        "experimental": True,
        "api_node": False,
    }
    assert exported is not None
    assert reads.index("__module__") < reads.index("RELATIVE_PYTHON_MODULE")
    saved = definition_snapshot.normalize_definition_snapshot("Custom", exported)
    assert saved == {
        key: value for key, value in exported.items() if key != "description"
    }

    monkeypatch.delattr(Legacy, "RELATIVE_PYTHON_MODULE")
    monkeypatch.setattr(Legacy, "RETURN_NAMES", "invalid")
    monkeypatch.setattr(Legacy, "OUTPUT_IS_LIST", object())
    monkeypatch.setattr(Legacy, "DESCRIPTION", None)
    monkeypatch.setattr(Legacy, "DEPRECATED", 0)
    monkeypatch.setattr(Legacy, "EXPERIMENTAL", False)
    monkeypatch.setattr(Legacy, "API_NODE", None)
    fallback = definition_snapshot.resolve_definition_via_nodes("Custom")
    assert fallback is not None
    assert fallback["output_name"] is fallback["output"]
    assert fallback["output_is_list"] == [False, False]
    assert fallback["description"] == ""
    assert fallback["python_module"] == Legacy.__module__
    assert {"api_node", "experimental", "deprecated"}.isdisjoint(fallback)
