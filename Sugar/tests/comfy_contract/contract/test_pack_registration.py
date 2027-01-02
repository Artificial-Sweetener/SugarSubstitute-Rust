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
"""Pin what the pack leaves on a server when its features register, fail or are asked again."""

from __future__ import annotations

import logging
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import cast

import pytest
from aiohttp import web

from sugarcubes import host_registration
from sugarcubes.host_registration import (
    FeatureOutcome,
    PackRegistration,
    pack_registration,
    register_pack,
)
from sugarcubes.output_saving import integration as output_saving
from sugarcubes.output_saving.infrastructure.runtime import OutputSavingRuntime

_CORE = [
    ("POST", "/sugarcubes/v2/outputs/save"),
    ("POST", "/sugarcubes/v2/canvas-inputs/preview"),
    ("POST", "/sugarcubes/v2/canvas-inputs/prepare"),
    ("GET", "/sugarcubes/status"),
]
_SPATIAL = [("POST", "/sugarcubes/v2/executions/spatial/prepare")]
_MODELS = [("GET", "/sugarcubes/models")]
_DANBOORU = [("GET", "/sugarcubes/danbooru/tags")]


async def _handler(request: web.Request) -> web.Response:
    """Stand in for every handler a feature declares."""
    return web.Response()


async def _native(request: web.Request) -> web.Response:
    """Stand in for a handler Comfy registered itself."""
    return web.Response()


class Features:
    """Replace each feature with one route and a record of what the composition did with it."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Install the recording features on the composition under test."""
        self.calls: list[str] = []
        self.fail: dict[str, Exception] = {}
        self.table_at_activation: list[tuple[str, str]] = []
        self.host: SimpleNamespace | None = None
        replacements: dict[str, Callable[..., object]] = {
            "installed_execution_module": lambda: ModuleType("execution"),
            "install_canvas_module_mime": lambda server, name: self._ran("mime"),
            "install_output_saving": self._output_saving,
            "install_input_previews": lambda routes: self._declare(
                "previews", routes, _CORE[1]
            ),
            "build_backend_services": self._services,
            "install_prepared_input_route": lambda routes, prepare: self._declare(
                "prepared", routes, _CORE[2]
            ),
            "register_routes": lambda routes, services, server: self._declare(
                "library", routes, _CORE[3]
            ),
            "set_active_backend_services": lambda services: self._activated("active"),
            "follow_host_start": lambda server, services: self._activated("follow"),
            "install_spatial_probe_routes": lambda server, routes: self._declare(
                "spatial", routes, _SPATIAL[0]
            ),
            "install_model_library": lambda server, routes: self._declare(
                "models", routes, _MODELS[0]
            ),
            "install_danbooru": lambda server, routes: self._declare(
                "danbooru", routes, _DANBOORU[0]
            ),
        }
        for name, replacement in replacements.items():
            monkeypatch.setattr(host_registration, name, replacement)

    def _ran(self, step: str) -> None:
        self.calls.append(step)
        if step in self.fail:
            raise self.fail[step]

    def _declare(
        self, step: str, routes: web.RouteTableDef, route: tuple[str, str]
    ) -> None:
        self._ran(step)
        routes.route(*route)(_handler)

    def _output_saving(
        self, server: object, routes: web.RouteTableDef
    ) -> SimpleNamespace:
        self._declare("saving", routes, _CORE[0])
        return SimpleNamespace(
            runtime=SimpleNamespace(policy=None),
            withdraw=lambda: self.calls.append("saving withdrawn"),
        )

    def _services(self, root: Path, *, execution_port: object) -> SimpleNamespace:
        self._ran("services")
        return SimpleNamespace(
            execution=SimpleNamespace(project_prepared_inputs=object())
        )

    def _activated(self, step: str) -> None:
        assert self.host is not None
        self.table_at_activation = _declared(self.host.routes)
        self.calls.append(step)


