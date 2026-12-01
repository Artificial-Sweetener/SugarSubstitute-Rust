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
"""Describe Playwright's retained screenshot comparison in the snapshot's own coordinates."""

from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageChops


def record_screenshot_differences(output: Path) -> None:
    """Keep the reference dimensions and exact red-highlight region next to each raw diff."""
    for difference in (output / "artifacts").rglob("*-diff.png"):
        snapshot = difference.name.removesuffix("-diff.png")
        reference = difference.with_name(snapshot + "-expected.png")
        actual = difference.with_name(snapshot + "-actual.png")
        if not reference.is_file() or not actual.is_file():
            continue
        try:
            with (
                Image.open(difference) as image,
                Image.open(reference) as expected,
                Image.open(actual) as observed,
            ):
                red, green, blue = image.convert("RGB").split()
                # Playwright's pixelmatch diff uses pure red for a counted change, yellow for antialiasing.
                intensity = ImageChops.subtract(red, ImageChops.lighter(green, blue))
                mask = intensity.point([0] * 255 + [255])
                bounds = mask.getbbox()
                receipt = {
                    "expectedSize": expected.size,
                    "actualSize": observed.size,
                    "diffSize": image.size,
                    "highlightPixels": mask.histogram()[255],
                    "bounds": bounds,
                }
        except (OSError, Image.DecompressionBombError) as error:
            receipt = {"error": str(error)}
        difference.with_suffix(".json").write_text(
            json.dumps(receipt), encoding="utf-8"
        )
