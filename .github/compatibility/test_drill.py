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
"""Verify that each route drill removes one public address and leaves every other mounted."""

from __future__ import annotations

import json
import tempfile
import unittest
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import NamedTuple

from drill import ROOT_ROUTE_DRILLS, hide_api_alias, verify_root_route

# The mounting block of PromptServer.add_routes, as every supported core spells it.
SERVER = """
def add_routes(self):
    api_routes = web.RouteTableDef()
    for route in self.routes:
        if isinstance(route, web.RouteDef):
            api_routes.route(route.method, "/api" + route.path)(route.handler, **route.kwargs)
    self.app.add_routes(api_routes)
    self.app.add_routes(self.routes)
"""
ROUTES = (
    ("DELETE", "/sugarcubes"),
    ("DELETE", "/sugarcubes/repos"),
    ("GET", "/sugarcubes/identity_policy"),
)


class RouteDef(NamedTuple):
    """Stand in for aiohttp's route definition."""

    method: str
    path: str
    handler: object
    kwargs: dict[str, object]


class RouteTableDef(list[RouteDef]):
    """Stand in for aiohttp's route table."""

    def route(self, method: str, path: str) -> Callable[..., object]:
        """Return the decorator that appends one definition."""

        def register(handler: object, **kwargs: object) -> object:
            self.append(RouteDef(method, path, handler, kwargs))
            return handler

        return register


class Application:
    """Record the addresses a server mounts."""

    def __init__(self) -> None:
        self.mounted: list[tuple[str, str]] = []

    def add_routes(self, routes: list[RouteDef]) -> None:
        """Mount every definition of one table."""
        self.mounted.extend((route.method, route.path) for route in routes)


def mounted(source: str) -> set[tuple[str, str]]:
    """Run one server source's mounting block and return the addresses it serves."""
    web = SimpleNamespace(RouteDef=RouteDef, RouteTableDef=RouteTableDef)
    scope: dict[str, object] = {"web": web}
    exec(source, scope)  # noqa: S102 - the source is this module's own fixture
    table = RouteTableDef()
    for method, path in ROUTES:
        table.route(method, path)(object())
    server = SimpleNamespace(routes=table, app=Application())
    add_routes = scope["add_routes"]
    assert callable(add_routes)
    add_routes(server)
    return set(server.app.mounted)


class RouteDrills(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.core = Path(self.folder.name)
        (self.core / "server.py").write_text(SERVER, encoding="utf-8")
        self.intact = mounted(SERVER)

    def edited(self) -> set[tuple[str, str]]:
        return mounted((self.core / "server.py").read_text(encoding="utf-8"))

    def test_the_intact_server_mounts_every_route_under_both_prefixes(self) -> None:
        self.assertEqual(
            self.intact,
            {*ROUTES, *((method, "/api" + path) for method, path in ROUTES)},
        )

    def test_each_root_drill_removes_only_the_address_it_names(self) -> None:
        for name, (hide, address) in ROOT_ROUTE_DRILLS.items():
            with self.subTest(name):
                (self.core / "server.py").write_text(SERVER, encoding="utf-8")
                hide(self.core, "DELETE", "/sugarcubes")
                self.assertEqual(
                    self.intact - self.edited(), {("DELETE", address)}, name
                )

    def test_a_hidden_prefixed_alias_is_mounted_outside_the_namespace(self) -> None:
        hide_api_alias(self.core, "GET", "/sugarcubes/identity_policy")
        self.assertEqual(self.edited() - self.intact, {("GET", "/compatibility-drill")})

    def test_the_supported_routes_survive_removal_of_legacy_mounts(self) -> None:
        api_only = SERVER.replace("    self.app.add_routes(self.routes)", "")
        expected = {(method, "/api" + path) for method, path in ROUTES}
        self.assertEqual(mounted(api_only), expected)
        (self.core / "server.py").write_text(api_only, encoding="utf-8")
        hide_api_alias(self.core, "DELETE", "/sugarcubes")
        self.assertEqual(expected - self.edited(), {("DELETE", "/api/sugarcubes")})

    def test_a_core_that_mounts_differently_is_refused_and_left_alone(self) -> None:
        unknown = "def add_routes(self):\n    self.app.router.add_routes(self.routes)\n"
        owner = self.core / "server.py"
        owner.write_text(unknown, encoding="utf-8")
        with self.assertRaises(ValueError):
            hide_api_alias(self.core, "DELETE", "/sugarcubes")
        self.assertEqual(owner.read_text(encoding="utf-8"), unknown)

    def routing(
        self,
        differences: list[str],
        changes: dict[str, object],
        dispatched: dict[str, str | None] | None,
    ) -> None:
        registrations = {f"{method} {path}": "handler" for method, path in ROUTES}
        states: list[dict[str, object]] = [
            {
                "registrations": registrations,
                "registrationChanges": changes,
                "differences": dict.fromkeys(differences, {}),
            }
        ]
        if dispatched is not None:
            states.append(
                {
                    "routes": len(ROUTES),
                    "examined": len(ROUTES),
                    "differences": {
                        request: {
                            "expected": {"handler": "cube_routes.py#delete_cube"},
                            "observed": {"handler": handler},
                        }
                        for request, handler in dispatched.items()
                    },
                }
            )
        (self.core / "scenario-host-states.json").write_text(
            json.dumps([{"control": [], "observed": states}]), encoding="utf-8"
        )

    def test_the_drill_passes_only_when_its_own_address_alone_failed(self) -> None:
        own = "DELETE /sugarcubes | DELETE /api/sugarcubes"
        bare = "DELETE /sugarcubes | DELETE /sugarcubes"
        neighbor = "DELETE /sugarcubes/repos | DELETE /api/sugarcubes/repos"
        missed = {own: "web_urldispatcher.py#SystemRoute._handle"}
        self.routing([own], {}, missed)
        verify_root_route(self.core, "/api/sugarcubes")
        changed = {"DELETE /sugarcubes": {"expected": "x", "observed": None}}
        for differences, changes, dispatched in (
            ([], {}, missed),
            ([bare], {}, missed),
            ([own, neighbor], {}, missed),
            ([own], changed, missed),
            ([own], {}, None),
            ([own], {}, {}),
            ([own], {}, {bare: None}),
            ([own], {}, {**missed, neighbor: None}),
            ([own], {}, {own: "cube_routes.py#delete_cube"}),
        ):
            with self.subTest(
                differences=differences, changes=changes, dispatched=dispatched
            ):
                self.routing(differences, changes, dispatched)
                with self.assertRaises(RuntimeError):
                    verify_root_route(self.core, "/api/sugarcubes")


if __name__ == "__main__":
    unittest.main()
