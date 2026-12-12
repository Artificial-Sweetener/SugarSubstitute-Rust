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
"""Recognize non-file device components in portable Windows names."""

from __future__ import annotations

import re

_DEVICE = re.compile(r"(?:con|prn|aux|nul|(?:com|lpt)[0-9¹²³])", re.IGNORECASE)
_UNSAFE = re.compile(r'[<>:"|?*\x00-\x1f]')


def is_windows_device(component: str) -> bool:
    """Reserve the first stem even with an extension or spaces before its first dot."""

    return _DEVICE.fullmatch(component.partition(".")[0].rstrip(" ")) is not None


def unsafe_windows_name(component: str) -> bool:
    """Check device and character restrictions common to Cube path components."""

    return is_windows_device(component) or _UNSAFE.search(component) is not None
