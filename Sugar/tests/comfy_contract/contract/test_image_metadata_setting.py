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
"""Exercise Comfy's distinct preview and managed metadata setting contracts."""

from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace

import pytest

from sugarcubes.comfy.image_metadata import (
    managed_metadata_enabled,
    preview_metadata_reader,
)


def test_preview_retains_its_arguments_and_managed_saves_read_current_host_state(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Preview flags follow their bound argument object; managed saves disable for literal True."""
    host = ModuleType("comfy.cli_args")
    arguments = SimpleNamespace(disable_metadata=False)
    setattr(host, "args", arguments)
    monkeypatch.setitem(sys.modules, "comfy.cli_args", host)
    preview = preview_metadata_reader()
    assert preview() and managed_metadata_enabled()
    arguments.disable_metadata = 1
    assert not preview() and managed_metadata_enabled()
    setattr(host, "args", SimpleNamespace(disable_metadata=True))
    arguments.disable_metadata = False
    assert preview() and not managed_metadata_enabled()
    del arguments.disable_metadata
    with pytest.raises(AttributeError):
        preview()
    monkeypatch.setitem(sys.modules, "comfy.cli_args", None)
    assert managed_metadata_enabled()
    with pytest.raises(ImportError):
        preview_metadata_reader()
