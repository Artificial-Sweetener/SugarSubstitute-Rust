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
"""Keep host-detected tensor architecture independent of provider lineage labels."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True, slots=True)
class ModelArchitecture:
    """Retain Comfy's exact configuration class and its broader architecture base."""

    base: str
    comfy_class: str
    source: Literal[
        "comfy_tensor_shapes", "lora_tensor_shapes", "lora_header_metadata"
    ] = "comfy_tensor_shapes"
    family: str = ""
    training_hash: str = ""
    layout: str = ""
    variant: str = ""

    @property
    def conversion_needed(self) -> bool | None:
        """Report block remapping for the 40-block Anima target only on complete evidence."""
        if self.base == "Anima" and self.source == "lora_tensor_shapes":
            for prefix in ("anima", "anima-preview", "anima-release"):
                if self.variant == f"{prefix}-28":
                    return True
                if self.variant == f"{prefix}-40":
                    return False
        return None

    def to_payload(self) -> dict[str, str | bool]:
        """Identify tensor detection provenance for every metadata consumer."""
        return {
            "base": self.base,
            "comfyClass": self.comfy_class,
            "source": self.source,
            **({"layout": self.layout} if self.layout else {}),
            **({"variant": self.variant} if self.variant else {}),
            **(
                {"conversionTarget": "anima-2.9b", "conversionNeeded": needed}
                if (needed := self.conversion_needed) is not None
                else {}
            ),
        }


class DamagedModelFile(ValueError):
    """A model file's own content prevents inspection; `reason` says why in plain words."""

    def __init__(self, reason: str) -> None:
        """Keep the plain reason, such as "the file is empty", for the user-facing warning."""
        super().__init__(reason)
        self.reason = reason
