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
"""Materialize Cube image outputs through Comfy file conventions and explicit persistence policy."""

from __future__ import annotations

from ..comfy.image_metadata import preview_metadata_reader
from ..comfy.folder_registry import preview_image_registry
from ..comfy.media_directories import ComfyMediaDirectories

import logging
import os
import random
from typing import Literal
from ..output_saving.infrastructure.image_tensors import (
    ImageTensorBatch,
    is_image_tensor_batch,
    iter_tensor_images,
)

from . import CubeOutputArtifact

_logger = logging.getLogger(__name__)


def build_image_output_preview(
    value: object,
    *,
    save_outputs: bool = False,
) -> tuple[dict[str, object], tuple[CubeOutputArtifact, ...]]:
    """Create image artifacts under the workflow instance output policy."""

    if not is_image_tensor_batch(value):
        return {}, ()
    try:
        return _save_preview_images(value, save_outputs=save_outputs)
    except (
        AttributeError,
        ImportError,
        ModuleNotFoundError,
        OSError,
        TypeError,
        ValueError,
    ):
        _logger.exception(
            "Failed to create cube output preview artifact.",
            extra={"value_type": type(value).__qualname__},
        )
        if save_outputs:
            raise
        return {}, ()


def _save_preview_images(
    images: ImageTensorBatch,
    *,
    save_outputs: bool,
) -> tuple[dict[str, object], tuple[CubeOutputArtifact, ...]]:
    """Save images through Comfy's output or temporary image conventions."""

    registry = preview_image_registry()

    metadata_enabled = preview_metadata_reader()
    from PIL.PngImagePlugin import PngInfo

    output_dir = ComfyMediaDirectories(registry).artifact_root(persistent=save_outputs)
    output_type: Literal["temp", "output"] = "output" if save_outputs else "temp"
    filename_prefix = ("SugarCubes_" if save_outputs else "ComfyUI_temp_") + "".join(
        random.choice("abcdefghijklmnopqrstupvxyz") for _ in range(5)
    )
    full_output_folder, filename, counter, subfolder, _ = (
        registry.get_save_image_path(
            filename_prefix,
            output_dir,
            images[0].shape[1],
            images[0].shape[0],
        )
    )
    ui_images: list[dict[str, object]] = []
    artifacts: list[CubeOutputArtifact] = []
    for batch_number, pil_image in enumerate(iter_tensor_images(images)):
        metadata = PngInfo() if metadata_enabled() else None
        filename_with_batch_num = filename.replace("%batch_num%", str(batch_number))
        file_name = f"{filename_with_batch_num}_{counter:05}_.png"
        pil_image.save(
            os.path.join(full_output_folder, file_name),
            pnginfo=metadata,
            compress_level=1,
        )
        image_ref: dict[str, object] = {
            "filename": file_name,
            "subfolder": subfolder,
            "type": output_type,
        }
        ui_images.append(image_ref)
        artifacts.append(
            CubeOutputArtifact(
                filename=file_name,
                subfolder=subfolder,
                type=output_type,
                media_kind="image",
                mime_type="image/png",
                width=pil_image.width,
                height=pil_image.height,
            )
        )
        counter += 1
    return {"images": ui_images}, tuple(artifacts)
