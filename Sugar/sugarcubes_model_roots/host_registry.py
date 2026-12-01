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
"""Own the folder registry read and mutation contracts of the standalone model-root API."""

from __future__ import annotations

from collections.abc import Callable
import importlib
import os
from pathlib import Path
from typing import Protocol, cast


class StartupFolderRegistry(Protocol):
    """Describe the validated host state mutated during prestartup only."""

    base_path: str
    models_dir: str
    folder_names_and_paths: dict[str, tuple[list[str], set[str] | list[str]]]


def _installation_path(registry: object) -> object:
    """Probe the unvalidated native installation path."""
    return getattr(registry, "base_path", None)


def _models_directory(registry: object) -> object:
    """Observe the current models directory at validation or status-read time."""
    return getattr(registry, "models_dir", None)


def configuration_paths() -> tuple[Path, Callable[[], Path]]:
    """Capture the installation at binding time and read the active root on each status request."""
    module = importlib.import_module("folder_paths")
    base = _installation_path(module)
    if not isinstance(base, str) or not isinstance(_models_directory(module), str):
        raise RuntimeError("Comfy's model-root configuration surface is unavailable.")

    def active_root() -> Path:
        """Narrow active runtime state each time status is requested."""
        value = _models_directory(module)
        if not isinstance(value, str):
            raise RuntimeError("Comfy's active model root is unavailable.")
        return Path(value)

    return Path(base), active_root


class StartupModelFolders:
    """Apply the prestartup registry contract to the module supplied by the host entry point."""

    def __init__(self, registry: object) -> None:
        """Validate the entire mutable registry before startup reads or migrates configuration."""
        self._registry = _validated_registry(registry)

    @property
    def installation(self) -> Path:
        """Return the installation whose persisted configuration applies to this launch."""
        return Path(self._registry.base_path)

    @property
    def active_root(self) -> str:
        """Read Comfy's current root after startup has loaded the persisted selection."""
        return self._registry.models_dir

    def redirect(self, active_root: str, configured_root: Path) -> None:
        """Replace literal native defaults and invalidate both available filename caches."""
        registry = self._registry
        for kind, (paths, extensions) in tuple(registry.folder_names_and_paths.items()):
            registry.folder_names_and_paths[kind] = (
                _redirect_default_paths(paths, active_root, configured_root),
                extensions,
            )
        registry.models_dir = str(configured_root)
        for name in ("filename_list_cache", "cache_helper"):
            clear: object = getattr(getattr(registry, name, None), "clear", None)
            if callable(clear):
                clear()


def _redirect_default_paths(
    paths: list[str], active_root: str, configured_root: Path
) -> list[str]:
    """Move Comfy-derived default entries while keeping the registry duplicate-free.

    Comfy's ``add_model_folder_path`` stores each spelling once; a redirected default
    that equals an existing external entry collapses into that entry's position.
    """
    redirected: list[str] = []
    for path in paths:
        parent, category = os.path.split(path)
        candidate = (
            str(configured_root / category)
            if parent == active_root and category
            else path
        )
        if candidate not in redirected:
            redirected.append(candidate)
    return redirected


def _validated_registry(value: object) -> StartupFolderRegistry:
    """Reject malformed dynamic host state before performing any configuration write."""
    paths: object = getattr(value, "folder_names_and_paths", None)
    if (
        not isinstance(_installation_path(value), str)
        or not isinstance(_models_directory(value), str)
        or not isinstance(paths, dict)
    ):
        raise ValueError("Comfy's model folder registry is unavailable.")
    for kind, entry in paths.items():
        if (
            not isinstance(kind, str)
            or not isinstance(entry, tuple)
            or len(entry) != 2
            or not isinstance(entry[0], list)
            or any(not isinstance(path, str) for path in entry[0])
            or not isinstance(entry[1], (set, list))
            or any(not isinstance(extension, str) for extension in entry[1])
        ):
            raise ValueError("Comfy's model folder registry is invalid.")
    # The public dynamic module has been narrowed to the exact writable host surface above.
    return cast(StartupFolderRegistry, value)
