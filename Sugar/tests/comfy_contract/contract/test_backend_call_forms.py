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
"""Qualify argument binding and attribution without calling any native queue or file operations."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from types import SimpleNamespace

from tests.comfy_contract.support import host_protocol_binding
from tests.comfy_contract.support.host_protocol_binding import (
    check_call,
    installed_call,
)
from tools.compatibility.observation import Touch
from tools.compatibility.protocol_forms import protocol_forms
from tools.compatibility.python_inventory import python_observations


def test_native_method_binding_distinguishes_compatible_defaults_from_removed_keywords() -> (
    None
):
    """Report the native signature and authored declaration even when a callable is still present."""

    class Original:
        def resolve(
            self, request: object, path: str, *, create_dir: bool, mode: str = "safe"
        ) -> None:
            raise AssertionError("The probe must not perform the operation")

    class Renamed:
        def resolve(self, request: object, path: str, *, make_dir: bool) -> None:
            raise AssertionError("The probe must not perform the operation")

    class Descriptor:
        @property
        def resolve(self) -> object:
            raise AssertionError("The probe must not execute the descriptor")

    form = {
        "receiver": "userFiles",
        "member": "resolve",
        "positional": 2,
        "keywords": ["create_dir"],
        "declarations": ["user_files.py::NativeUserFiles.resolve"],
    }
    assert check_call(Original(), form)["accepted"]
    assert check_call(Original, form, instance_method=True)["accepted"]
    incompatible = check_call(
        Renamed(), form, core_root=Path(__file__).resolve().parent
    )
    assert (
        incompatible["nativeDefinition"]
        == f"{Path(__file__).name}:{Renamed.resolve.__code__.co_firstlineno}"
    )
    assert incompatible["nativeSymbol"].endswith(".Renamed.resolve")
    external = check_call(
        Renamed(), form, core_root=Path(__file__).resolve().parent / "other"
    )
    assert (
        "nativeDefinition" not in external
        and external["nativeSymbol"] == incompatible["nativeSymbol"]
    )
    assert (
        not incompatible["accepted"] and "make_dir" in incompatible["nativeSignature"]
    )
    assert incompatible["declarations"] == form["declarations"]
    assert check_call(Descriptor(), form)["reason"] == "expected method, found property"
    assert check_call(object(), form)["reason"] == "missing method"
    assert check_call(None, form)["reason"] == "provider unavailable"


def test_installation_root_is_independent_of_the_native_wrapper_identity() -> None:
    """Keep pack, module and method identity across disposable Windows and CI checkouts."""

    class Queue:
        def put(self, job: object) -> None:
            raise AssertionError("Only inspect the method")

    form = {"member": "put", "positional": 1, "keywords": []}
    for separator in ("/", "\\"):
        root = separator.join(("scratch", "host", "custom_nodes", ""))
        Queue.put.__module__ = root + "SugarCubes.sugarcubes.observer"
        result = check_call(Queue(), form)
        assert (
            result["nativeSymbol"]
            == f"SugarCubes.sugarcubes.observer.{Queue.put.__qualname__}"
        )
        assert result["accepted"]
    Queue.put.__module__ = "execution"
    assert (
        check_call(Queue(), form)["nativeSymbol"]
        == f"execution.{Queue.put.__qualname__}"
    )


def test_unavailable_optional_provider_does_not_hide_another_native_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Keep working queue methods green while the mesh provider fails during import."""

    class Queue:
        def put(self, job: object) -> None:
            raise AssertionError("Must only inspect the queue")

    attempted = []

    def broken(name: str) -> None:
        attempted.append(name)
        raise RuntimeError("native codec could not initialize")

    monkeypatch.setattr(host_protocol_binding, "import_module", broken)
    server = SimpleNamespace(prompt_queue=Queue())
    form = {
        "receiver": "queue",
        "member": "put",
        "positional": 1,
        "keywords": [],
        "declarations": ["queue.py::Queue.put"],
    }
    assert installed_call(server, form, None)["accepted"]
    assert attempted == []
    failure = installed_call(
        server, {**form, "receiver": "meshWriter", "member": "save_glb"}, None
    )
    assert failure["accepted"] is False
    assert (
        failure["reason"]
        == "Cannot resolve meshWriter: RuntimeError: native codec could not initialize"
    )
    assert attempted == ["comfy_extras.nodes_save_3d"]


