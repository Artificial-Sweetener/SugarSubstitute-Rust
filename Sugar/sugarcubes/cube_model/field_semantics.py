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
"""Classify fields for shared relation and primary seed semantics."""

from __future__ import annotations

import re
from collections.abc import Mapping

_SEMANTIC_ALIASES = {
    "noise_seed": "seed",
    "sampler": "sampler_name",
    "sampling_method": "sampler_name",
    "cfg_scale": "cfg",
    "guidance_scale": "cfg",
}


def field_meaning(input_name: str) -> str:
    """Name what an input means across Cubes, as the page groups fields into overrides."""

    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", input_name).strip().lower()
    normalized = re.sub(r"[^a-z0-9]+", "_", spaced).strip("_")
    return _SEMANTIC_ALIASES.get(normalized, normalized)


def primary_seed_inputs(inputs: Mapping[str, object]) -> list[str]:
    """Prefer exact native seed spellings before normalized aliases."""

    priority = {"seed": 0, "noise_seed": 1}
    return sorted(
        (
            name
            for name in inputs
            if isinstance(name, str) and field_meaning(name) == "seed"
        ),
        key=lambda name: priority.get(name, 2),
    )