def _comfy_host() -> SimpleNamespace:
    """A server as Comfy presents it while custom nodes load: core routes declared, none mounted."""
    routes = web.RouteTableDef()
    routes.get("/prompt")(_native)
    return SimpleNamespace(app=web.Application(), routes=routes)


def _declared(table: web.RouteTableDef) -> list[tuple[str, str]]:
    return [
        (entry.method, entry.path) for entry in table if isinstance(entry, web.RouteDef)
    ]


def _register(features: Features, host: SimpleNamespace) -> PackRegistration:
    features.host = host
    return register_pack(host, Path("pack"), "SugarCubes")


def _failures(registration: PackRegistration) -> dict[str, str | None]:
    return {outcome.feature: outcome.failure for outcome in registration.features}


def test_a_cold_start_commits_each_feature_whole_and_activates_after_its_routes(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Routes reach Comfy's table per feature in declaration order; host bindings follow them."""
    features = Features(monkeypatch)
    host = _comfy_host()
    registration = _register(features, host)

    assert registration == PackRegistration(
        None,
        (
            FeatureOutcome("canvas modules", True, 0),
            FeatureOutcome("the cube library and execution", True, 4),
            FeatureOutcome("spatial measurement", False, 1),
            FeatureOutcome("the model library", True, 1),
            FeatureOutcome("Danbooru prompts", False, 1),
        ),
    )
    assert registration.complete
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        *_CORE,
        *_SPATIAL,
        *_MODELS,
        *_DANBOORU,
    ]
    assert features.table_at_activation == [("GET", "/prompt"), *_CORE]
    assert features.calls == [
        "mime",
        "saving",
        "previews",
        "services",
        "prepared",
        "library",
        "active",
        "follow",
        "spatial",
        "models",
        "danbooru",
    ]
    assert pack_registration(host) is registration
    assert caplog.records == []


def test_a_repeat_on_the_same_server_adds_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A second import of the pack in one process returns the first result untouched."""
    features = Features(monkeypatch)
    host = _comfy_host()
    first = _register(features, host)
    table = _declared(host.routes)
    features.calls.clear()

    assert _register(features, SimpleNamespace(instance=host)) is first
    assert _declared(host.routes) == table
    assert features.calls == []


def test_a_repeat_after_comfy_mounted_its_table_is_still_the_first_result(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Once registered, a later call is answered from the record and never reads the mounted table."""
    features = Features(monkeypatch)
    host = _comfy_host()
    first = _register(features, host)
    host.app.add_routes(host.routes)
    assert _register(features, host) is first


@pytest.mark.parametrize("step", ["saving", "previews", "services", "library"])
def test_a_required_feature_that_fails_leaves_none_of_its_routes_and_no_binding(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, step: str
) -> None:
    """Whichever step fails, the feature's routes stay off the host and the others register."""
    features = Features(monkeypatch)
    features.fail[step] = OSError("The cube library folder is unreadable.")
    host = _comfy_host()
    with caplog.at_level(logging.WARNING):
        registration = _register(features, host)

    assert not registration.complete
    assert _failures(registration) == {
        "canvas modules": None,
        "the cube library and execution": "OSError: The cube library folder is unreadable.",
        "spatial measurement": None,
        "the model library": None,
        "Danbooru prompts": None,
    }
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        *_SPATIAL,
        *_MODELS,
        *_DANBOORU,
    ]
    assert "active" not in features.calls and "follow" not in features.calls
    assert ("saving withdrawn" in features.calls) == (step != "saving")
    [record] = caplog.records
    assert record.levelno == logging.ERROR
    assert record.getMessage() == (
        "SugarCubes: the cube library and execution failed to register and none of its "
        "routes were added: The cube library folder is unreadable."
    )
    assert record.exc_info
    assert record.exc_info[1] is features.fail[step]


