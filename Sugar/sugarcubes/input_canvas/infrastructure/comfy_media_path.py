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
"""Validate annotated source files against Comfy's declared media directories."""

from __future__ import annotations

import os

from ...comfy.media_directories import ComfyMediaDirectories
from pathlib import Path


def validate_input_file(file: str) -> Path:
    """Constrain annotated Comfy filenames to their declared input, output or temporary directory."""
    if not file or len(file) > 4096 or "\x00" in file:
        raise ValueError("Invalid input source file.")
    filename, root_value = ComfyMediaDirectories.from_host().annotated_reference(file)
    root = Path(root_value).resolve()
    # A linked file or folder inside the media directory is followed; only the name is confined.
    candidate = Path(os.path.normpath(root / filename))
    if not candidate.is_relative_to(root):
        raise ValueError(
            "Input source files must remain inside the Comfy media directory."
        )
    if not candidate.is_file():
        raise FileNotFoundError("The input source file is unavailable.")
    return candidate
