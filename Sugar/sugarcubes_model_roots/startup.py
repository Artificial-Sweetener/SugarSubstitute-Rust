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
"""Apply persisted model-root intent before Comfy initializes model-consuming extensions."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from uuid import uuid4

from .host_registry import StartupModelFolders
from .store import ModelRootStore

_LOGGER = logging.getLogger(__name__)


def apply_configured_model_root(folder_paths: object) -> Path:
    """Redirect Comfy's default model categories to a persisted custom root.

    The installation is Comfy's ``base_path``, the same owner the configuration API
    reads, so ``--base-directory`` launches and linked extension checkouts consult
    one selection. Without a custom selection Comfy's own ``models_dir`` stands,
    including ``--models-directory``. Comfy registers model folders as literal
    strings and never resolves junctions or symlinks, so only the default entries
    it spelled as ``os.path.join(models_dir, category)`` move; ``extra_model_paths``
    roots and every other spelling are preserved exactly, and a custom root that is
    the active directory reached through a link leaves the registry untouched.

    Returns:
        The model root Comfy uses for the rest of this process.
    """
    registry = StartupModelFolders(folder_paths)
    comfy_root = registry.installation
    store = ModelRootStore(comfy_root)
    store.migrate_legacy()
    configured_root = store.load()
    active_root = registry.active_root
    if configured_root is None or _same_directory(active_root, configured_root):
        _retire_legacy_hook(comfy_root)
        return Path(active_root)
    configured_root.mkdir(parents=True, exist_ok=True)
    registry.redirect(active_root, configured_root)
    _LOGGER.info("SugarCubes applied configured model root")
    _retire_legacy_hook(comfy_root)
    return configured_root


def _same_directory(active_root: str, configured_root: Path) -> bool:
    """Recognize one directory reached through different junction or symlink spellings."""
    if os.path.isdir(active_root) and configured_root.is_dir():
        return os.path.samefile(active_root, configured_root)
    return os.path.normcase(os.path.abspath(active_root)) == os.path.normcase(
        str(configured_root)
    )


def _retire_legacy_hook(comfy_root: Path) -> None:
    """Move the historical generated hook outside custom_nodes without deleting its contents."""
    hook = comfy_root / "custom_nodes" / "SubstituteManagedModelRoot"
    if not hook.exists():
        return
    if hook.is_symlink() or not hook.is_dir():
        raise ValueError(
            "The legacy model-root hook has an unexpected filesystem type."
        )
    retired = comfy_root / ".substitute" / "retired-hooks"
    retired.mkdir(parents=True, exist_ok=True)
    os.replace(hook, retired / f"SubstituteManagedModelRoot-{uuid4().hex}")
    _LOGGER.info("SugarCubes retired the historical model-root startup hook")
