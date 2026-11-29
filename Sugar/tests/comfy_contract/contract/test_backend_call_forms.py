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
