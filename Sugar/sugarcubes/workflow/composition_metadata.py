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
#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
"""Own the composition entry carried inside native Comfy workflow extras."""

from collections.abc import Mapping

COMPOSITION_METADATA_KEY = "sugarcubes_composition"


def read_composition(extra: object) -> Mapping[str, object]:
    """Read the composition mapping while allowing unrelated and older workflow extras."""
    held = extra.get(COMPOSITION_METADATA_KEY) if isinstance(extra, Mapping) else None
    return held if isinstance(held, Mapping) else {}


def composition_entry(fields: Mapping[str, object]) -> dict[str, object]:
    """Embed schema-one authoring fields in the workflow's extra mapping."""
    return {COMPOSITION_METADATA_KEY: {"schema_version": 1, **fields}}
