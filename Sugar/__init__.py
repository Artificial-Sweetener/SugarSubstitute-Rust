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
"""SugarCubes ComfyUI extension entry point."""

from __future__ import annotations

from pathlib import Path

from .sugarcubes import (
    NODE_CLASS_MAPPINGS,
    NODE_DISPLAY_NAME_MAPPINGS,
    CubeValidationError,
    DefinitionResolver,
    ExportedCube,
    export_cubes,
    write_cube,
    write_cubes,
)
from .sugarcubes.comfy.installed_runtime import installed_prompt_server
from .sugarcubes.extension_layout import extension_root
from .sugarcubes.host_registration import register_pack

WEB_DIRECTORY = "web"
__version__ = "0.39.2"

# The nodes above stay exported whatever the server refuses; each feature reports its own cause.
_REGISTRATION = register_pack(
    installed_prompt_server(), extension_root(), Path(__file__).parent.name
)

__all__ = [
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
    "WEB_DIRECTORY",
    "__version__",
    "CubeValidationError",
    "DefinitionResolver",
    "ExportedCube",
    "export_cubes",
    "write_cube",
    "write_cubes",
]
