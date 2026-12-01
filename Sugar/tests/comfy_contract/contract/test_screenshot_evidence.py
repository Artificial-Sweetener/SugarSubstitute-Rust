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
"""Verify how the installed-host runner describes a visual regression for offline repair."""

from pathlib import Path
import json

from PIL import Image

from tools.compatibility.screenshot_evidence import record_screenshot_differences


def test_changed_bounds_use_red_diff_pixels_and_keep_both_sizes(tmp_path: Path) -> None:
    """Exclude grayscale background and yellow antialias hints from exact screenshot coordinates."""
    folder = tmp_path / "artifacts" / "case"
    folder.mkdir(parents=True)
    Image.new("RGB", (4, 3)).save(folder / "card-expected.png")
    Image.new("RGB", (6, 3)).save(folder / "card-actual.png")
    diff = Image.new("RGB", (6, 3), "white")
    diff.putpixel((0, 0), (255, 255, 0))
    diff.putpixel((1, 1), (255, 0, 0))
    diff.putpixel((4, 2), (255, 0, 0))
    diff.save(folder / "card-diff.png")
    record_screenshot_differences(tmp_path)
    assert json.loads((folder / "card-diff.json").read_bytes()) == {
        "expectedSize": [4, 3],
        "actualSize": [6, 3],
        "diffSize": [6, 3],
        "highlightPixels": 2,
        "bounds": [1, 1, 5, 3],
    }
    (folder / "card-diff.png").write_bytes(b"incomplete capture")
    record_screenshot_differences(tmp_path)
    assert "error" in json.loads((folder / "card-diff.json").read_bytes())
