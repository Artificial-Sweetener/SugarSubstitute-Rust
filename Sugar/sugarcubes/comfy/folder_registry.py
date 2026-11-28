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
"""Acquire Comfy's folder registry at the lifecycle point required by a running consumer."""

from __future__ import annotations

from importlib import import_module
import sys
from types import ModuleType
from typing import Protocol


class PreviewImageRegistry(Protocol):
    """Expose the native image filename allocator on the module captured for a preview batch."""

    def get_save_image_path(
        self, filename_prefix: str, output_dir: str, image_width: int, image_height: int
    ) -> tuple[str, str, int, str, str]:
        """Return Comfy's destination, filename template, starting counter and subfolder."""


def load_folder_registry() -> ModuleType:
    """Load the current directory module when a runtime service binds its host."""
    return import_module("folder_paths")


def loaded_folder_registry() -> ModuleType | None:
    """Observe the registry Comfy has installed without initializing an importable module."""
    return sys.modules.get("folder_paths")


def preview_image_registry() -> PreviewImageRegistry:
    """Bind the image preview's native import before reading CLI flags or loading the PNG encoder."""
    import folder_paths

    return folder_paths