def test_protocol_forms_preserve_positional_only_and_optional_arguments(
    tmp_path: Path,
) -> None:
    """Adding a protocol requires a provider before the registry can be refreshed."""
    registry = tmp_path / "providers.json"
    registry.write_text(
        json.dumps(
            {
                "providers": {
                    "queue": {
                        "protocols": ["Queue"],
                        "core_module": "execution",
                        "core_class": "PromptQueue",
                    }
                },
                "value_fixtures": {},
            }
        )
    )
    (tmp_path / "api.py").write_text("""from typing import Protocol
class Queue(Protocol):
    def inspect(self, job, /, limit=10, *, full, color=None): ...
    @property
    def size(self): ...
""")
    entry = Touch(
        "api.py",
        3,
        "host protocol",
        "Queue.inspect(self, job, /, limit=10, *, full, color=None)",
    )
    forms = protocol_forms(tmp_path, [entry], registry)
    assert [
        (f["receiver"], f["member"], f["positional"], f["keywords"]) for f in forms
    ] == [("queue", "inspect", 1, ["full"]), ("queue", "inspect", 2, ["full", "color"])]
    assert [f["case"] for f in forms] == [
        "queue.inspect(_, full=_)",
        "queue.inspect(_, _, full=_, color=_)",
    ]
    with pytest.raises(ValueError, match="Unreviewed"):
        protocol_forms(
            tmp_path,
            [entry, Touch("other.py", 4, "host protocol", "Unreviewed.run(self)")],
            registry,
        )
    providers = json.loads(registry.read_bytes())
    providers["providers"]["anotherQueue"] = providers["providers"]["queue"]
    registry.write_text(json.dumps(providers))
    with pytest.raises(ValueError, match="exactly one provider.*Queue"):
        protocol_forms(tmp_path, [entry], registry)


def test_actual_module_calls_trace_aliases_keywords_and_stub_evidence(
    tmp_path: Path,
) -> None:
    source = """from comfy import model_detection as detection
read = detection.detect_unet_config
def edit(state, prefix):
    return read(state, prefix, metadata={})
def unrelated(read):
    return read("local")
def other(detection):
    return detection.detect_unet_config()
def inside(values):
    return [read() for read in values]
def positional(state, prefix):
    from comfy.model_detection import detect_unet_config as inspect
    return inspect(state, prefix)
"""
    contacts = [
        e
        for e in python_observations("reader.py", source)
        if e.kind == "host module call"
    ]
    target = "comfy.model_detection.detect_unet_config"
    assert {(e.line, e.column, e.assumption) for e in contacts} == {
        (4, 12, target + "(_, _, metadata=_)"),
        (13, 12, target + "(_, _)"),
    }
    stub = tmp_path / "stubs/comfy/model_detection.pyi"
    stub.parent.mkdir(parents=True)
    stub.write_text("def detect_unet_config(state, prefix, metadata=None): ...")
    config = tmp_path / "providers.json"
    config.write_text('{"providers":{},"value_fixtures":{}}')
    forms = protocol_forms(tmp_path, contacts, config)
    assert [f["case"] for f in forms] == [
        target + "(_, _)",
        target + "(_, _, metadata=_)",
    ]
    for f in forms:
        assert f["module"] == "comfy.model_detection"
        assert f["declarations"] == [
            "reader.py",
            "stubs/comfy/model_detection.pyi::detect_unet_config",
        ]

    class Renamed:
        @staticmethod
        def detect_unet_config(
            state: object, prefix: object, *, details: object = None
        ) -> None:
            raise AssertionError("Only binding is permitted")

    assert check_call(Renamed, dict(forms[0]))["accepted"]
    assert not check_call(Renamed, dict(forms[1]))["accepted"]


def test_host_calls_preserve_enclosing_bindings_and_report_opaque_argument_expansion() -> (
    None
):
    source = """from comfy.model_detection import detect_unet_config as native
def capture(native=native("default", prefix=None)): ...
values = [native for native in native(*(1,2), **{"metadata": {}})]
def wire(args, kwargs): return native(*args, **kwargs)
class Local:
    native = lambda: 0
    def via_global(self): return native(1,2)
"""
    assert sorted(
        (e.line, e.kind, e.assumption)
        for e in python_observations("sample.py", source)
        if e.kind.startswith("host module") and "call" in e.kind
    ) == [
        (
            2,
            "host module call",
            "comfy.model_detection.detect_unet_config(_, prefix=_)",
        ),
        (
            3,
            "host module call",
            "comfy.model_detection.detect_unet_config(_, _, metadata=_)",
        ),
        (
            4,
            "host module dynamic call",
            "comfy.model_detection.detect_unet_config(*, **)",
        ),
        (7, "host module call", "comfy.model_detection.detect_unet_config(_, _)"),
    ]


def test_runtime_module_access_retains_the_exclusive_target_and_call_site() -> None:
    source = (
        "import sys\nimport execution as queued\nserver = sys.modules.get('server')\n"
    )
    observations = python_observations("sugarcubes/consumer.py", source)
    assert [
        (r.line, r.assumption, r.native_dependency)
        for r in observations
        if r.kind in {"host import", "dynamic host import"}
    ] == [
        (2, "execution", "host import target execution"),
        (3, "server", "host import target server"),
    ]
