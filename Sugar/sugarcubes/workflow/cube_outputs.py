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
"""Translate independent Cube output choices to and from native workflow properties."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass

_SAVE = "sugarcubes_save_outputs"
_PUBLISH = "sugarcubes_publish_outputs"


@dataclass(frozen=True, slots=True)
class CubeOutputChoices:
    """Only explicit false disables an output choice in a saved workflow."""

    save: bool = True
    publish: bool = True

    @classmethod
    def from_node(cls, node: Mapping[str, object]) -> CubeOutputChoices:
        """Read one instance without changing its graph or embedded definition."""
        properties = node.get("properties")
        if not isinstance(properties, Mapping):
            return cls()
        return cls(
            save=properties.get(_SAVE) is not False,
            publish=properties.get(_PUBLISH) is not False,
        )

    def properties(self) -> dict[str, bool]:
        """Persist only overrides when materializing a new native instance."""
        result: dict[str, bool] = {}
        if not self.save:
            result[_SAVE] = False
        if not self.publish:
            result[_PUBLISH] = False
        return result
