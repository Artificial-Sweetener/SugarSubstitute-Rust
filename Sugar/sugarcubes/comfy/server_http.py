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
"""Read the installed server's live aiohttp surfaces and its structural decorator registry."""

from __future__ import annotations

from collections.abc import Callable
from typing import Protocol, cast

from aiohttp import web


class NativeRouteDecorators(Protocol):
    """Describe the native route decorators used to register handlers on a structural server."""

    def get(self, path: str, /) -> Callable[[object], object]: 
        """Return the native GET decorator for this path."""
        ...
    def post(self, path: str, /) -> Callable[[object], object]: 
        """Return the native POST decorator for this path."""
        ...
    def patch(self, path: str, /) -> Callable[[object], object]: 
        """Return the native PATCH decorator for this path."""
        ...
    def delete(self, path: str, /) -> Callable[[object], object]: 
        """Return the native DELETE decorator for this path."""
        ...


def server_application(prompt_server: object) -> web.Application | None:
    """Read the current aiohttp application at the point the installer requires it."""
    value: object = getattr(prompt_server, "app", None)
    return value if isinstance(value, web.Application) else None


def server_route_table(prompt_server: object) -> web.RouteTableDef | None:
    """Return the concrete live route table required by aiohttp feature installers."""
    value: object = getattr(prompt_server, "routes", None)
    return value if isinstance(value, web.RouteTableDef) else None


def required_route_decorators(prompt_server: object) -> NativeRouteDecorators:
    """Retain structural decorators and the host's AttributeError for an absent registry."""
    return cast(NativeRouteDecorators, getattr(prompt_server, "routes"))