def test_a_host_binding_that_fails_after_the_routes_is_reported_with_what_was_added(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Routes already in Comfy's table are counted, the failure is named and later features still run."""
    features = Features(monkeypatch)

    def refuse(server: object, services: object) -> None:
        raise AttributeError("PromptServer has no start method to follow.")

    monkeypatch.setattr(host_registration, "follow_host_start", refuse)
    host = _comfy_host()
    with caplog.at_level(logging.WARNING):
        registration = _register(features, host)

    assert not registration.complete
    assert registration.features[1] == FeatureOutcome(
        "the cube library and execution",
        True,
        4,
        "AttributeError: PromptServer has no start method to follow.",
    )
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        *_CORE,
        *_SPATIAL,
        *_MODELS,
        *_DANBOORU,
    ]
    [record] = caplog.records
    assert record.getMessage() == (
        "SugarCubes: the cube library and execution added 4 routes and then failed: "
        "PromptServer has no start method to follow."
    )


def test_an_optional_feature_the_host_cannot_run_is_reported_apart(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """An unsupported optional feature is a warning; the pack is still complete."""
    features = Features(monkeypatch)
    features.fail["spatial"] = LookupError("native descriptor failed")
    host = _comfy_host()
    with caplog.at_level(logging.WARNING):
        registration = _register(features, host)

    assert registration.complete
    assert _failures(registration)["spatial measurement"] == (
        "LookupError: native descriptor failed"
    )
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        *_CORE,
        *_MODELS,
        *_DANBOORU,
    ]
    [record] = caplog.records
    assert record.levelno == logging.WARNING
    assert record.getMessage() == (
        "SugarCubes: spatial measurement is unavailable on this Comfy host: "
        "native descriptor failed"
    )
    assert record.exc_info is not None


