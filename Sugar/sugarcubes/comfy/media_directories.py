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
"""Resolve Comfy's native media directories while retaining each caller's path contract."""

from __future__ import annotations

from importlib import import_module
from collections.abc import Callable
from pathlib import Path
from typing import Literal, cast

Directory = Literal["input", "output", "temp", "user"]
_GETTERS: dict[Directory, str] = {
    "input": "get_input_directory",
    "output": "get_output_directory",
    "temp": "get_temp_directory",
    "user": "get_user_directory",
}


class ComfyMediaDirectories:
    """Read a caller's live folder registry without caching configured directory values."""

    def __init__(self, registry: object) -> None:
        """Keep the same module instance acquired by the caller's host lifecycle."""
        self._registry = registry

    @classmethod
    def from_host(cls) -> ComfyMediaDirectories:
        """Bind the current host registry only when native storage is requested."""
        return cls(import_module("folder_paths"))

    def input_getter(self) -> object:
        """Capture the input resolver before validating and decoding an annotated filename."""
        return getattr(self._registry, _GETTERS["input"], None)

    def artifact_root(self, *, persistent: bool) -> str:
        """Consult only the selected native output or temporary directory."""
        return self._read("output" if persistent else "temp")

    def view_roots(self) -> tuple[tuple[str, Path], ...]:
        """Read addressable video roots eagerly in native locator precedence order."""
        return (
            ("input", Path(self._read("input"))),
            ("output", Path(self._read("output"))),
            ("temp", Path(self._read("temp"))),
        )

    def absolute(self, directory: Directory) -> Path:
        """Require an absolute host directory before granting managed file access."""
        name = _GETTERS[directory]
        method: object = getattr(self._registry, name, None)
        if not callable(method):
            raise RuntimeError(f"Comfy directory API '{name}' is unavailable.")
        value: object = method()
        if not isinstance(value, str) or not value or not Path(value).is_absolute():
            raise RuntimeError(
                f"Comfy directory API '{name}' did not return an absolute path."
            )
        return Path(value)

    def _read(self, directory: Directory) -> str:
        """Delegate raw preview lookup, including native attribute and call failures."""
        getter = cast(Callable[[], str], getattr(self._registry, _GETTERS[directory]))
        return getter()
