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
"""Publish a portable Cube with one consistent version and source identity."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from pathlib import Path
from copy import deepcopy

from .atomic_files import publish_json
from .cube_model import apply_cube_identity_projection


def publish_cube(
    path: Path,
    payload: Mapping[str, object],
    *,
    previous_cube_id: str = "",
    validate: Callable[[Path], object] | None = None,
    overwrite: bool = True,
) -> None:
    """Project layout and marker identities before checking and publishing the artifact."""

    projected = deepcopy(dict(payload))
    apply_cube_identity_projection(projected, previous_cube_id=previous_cube_id)
    publish_json(path, projected, validate=validate, overwrite=overwrite)
