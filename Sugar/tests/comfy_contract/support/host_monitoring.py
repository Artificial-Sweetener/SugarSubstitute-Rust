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
"""Acquire a CPython monitor slot within the disposable compatibility host."""

import sys


def reserve_monitor(name: str) -> int:
    """Reserve an available CPython monitoring tool in the disposable host interpreter."""
    monitor = sys.monitoring
    tool = next(
        index for index in (3, 4, 2, 1, 0, 5) if monitor.get_tool(index) is None
    )
    monitor.use_tool_id(tool, name)
    return tool
