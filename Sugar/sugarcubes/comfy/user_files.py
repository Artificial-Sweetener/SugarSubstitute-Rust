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
"""Resolve SugarCubes folders through the current Comfy request user's file manager."""

from __future__ import annotations

from os import PathLike
from pathlib import Path
from typing import Protocol, cast


class NativeUserFiles(Protocol):
    """Describe the native request-scoped path resolver used by the folder routes."""

    def get_request_user_filepath(
        self, request: object, file: str, /, *, create_dir: bool
    ) -> str | PathLike[str] | None:
        """Resolve a file under the request user's root and optionally create its parent."""
        ...


def server_user_files(prompt_server: object) -> NativeUserFiles | None:
    """Preserve optional registration on hosts without a per-user file manager."""
    return cast(NativeUserFiles | None, getattr(prompt_server, "user_manager", None))


def request_user_folder(
    manager: NativeUserFiles, request: object, folder: str
) -> Path | None:
    """Ask the native resolver to create the requested folder and preserve unknown-user refusal."""
    try:
        inside = manager.get_request_user_filepath(
            request, f"{folder}/.folder", create_dir=True
        )
    except KeyError:
        return None
    return Path(inside).parent if inside else None
