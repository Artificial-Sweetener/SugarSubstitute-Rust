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
"""Read the ordered fields shared by Comfy’s native prompt entries and wire replies."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final, TypeGuard

PRIORITY_SLOT: Final = 0
PROMPT_ID_SLOT: Final = 1
PROMPT_SLOT: Final = 2
EXTRA_DATA_SLOT: Final = 3


def has_prompt_id_slot(entry: object) -> TypeGuard[Sequence[object]]:
    """Accept the historical sequence forms used by saving and spatial cleanup."""
    return (
        isinstance(entry, Sequence)
        and not isinstance(entry, (str, bytes))
        and len(entry) > PROMPT_ID_SLOT
    )


def queued_prompt_id(entry: object) -> str | None:
    """Read an identity once when deciding whether a measurement owns this job."""
    if has_prompt_id_slot(entry):
        identifier = entry[PROMPT_ID_SLOT]
        if isinstance(identifier, str):
            return identifier
    return None
