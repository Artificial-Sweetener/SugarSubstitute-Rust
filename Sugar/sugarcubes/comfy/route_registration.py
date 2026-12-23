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
"""Own every route the pack adds to the installed server: check the host, stage, commit once."""

from __future__ import annotations

from collections.abc import Callable
from enum import Enum
from typing import Any

from aiohttp import web
from aiohttp.abc import AbstractView
from aiohttp.typedefs import Handler

from .installed_runtime import prompt_server_instance
from .server_http import server_application, server_route_table

_RouteHandler = type[AbstractView] | Handler


class RouteHostFault(Enum):
    """Name why the installed server cannot take a route from the pack."""

    NO_INSTANCE = "no-instance"
    NO_APPLICATION = "no-application"
    WRONG_TABLE = "wrong-table"
    MOUNTED = "mounted"
    COLLISION = "collision"
    UNSUPPORTED_ENTRY = "unsupported-entry"


class RouteRegistrationRefused(RuntimeError):
    """Carry the fault and a sentence that names the route or host surface at fault."""

    def __init__(self, fault: RouteHostFault, cause: str) -> None:
        super().__init__(cause)
        self.fault = fault


class StagedRoutes(web.RouteTableDef):
    """Hold one feature's routes away from the host until the whole feature is ready."""

    def __init__(self, host: RouteHost, feature: str) -> None:
        super().__init__()
        self._host = host
        self.feature = feature
        self.committed = False

    def route(
        self, method: str, path: str, **kwargs: Any
    ) -> Callable[[_RouteHandler], _RouteHandler]:
        """Refuse a route the host or the pack already holds before any handler is kept."""
        self._host.claim(self, method, path)
        return super().route(method, path, **kwargs)

    def static(self, prefix: str, path: Any, **kwargs: Any) -> None:
        """Refuse entries the owner cannot check for collisions."""
        raise RouteRegistrationRefused(
            RouteHostFault.UNSUPPORTED_ENTRY,
            f"{self.feature} declared a static folder at {prefix}; "
            "SugarCubes registers handlers only.",
        )


class RouteHost:
    """The installed server's route table, proven able to take routes before a feature runs."""

    def __init__(
        self, instance: object, application: web.Application, table: web.RouteTableDef
    ) -> None:
        self.instance = instance
        self.application = application
        self._table = table
        self._claims: dict[tuple[str, str], StagedRoutes] = {}

    def stage(self, feature: str) -> StagedRoutes:
        """Open an empty table for one feature; nothing reaches the host until it is committed."""
        return StagedRoutes(self, feature)

    def claim(self, stage: StagedRoutes, method: str, path: str) -> None:
        """Give one method and path to one feature, or name who holds it."""
        key = (method.upper(), path)
        holder = self._claims.get(key)
        if holder is not None:
            raise RouteRegistrationRefused(
                RouteHostFault.COLLISION,
                f"{key[0]} {path} is declared twice by SugarCubes "
                f"({holder.feature} and {stage.feature}).",
            )
        owner = _table_owner(self._table, key)
        if owner is not None:
            raise RouteRegistrationRefused(
                RouteHostFault.COLLISION,
                f"{key[0]} {path} is already registered on Comfy's route table by {owner}.",
            )
        self._claims[key] = stage

    def discard(self, stage: StagedRoutes) -> None:
        """Forget a feature that failed; none of its routes reached the host."""
        if stage.committed:
            return
        self._claims = {
            key: holder for key, holder in self._claims.items() if holder is not stage
        }

    def commit(self, stage: StagedRoutes) -> int:
        """Add a whole feature to the host table in declaration order, once."""
        if stage.committed:
            return 0
        entries = [entry for entry in stage if isinstance(entry, web.RouteDef)]
        for entry in entries:
            self._table.route(entry.method, entry.path, **entry.kwargs)(entry.handler)
        stage.committed = True
        return len(entries)


def checked_route_host(prompt_server: object) -> RouteHost:
    """Prove the server can take routes that Comfy will serve, or name what is missing."""
    instance: object = prompt_server_instance(prompt_server)
    if instance is None:
        raise RouteRegistrationRefused(
            RouteHostFault.NO_INSTANCE,
            "Comfy's PromptServer has no running instance.",
        )
    application = server_application(instance)
    if application is None:
        raise RouteRegistrationRefused(
            RouteHostFault.NO_APPLICATION,
            "Comfy's PromptServer has not created its aiohttp application.",
        )
    table = server_route_table(instance)
    if table is None:
        raise RouteRegistrationRefused(
            RouteHostFault.WRONG_TABLE,
            "Comfy's PromptServer.routes is not an aiohttp route table.",
        )
    if _mounted(application, table):
        raise RouteRegistrationRefused(
            RouteHostFault.MOUNTED,
            "Comfy has already mounted its route table; a route added now would never be served.",
        )
    return RouteHost(instance, application, table)


def _mounted(application: web.Application, table: web.RouteTableDef) -> bool:
    """A started application, or one already serving a handler of this table, takes no more."""
    if application.frozen:
        return True
    served = {id(route.handler) for route in application.router.routes()}
    return any(
        isinstance(entry, web.RouteDef) and id(entry.handler) in served
        for entry in table
    )


def _table_owner(table: web.RouteTableDef, key: tuple[str, str]) -> str | None:
    """Name the handler that already answers this method and path on the host table."""
    method, path = key
    for entry in table:
        if (
            isinstance(entry, web.RouteDef)
            and entry.path == path
            and (method == "*" or entry.method.upper() in {method, "*"})
        ):
            handler: object = entry.handler
            module = getattr(handler, "__module__", "an unnamed module")
            name = getattr(handler, "__qualname__", type(handler).__qualname__)
            return f"{module}.{name}"
    return None


__all__ = [
    "RouteHost",
    "RouteHostFault",
    "RouteRegistrationRefused",
    "StagedRoutes",
    "checked_route_host",
]
