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
"""Read Comfy's metadata privacy setting for image previews and managed saves."""

from __future__ import annotations

import sys
from collections.abc import Callable


def preview_metadata_reader() -> Callable[[], bool]:
    """Bind the current CLI arguments once and read the live flag for each preview image."""
    from comfy.cli_args import args

    return lambda: not args.disable_metadata


def managed_metadata_enabled() -> bool:
    """Honor the server's explicit metadata privacy setting when capturing a queued run."""
    module = sys.modules.get("comfy.cli_args")
    arguments: object = getattr(module, "args", None)
    return getattr(arguments, "disable_metadata", False) is not True
