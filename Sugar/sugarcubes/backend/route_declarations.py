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
"""Name the decorators a backend feature declares its handlers with."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Protocol


class RouteDeclarations(Protocol):
    """The decorators a feature declares its handlers with, whatever table collects them."""

    def get(self, path: str, /) -> Callable[[Any], Any]:
        """Return the GET decorator for this path."""
        ...

    def post(self, path: str, /) -> Callable[[Any], Any]:
        """Return the POST decorator for this path."""
        ...

    def patch(self, path: str, /) -> Callable[[Any], Any]:
        """Return the PATCH decorator for this path."""
        ...

    def delete(self, path: str, /) -> Callable[[Any], Any]:
        """Return the DELETE decorator for this path."""
        ...
