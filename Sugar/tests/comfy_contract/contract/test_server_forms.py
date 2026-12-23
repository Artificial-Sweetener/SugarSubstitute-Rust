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
"""Pin the distinct server forms for extension installation and live queue commands."""

from __future__ import annotations

import sys
from collections.abc import Callable
from types import ModuleType, SimpleNamespace

import pytest
from aiohttp import web

from sugarcubes.backend.project_folder_routes import register_project_folder_route
from sugarcubes.backend.queue_order_routes import _comfy_queue
from sugarcubes.backend.responses import BackendError
from sugarcubes.comfy.installed_runtime import installed_execution_module
from sugarcubes.danbooru.integration import install_danbooru
from sugarcubes.execution.spatial_probe_http import install_spatial_probe_routes
from sugarcubes.frontend_assets import install_canvas_module_mime
from sugarcubes.model_library.integration import install_model_library
from sugarcubes.output_saving.integration import install_output_saving


def test_installers_accept_a_server_or_its_instance_and_preserve_explicit_absence() -> (
    None
):
    """Registration reuses the supplied app and treats a present, empty singleton as unavailable."""
    app = web.Application()
    direct = SimpleNamespace(app=app)
    install_canvas_module_mime(direct, "SugarCubes")
    middleware = app.middlewares[0]
    install_canvas_module_mime(SimpleNamespace(instance=direct), "SugarCubes")
    assert list(app.middlewares) == [middleware]
    with pytest.raises(RuntimeError, match="frontend application is unavailable"):
        install_canvas_module_mime(
            SimpleNamespace(instance=None, app=app), "SugarCubes"
        )


def test_queue_reorder_requires_the_installed_singleton_and_observes_replacement(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Queue commands consult the currently installed singleton on every request."""
    monkeypatch.delitem(sys.modules, "server", raising=False)
    with pytest.raises(BackendError) as absent:
        _comfy_queue()
    assert absent.value.status == 503
    module = ModuleType("server")
    monkeypatch.setitem(sys.modules, "server", module)
    direct = SimpleNamespace(prompt_queue=object())
    monkeypatch.setattr(module, "PromptServer", direct, raising=False)
    with pytest.raises(BackendError) as no_singleton:
        _comfy_queue()
    assert no_singleton.value.status == 503
    monkeypatch.setattr(module, "PromptServer", SimpleNamespace(instance=direct))
    assert _comfy_queue() is direct.prompt_queue
    replacement = SimpleNamespace(prompt_queue=object())
    monkeypatch.setattr(module, "PromptServer", SimpleNamespace(instance=replacement))
    assert _comfy_queue() is replacement.prompt_queue


def test_runtime_discovery_observes_replacement_without_importing_execution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Every composition sees the installed execution module and an absent runtime stays absent."""
    monkeypatch.delitem(sys.modules, "execution", raising=False)
    assert installed_execution_module() is None
    assert "execution" not in sys.modules
    for module in (ModuleType("execution"), ModuleType("execution")):
        monkeypatch.setitem(sys.modules, "execution", module)
        assert installed_execution_module() is module


@pytest.mark.parametrize(
    ("install", "order", "message"),
    [
        (
            install_model_library,
            ["app"],
            "Comfy's HTTP application lifecycle is unavailable.",
        ),
        (
            install_danbooru,
            ["app"],
            "Comfy's HTTP application lifecycle is unavailable.",
        ),
        (
            install_output_saving,
            ["app", "prompt_queue"],
            "Comfy's output saving application and queue surfaces are unavailable.",
        ),
    ],
)
def test_installers_preserve_native_resource_read_order_and_feature_errors(
    install: Callable[[object, web.RouteTableDef], object],
    order: list[str],
    message: str,
) -> None:
    """Observe which native resources each feature touches before reporting an unavailable host."""
    calls: list[str] = []

    class MissingResources:
        """Report missing resources while keeping the host's per-field getter order visible."""

        def __getattr__(self, key: str) -> object:
            if key in {"app", "routes", "prompt_queue"}:
                calls.append(key)
                return None
            raise AttributeError(key)

    routes = web.RouteTableDef()
    with pytest.raises(RuntimeError) as result:
        install(SimpleNamespace(instance=MissingResources()), routes)
    assert str(result.value) == message
    assert calls == order
    assert len(routes) == 0


def test_output_saving_names_a_host_without_its_prompt_hook() -> None:
    """A server that cannot run prompt handlers is refused before a runtime is built or bound."""
    host = SimpleNamespace(app=web.Application(), prompt_queue=object())
    routes = web.RouteTableDef()
    with pytest.raises(RuntimeError) as result:
        install_output_saving(host, routes)
    assert str(result.value) == (
        "Comfy's native prompt preparation hook is unavailable."
    )
    assert len(routes) == 0
    assert len(host.app.middlewares) == 0


def test_per_user_routes_are_declared_only_for_a_server_with_user_files() -> None:
    """A server without Comfy's per-user file manager gets no project route and none is half declared."""
    routes = web.RouteTableDef()
    host = SimpleNamespace(user_manager=None)
    register_project_folder_route(routes, host)
    assert len(routes) == 0
    host.user_manager = object()
    register_project_folder_route(routes, host)
    assert [
        (entry.method, entry.path)
        for entry in routes
        if isinstance(entry, web.RouteDef)
    ] == [
        ("GET", "/sugarcubes/projects/folder"),
        ("POST", "/sugarcubes/projects/script/read"),
        ("POST", "/sugarcubes/projects/script/write"),
    ]


@pytest.mark.parametrize("failure", ["missing", "noncallable", "getter error", "none"])
def test_spatial_registration_reads_native_queue_methods_in_order(
    monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    """Reject incomplete queues before declaring a route."""
    methods = (
        "get_current_queue",
        "get_history",
        "delete_history_item",
        "delete_queue_item",
    )
    monkeypatch.setitem(sys.modules, "execution", ModuleType("execution"))
    reads: list[str] = []
    broken: str | None = None
    getter_error = LookupError("native descriptor failed")

    class Queue:
        def __getattr__(self, name: str) -> object:
            reads.append(name)
            if name == broken:
                if failure == "missing":
                    raise AttributeError(name)
                if failure == "getter error":
                    raise getter_error
                return False
            return lambda: pytest.fail("Registration invoked a queue method")

    for index, method in enumerate(methods):
        broken = method if failure != "none" else None
        host = SimpleNamespace(prompt_queue=Queue())
        routes = web.RouteTableDef()
        reads.clear()
        if broken is None:
            install_spatial_probe_routes(host, routes)
            assert reads == list(methods)
            assert len(routes) == 3
            break
        if failure == "getter error":
            with pytest.raises(LookupError) as raised:
                install_spatial_probe_routes(host, routes)
            assert raised.value is getter_error
        else:
            with pytest.raises(
                RuntimeError, match=r"^The Comfy spatial probe queue is unavailable\.$"
            ):
                install_spatial_probe_routes(host, routes)
        assert reads == list(methods[: index + 1])
        assert len(routes) == 0
