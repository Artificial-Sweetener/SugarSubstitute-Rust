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
"""Register the pack's features on the installed server, each one whole or not at all."""

from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import cast

from aiohttp import web

from .backend.composition import build_backend_services
from .backend.routes import follow_host_start, register_routes
from .comfy.installed_runtime import installed_execution_module, prompt_server_instance
from .comfy.route_registration import (
    RouteHost,
    RouteRegistrationRefused,
    checked_route_host,
)
from .comfy.server_http import server_application
from .danbooru.integration import install_danbooru
from .execution.comfy_execution_port import (
    ComfyExecutionModuleLike,
    DirectComfyExecutionPort,
    PromptServerLike,
)
from .execution.spatial_probe_http import install_spatial_probe_routes
from .frontend_assets import install_canvas_module_mime
from .host_api import set_active_backend_services
from .input_canvas.infrastructure.http_routes import install_input_previews
from .input_canvas.infrastructure.prepared_input_http import (
    install_prepared_input_route,
)
from .model_library.integration import install_model_library
from .output_saving.integration import install_output_saving
from .runtime import execution_node_resolver_registry, queue_observer_registry

_logger = logging.getLogger(__name__)

# What a feature still does on the host once its routes are in Comfy's table.
_Activation = Callable[[], None]
_Installer = Callable[[web.RouteTableDef], _Activation | None]


@dataclass(frozen=True, slots=True)
class FeatureOutcome:
    """Whether one feature is on the host, how many routes it added, or why it is not."""

    feature: str
    required: bool
    routes: int
    failure: str | None = None


@dataclass(frozen=True, slots=True)
class PackRegistration:
    """What one attempt to register the pack left on the host."""

    host_failure: str | None
    features: tuple[FeatureOutcome, ...] = ()

    @property
    def complete(self) -> bool:
        """Every feature the pack cannot work without is registered."""
        return self.host_failure is None and all(
            outcome.failure is None for outcome in self.features if outcome.required
        )


_REGISTRATION = web.AppKey("sugarcubes.registration", PackRegistration)


def pack_registration(prompt_server: object) -> PackRegistration | None:
    """Read what the pack registered on this server, if it has tried."""
    application = server_application(prompt_server_instance(prompt_server))
    return None if application is None else application.get(_REGISTRATION)


def register_pack(
    prompt_server: object | None, extension_root: Path, extension_name: str
) -> PackRegistration:
    """Register every feature once per server; a repeat returns the first result and adds nothing."""
    if prompt_server is None:
        return PackRegistration("Comfy's server module is not loaded.")
    earlier = pack_registration(prompt_server)
    if earlier is not None:
        return earlier
    try:
        host = checked_route_host(prompt_server)
    except RouteRegistrationRefused as refusal:
        _logger.error("SugarCubes: no route was registered: %s", refusal)
        return PackRegistration(str(refusal))

    def canvas_modules(routes: web.RouteTableDef) -> None:
        install_canvas_module_mime(prompt_server, extension_name)

    def cube_library(routes: web.RouteTableDef) -> _Activation:
        execution = installed_execution_module()
        if execution is None:
            raise RuntimeError("Comfy's execution module is not loaded.")
        with ExitStack() as unwind:
            saving = install_output_saving(prompt_server, routes)
            unwind.callback(saving.withdraw)
            install_input_previews(routes)
            services = build_backend_services(
                extension_root,
                execution_port=DirectComfyExecutionPort(
                    prompt_server=cast(PromptServerLike, host.instance),
                    execution_module=cast(ComfyExecutionModuleLike, execution),
                    observers=queue_observer_registry(),
                    node_resolvers=execution_node_resolver_registry(),
                    prompt_policy=saving.runtime.policy,
                ),
            )
            install_prepared_input_route(
                routes, services.execution.project_prepared_inputs
            )
            register_routes(routes, services, host.instance)
            unwind.pop_all()

        def activate() -> None:
            set_active_backend_services(services)
            follow_host_start(host.instance, services)

        return activate

    def spatial_measurement(routes: web.RouteTableDef) -> None:
        install_spatial_probe_routes(prompt_server, routes)

    def model_library(routes: web.RouteTableDef) -> None:
        install_model_library(prompt_server, routes)

    def danbooru(routes: web.RouteTableDef) -> None:
        install_danbooru(prompt_server, routes)

    registration = PackRegistration(
        None,
        (
            _attempt(host, "canvas modules", True, canvas_modules),
            _attempt(host, "the cube library and execution", True, cube_library),
            _attempt(host, "spatial measurement", False, spatial_measurement),
            _attempt(host, "the model library", True, model_library),
            _attempt(host, "Danbooru prompts", False, danbooru),
        ),
    )
    host.application[_REGISTRATION] = registration
    return registration


def _attempt(
    host: RouteHost, feature: str, required: bool, install: _Installer
) -> FeatureOutcome:
    """Run one feature against its own stage and commit it only when the whole feature succeeded."""
    stage = host.stage(feature)
    added = 0
    try:
        activate = install(stage)
        added = host.commit(stage)
        if activate is not None:
            activate()
    except Exception as error:
        # Features read host modules, files and custom nodes that can raise anything; one that
        # fails must leave the pack's nodes and its other features registered.
        host.discard(stage)
        reached = (
            f"added {added} routes and then failed"
            if added
            else "failed to register and none of its routes were added"
        )
        if required:
            _logger.exception("SugarCubes: %s %s: %s", feature, reached, error)
        else:
            _logger.warning(
                "SugarCubes: %s is unavailable on this Comfy host: %s",
                feature,
                error,
                exc_info=error,
            )
        return FeatureOutcome(
            feature, required, added, f"{type(error).__name__}: {error}"
        )
    return FeatureOutcome(feature, required, added)


__all__ = [
    "FeatureOutcome",
    "PackRegistration",
    "pack_registration",
    "register_pack",
]
