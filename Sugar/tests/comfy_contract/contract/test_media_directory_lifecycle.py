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
"""Exercise directory registry acquisition through the input and output call sites."""

from __future__ import annotations

import sys
from pathlib import Path
from types import ModuleType

import pytest

from sugarcubes.input_canvas.infrastructure.comfy_media_path import validate_input_file
from sugarcubes.output_saving.infrastructure.runtime import OutputSavingRuntime


def test_input_resolution_captures_the_default_getter_before_native_annotation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A registry replacement during annotation applies only to the following request."""
    source = tmp_path / "source.png"
    source.touch()
    registry = ModuleType("folder_paths")
    calls: list[str] = []

    def default_root() -> str:
        calls.append("input")
        return str(tmp_path)

    def annotate(filename: str) -> tuple[str, str | None]:
        calls.append("annotate")
        setattr(registry, "get_input_directory", None)
        return source.name, str(tmp_path) if filename.endswith("[temp]") else None

    monkeypatch.setitem(sys.modules, registry.__name__, registry)
    setattr(registry, "get_input_directory", default_root)
    setattr(registry, "annotated_filepath", annotate)
    assert validate_input_file(source.name) == source
    assert calls == ["annotate", "input"]
    with pytest.raises(
        RuntimeError, match="Comfy's input file resolver is unavailable"
    ):
        validate_input_file(source.name)
    setattr(registry, "get_input_directory", default_root)
    assert validate_input_file(source.name + " [temp]") == source
    assert calls == ["annotate", "input", "annotate"]


def test_managed_saving_observes_only_an_already_loaded_registry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An importable registry stays unloaded until Comfy supplies its directory service."""
    (tmp_path / "folder_paths.py").write_text(
        "raise AssertionError('managed saving tried to import the host registry')",
        encoding="utf-8",
    )
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.delitem(sys.modules, "folder_paths", raising=False)
    with pytest.raises(
        RuntimeError, match="folder registry is unavailable for output saving"
    ):
        OutputSavingRuntime.from_host()
    assert "folder_paths" not in sys.modules


@pytest.mark.parametrize(
    ("reply", "message"),
    [
        (["source.png", None], "invalid input file reference"),
        (("source.png",), "invalid input file reference"),
        ((None, None), "invalid input directory"),
        (("source.png", False), "invalid input directory"),
    ],
)
def test_malformed_native_annotation_fails_before_file_access(
    reply: object, message: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An unsupported native reply surfaces the input contract error to the caller."""
    registry = ModuleType("folder_paths")
    setattr(registry, "annotated_filepath", lambda _: reply)
    setattr(registry, "get_input_directory", lambda: ".")
    monkeypatch.setitem(sys.modules, registry.__name__, registry)
    with pytest.raises(RuntimeError, match=message):
        validate_input_file("source.png")
