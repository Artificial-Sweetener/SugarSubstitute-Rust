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
"""Read what a ComfyUI input field offers and whether it takes an uploaded picture."""

from __future__ import annotations


def field_metadata(definition: object) -> dict[str, object]:
    """Narrow only host-declared widget metadata."""
    if (
        isinstance(definition, (tuple, list))
        and len(definition) > 1
        and isinstance(definition[1], dict)
    ):
        return {
            key: value for key, value in definition[1].items() if isinstance(key, str)
        }
    return {}


def field_choices(definition: object) -> tuple[object, ...] | None:
    """Read a field's choices from either form ComfyUI declares them in."""
    if not isinstance(definition, (tuple, list)) or not definition:
        return None
    kind: object = definition[0]
    choices: object = (
        kind
        if isinstance(kind, (tuple, list))
        else field_metadata(definition).get("options", ()) if kind == "COMBO" else None
    )
    return tuple(choices) if isinstance(choices, (tuple, list)) else None


def takes_picture_upload(definition: object, folders: tuple[str, ...]) -> bool:
    """Recognize an upload as ComfyUI does: only a choice of files from a folder takes one."""
    metadata = field_metadata(definition)
    return (
        metadata.get("image_upload") is True
        and field_choices(definition) is not None
        and metadata.get("image_folder") in (None, *folders)
    )
