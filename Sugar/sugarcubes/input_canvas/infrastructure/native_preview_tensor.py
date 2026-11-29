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
"""Validate native image and mask samples returned by Comfy's input codecs."""

from __future__ import annotations

from collections.abc import Sequence
from importlib import import_module
from typing import Protocol, Self, cast

import numpy as np
import numpy.typing as npt


class _DecodedPreviewTensor(Protocol):
    """Read the tensor operations shared by Comfy's image and mask previews."""

    @property
    def shape(self) -> Sequence[int]:
        """Expose native batch and pixel geometry."""

    def detach(self) -> Self:
        """Detach the decoded samples from the native computation."""

    def cpu(self) -> Self:
        """Move the samples to CPU memory."""

    def float(self) -> Self:
        """Use floating-point precision supported by NumPy."""

    def numpy(self) -> npt.NDArray[np.float32]:
        """Expose the decoded samples to the pixel encoder."""


class NativePreviewTensor:
    """Retain a validated native tensor until the preview needs its shape or samples."""

    def __init__(self, value: object, invalid_value: str) -> None:
        """Validate against the tensor class present when the codec returns its result."""
        tensor_type: object = getattr(import_module("torch"), "Tensor", None)
        if not isinstance(tensor_type, type) or not isinstance(value, tensor_type):
            raise RuntimeError(invalid_value)
        self._value = cast(_DecodedPreviewTensor, value)

    @property
    def shape(self) -> tuple[int, ...]:
        """Read the current geometry before a feature allocates decoded pixels."""
        return tuple(self._value.shape)

    def samples(self) -> npt.NDArray[np.float32]:
        """Materialize CPU float samples in the native conversion order."""
        return self._value.detach().cpu().float().numpy()
