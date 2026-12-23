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
"""Pin what the route owner checks on the host before a route of the pack reaches it."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from aiohttp import web

from sugarcubes.comfy.route_registration import (
    RouteHostFault,
    RouteRegistrationRefused,
    checked_route_host,
)


async def _native(request: web.Request) -> web.Response:
    """Stand in for a handler Comfy registered itself."""
    return web.Response(text="native")


async def _ours(request: web.Request) -> web.Response:
    """Stand in for a handler of the pack."""
    return web.Response(text="ours")


async def _theirs(request: web.Request) -> web.Response:
    """Stand in for a handler of another custom node."""
    return web.Response(text="theirs")


def _comfy_host() -> SimpleNamespace:
    """A server as Comfy presents it while custom nodes load: core routes declared, none mounted."""
    routes = web.RouteTableDef()
    routes.get("/prompt")(_native)
    return SimpleNamespace(app=web.Application(), routes=routes)


def _mount(host: SimpleNamespace) -> None:
    """Mount the table under both public prefixes, the way PromptServer.add_routes does."""
    under_api = web.RouteTableDef()
    for entry in host.routes:
        assert isinstance(entry, web.RouteDef)
        under_api.route(entry.method, "/api" + entry.path)(entry.handler)
    host.app.add_routes(under_api)
    host.app.add_routes(host.routes)


def _declared(table: web.RouteTableDef) -> list[tuple[str, str]]:
    return [
        (entry.method, entry.path) for entry in table if isinstance(entry, web.RouteDef)
    ]


def _refusal(host: object) -> RouteRegistrationRefused:
    with pytest.raises(RouteRegistrationRefused) as raised:
        checked_route_host(host)
    return raised.value


def test_a_server_class_and_its_instance_resolve_to_the_same_table() -> None:
    """Installation is handed the class; the instance it carries holds the application and table."""
    host = _comfy_host()
    for form in (host, SimpleNamespace(instance=host)):
        checked = checked_route_host(form)
        assert checked.instance is host
        assert checked.application is host.app


@pytest.mark.parametrize(
    ("host", "fault", "cause"),
    [
        (
            SimpleNamespace(instance=None),
            RouteHostFault.NO_INSTANCE,
            "Comfy's PromptServer has no running instance.",
        ),
        (
            SimpleNamespace(routes=web.RouteTableDef()),
            RouteHostFault.NO_APPLICATION,
            "Comfy's PromptServer has not created its aiohttp application.",
        ),
        (
            SimpleNamespace(app=object(), routes=web.RouteTableDef()),
            RouteHostFault.NO_APPLICATION,
            "Comfy's PromptServer has not created its aiohttp application.",
        ),
        (
            SimpleNamespace(app=web.Application()),
            RouteHostFault.WRONG_TABLE,
            "Comfy's PromptServer.routes is not an aiohttp route table.",
        ),
        (
            SimpleNamespace(app=web.Application(), routes=[]),
            RouteHostFault.WRONG_TABLE,
            "Comfy's PromptServer.routes is not an aiohttp route table.",
        ),
    ],
)
def test_an_unready_host_is_refused_with_the_surface_that_is_missing(
    host: object, fault: RouteHostFault, cause: str
) -> None:
    """Each absent surface has its own fault and sentence, read before a feature is composed."""
    refusal = _refusal(host)
    assert refusal.fault is fault
    assert str(refusal) == cause


def test_a_table_comfy_already_mounted_is_refused() -> None:
    """A route declared after PromptServer.add_routes would sit in the table and never be served."""
    host = _comfy_host()
    _mount(host)
    refusal = _refusal(host)
    assert refusal.fault is RouteHostFault.MOUNTED
    assert str(refusal) == (
        "Comfy has already mounted its route table; a route added now would never be served."
    )


def test_a_started_application_is_refused_even_with_an_empty_table() -> None:
    """An application aiohttp froze at start takes no further routes whatever its table holds."""
    host = SimpleNamespace(app=web.Application(), routes=web.RouteTableDef())
    host.app.freeze()
    assert _refusal(host).fault is RouteHostFault.MOUNTED


def test_nothing_reaches_the_host_until_a_whole_feature_is_committed() -> None:
    """Staged routes stay off the host table; a commit adds them once, in declaration order."""
    host = _comfy_host()
    checked = checked_route_host(host)
    stage = checked.stage("cube library")
    stage.get("/sugarcubes/status")(_ours)
    stage.post("/sugarcubes/repos")(_ours)
    stage.delete("/sugarcubes")(_ours)
    assert _declared(host.routes) == [("GET", "/prompt")]

    assert checked.commit(stage) == 3
    assert checked.commit(stage) == 0
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        ("GET", "/sugarcubes/status"),
        ("POST", "/sugarcubes/repos"),
        ("DELETE", "/sugarcubes"),
    ]


def test_a_discarded_feature_leaves_the_host_and_later_features_untouched() -> None:
    """A failed feature frees what it declared and adds nothing."""
    host = _comfy_host()
    checked = checked_route_host(host)
    failed = checked.stage("spatial measurement")
    failed.post("/sugarcubes/v2/executions/spatial/prepare")(_ours)
    checked.discard(failed)

    retried = checked.stage("spatial measurement")
    retried.post("/sugarcubes/v2/executions/spatial/prepare")(_ours)
    assert checked.commit(retried) == 1
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        ("POST", "/sugarcubes/v2/executions/spatial/prepare"),
    ]


@pytest.mark.parametrize(
    "declare",
    ["get", "post", "put", "patch", "delete", "head", "options", "route", "view"],
)
def test_every_decorator_refuses_a_route_the_host_already_holds(declare: str) -> None:
    """Whichever aiohttp decorator a feature uses, a held method and path is refused by name."""
    method = {"route": "GET", "view": "*"}.get(declare, declare.upper())
    host = _comfy_host()
    host.routes.route(method, "/sugarcubes/status")(_theirs)
    stage = checked_route_host(host).stage("cube library")
    with pytest.raises(RouteRegistrationRefused) as raised:
        if declare == "route":
            stage.route("GET", "/sugarcubes/status")
        else:
            getattr(stage, declare)("/sugarcubes/status")
    assert raised.value.fault is RouteHostFault.COLLISION
    assert str(raised.value) == (
        f"{method} /sugarcubes/status is already registered on Comfy's route table by "
        f"{__name__}._theirs."
    )
    assert len(stage) == 0


def test_a_catch_all_handler_on_the_host_holds_every_method_of_its_path() -> None:
    """A view or any-method route already answers the path, so a method added to it is unreachable."""
    host = _comfy_host()
    host.routes.view("/sugarcubes/status")(_theirs)
    stage = checked_route_host(host).stage("cube library")
    with pytest.raises(RouteRegistrationRefused) as raised:
        stage.get("/sugarcubes/status")
    assert raised.value.fault is RouteHostFault.COLLISION


def test_two_features_of_the_pack_cannot_declare_the_same_route() -> None:
    """A second declaration is refused whether or not the first feature has been committed."""
    host = _comfy_host()
    checked = checked_route_host(host)
    library = checked.stage("cube library")
    library.get("/sugarcubes/status")(_ours)
    for committed in (False, True):
        if committed:
            checked.commit(library)
        with pytest.raises(RouteRegistrationRefused) as raised:
            checked.stage("model library").get("/sugarcubes/status")
        assert raised.value.fault is RouteHostFault.COLLISION
        assert str(raised.value) == (
            "GET /sugarcubes/status is declared twice by SugarCubes "
            "(cube library and model library)."
        )


def test_a_static_folder_is_refused() -> None:
    """The owner checks handlers by method and path; a folder mount has neither."""
    stage = checked_route_host(_comfy_host()).stage("cube library")
    with pytest.raises(RouteRegistrationRefused) as raised:
        stage.static("/sugarcubes/files", ".")
    assert raised.value.fault is RouteHostFault.UNSUPPORTED_ENTRY
    assert len(stage) == 0


def test_a_second_copy_of_the_pack_is_refused_where_aiohttp_would_stop_comfy() -> None:
    """Without the owner a repeated route reaches Comfy's mount and aiohttp refuses to start it."""
    unguarded = _comfy_host()
    for _copy in range(2):
        unguarded.routes.get("/sugarcubes/status")(_ours)
    with pytest.raises(RuntimeError, match="Added route will never be executed"):
        _mount(unguarded)

    host = _comfy_host()
    first = checked_route_host(host)
    stage = first.stage("cube library")
    stage.get("/sugarcubes/status")(_ours)
    first.commit(stage)
    with pytest.raises(RouteRegistrationRefused) as raised:
        checked_route_host(host).stage("cube library").get("/sugarcubes/status")
    assert raised.value.fault is RouteHostFault.COLLISION
    _mount(host)
    assert sum(1 for route in host.app.router.routes() if route.handler is _ours) == 4