def test_a_route_another_pack_holds_stops_only_the_feature_that_wants_it(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A second copy of the pack, or any pack on the same path, is named instead of breaking Comfy's mount."""
    features = Features(monkeypatch)
    host = _comfy_host()
    host.routes.get("/sugarcubes/status")(_handler)
    with caplog.at_level(logging.WARNING):
        registration = _register(features, host)

    assert _failures(registration)["the cube library and execution"] == (
        "RouteRegistrationRefused: GET /sugarcubes/status is already registered on "
        f"Comfy's route table by {__name__}._handler."
    )
    assert _declared(host.routes) == [
        ("GET", "/prompt"),
        ("GET", "/sugarcubes/status"),
        *_SPATIAL,
        *_MODELS,
        *_DANBOORU,
    ]
    assert "saving withdrawn" in features.calls
    host.app.add_routes(host.routes)


@pytest.mark.parametrize(
    ("server", "cause"),
    [
        (None, "Comfy's server module is not loaded."),
        (
            SimpleNamespace(instance=None),
            "Comfy's PromptServer has no running instance.",
        ),
        (
            SimpleNamespace(routes=web.RouteTableDef()),
            "Comfy's PromptServer has not created its aiohttp application.",
        ),
        (
            SimpleNamespace(app=web.Application(), routes=object()),
            "Comfy's PromptServer.routes is not an aiohttp route table.",
        ),
    ],
)
def test_a_host_that_cannot_take_routes_is_named_before_any_feature_runs(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    server: object,
    cause: str,
) -> None:
    """No feature is composed against a server that is absent or not ready."""
    features = Features(monkeypatch)
    with caplog.at_level(logging.INFO):
        registration = register_pack(server, Path("pack"), "SugarCubes")

    assert registration == PackRegistration(cause)
    assert not registration.complete
    assert features.calls == []
    assert [record.getMessage() for record in caplog.records] == (
        [] if server is None else [f"SugarCubes: no route was registered: {cause}"]
    )


def test_a_pack_loaded_after_comfy_mounted_its_routes_registers_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A late load is named; its routes would sit in the table and answer no request."""
    features = Features(monkeypatch)
    host = _comfy_host()
    host.app.add_routes(host.routes)
    registration = _register(features, host)

    assert registration.host_failure == (
        "Comfy has already mounted its route table; a route added now would never be served."
    )
    assert features.calls == []
    assert _declared(host.routes) == [("GET", "/prompt")]


def test_a_server_without_its_prompt_hook_fails_the_library_and_binds_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The real output saving binding names the missing host method and leaves the host as it was."""
    features = Features(monkeypatch)
    monkeypatch.setattr(
        host_registration, "install_output_saving", output_saving.install_output_saving
    )
    host = _comfy_host()
    host.prompt_queue = object()
    registration = _register(features, host)

    assert _failures(registration)["the cube library and execution"] == (
        "RuntimeError: Comfy's native prompt preparation hook is unavailable."
    )
    assert list(host.app.middlewares) == []
    assert not any(
        path.startswith("/sugarcubes/v2/outputs") for _, path in _declared(host.routes)
    )


def test_withdrawing_output_saving_restores_the_application(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A binding whose routes never reach Comfy releases its hook, queue observer and middleware."""
    released: list[str] = []
    hooks: list[object] = []
    runtime = SimpleNamespace(
        policy=SimpleNamespace(retain_active=lambda ids: None),
        images=object(),
        journal=SimpleNamespace(close=lambda: released.append("journal")),
        artifact_workers=object(),
    )
    monkeypatch.setattr(
        OutputSavingRuntime, "from_host", classmethod(lambda cls: runtime)
    )
    monkeypatch.setattr(
        output_saving,
        "SavingQueueLifecycle",
        lambda queue, policy: SimpleNamespace(
            live_ids=frozenset, close=lambda: released.append("observer")
        ),
    )
    monkeypatch.setattr(
        output_saving,
        "NativeSavingPromptHook",
        lambda policy: SimpleNamespace(close=lambda: released.append("hook")),
    )
    monkeypatch.setattr(output_saving, "bind_runtime_images", lambda images: None)
    monkeypatch.setattr(
        output_saving,
        "release_runtime_images",
        lambda images: released.append("images"),
    )
    monkeypatch.setattr(
        output_saving, "register_saving_routes", lambda routes, runtime: None
    )

    @web.middleware
    async def middleware(
        request: web.Request, handler: Callable[[web.Request], object]
    ) -> object:
        return handler(request)

    monkeypatch.setattr(
        output_saving, "managed_image_middleware", lambda runtime: middleware
    )
    host = SimpleNamespace(
        app=web.Application(),
        prompt_queue=object(),
        add_on_prompt_handler=hooks.append,
    )
    untouched = (list(host.app.on_shutdown), list(host.app.on_cleanup))
    installation = output_saving.install_output_saving(host, web.RouteTableDef())
    assert cast(object, installation.runtime) is runtime
    assert list(host.app.middlewares) == [middleware]
    assert len(hooks) == 1
    assert len(host.app.on_shutdown) == len(untouched[0]) + 1
    assert len(host.app.on_cleanup) == len(untouched[1]) + 1

    installation.withdraw()
    assert released == ["observer", "hook", "images", "journal"]
    assert list(host.app.middlewares) == []
    assert (list(host.app.on_shutdown), list(host.app.on_cleanup)) == untouched


def test_the_composition_reads_only_modules_comfy_already_loaded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Without Comfy's execution module the library names it and imports nothing to find it."""
    features = Features(monkeypatch)
    monkeypatch.setattr(
        host_registration,
        "installed_execution_module",
        lambda: sys.modules.get("execution"),
    )
    monkeypatch.delitem(sys.modules, "execution", raising=False)
    registration = _register(features, _comfy_host())

    assert _failures(registration)["the cube library and execution"] == (
        "RuntimeError: Comfy's execution module is not loaded."
    )
    assert "execution" not in sys.modules
    assert features.calls == ["mime", "spatial", "models", "danbooru"]
