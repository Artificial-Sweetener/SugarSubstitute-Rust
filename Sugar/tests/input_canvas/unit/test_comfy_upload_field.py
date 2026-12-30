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
"""Verify which ComfyUI fields count as a picture upload."""

from __future__ import annotations

import pytest

from sugarcubes.input_canvas.infrastructure.comfy_upload_field import (
    field_choices,
    takes_picture_upload,
)


@pytest.mark.parametrize(
    ("definition", "taken"),
    [
        ((["a.png"], {"image_upload": True}), True),
        (("COMBO", {"image_upload": True, "options": ["a.png"]}), True),
        (("COMBO", {"image_upload": True, "remote": {"route": "/files"}}), True),
        ((["a.png"], {"image_upload": True, "image_folder": "output"}), False),
        ((["a.png"], {}), False),
        # ComfyUI's Painter keeps its own drawing in an uploading text field.
        (("STRING", {"image_upload": True, "widgetType": "PAINTER"}), False),
        ("STRING", False),
        (None, False),
    ],
)
def test_only_a_choice_of_files_takes_an_uploaded_picture(
    definition: object, taken: bool
) -> None:
    """A field uploads pictures when ComfyUI itself would offer the upload."""
    assert takes_picture_upload(definition, ("input",)) is taken


def test_choices_are_read_from_both_declared_forms() -> None:
    """A plain list and the named form declare the same choices."""
    assert field_choices((["red", "alpha"],)) == ("red", "alpha")
    assert field_choices(("COMBO", {"options": ["red", "alpha"]})) == ("red", "alpha")
    assert field_choices(("STRING", {"options": ["red"]})) is None
