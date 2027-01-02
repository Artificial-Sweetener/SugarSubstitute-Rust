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
"""Bind shared output saving to the running Comfy application and queue lifecycle."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from aiohttp import web

from ..comfy.server_http import server_application
from ..comfy.server_queue import optional_prompt_queue
from ..comfy.installed_runtime import prompt_server_instance
from .host_binding import bind_runtime_images, release_runtime_images
from .infrastructure.http_routes import managed_image_middleware, register_saving_routes
from .infrastructure.queue_lifecycle import SavingQueueLifecycle
from .infrastructure.runtime import OutputSavingRuntime
from .infrastructure.native_prompt_hook import NativeSavingPromptHook


@dataclass(frozen=True, slots=True)
class OutputSavingInstallation:
    """The runtime bound to one host, and the way to take that binding back."""

    runtime: OutputSavingRuntime
    withdraw: Callable[[], None]


def install_output_saving(
    prompt_server: object, routes: web.RouteTableDef
) -> OutputSavingInstallation:
    """Bind one runtime to the host's prompt hook, queue and image responses and declare its routes."""
    instance: object = prompt_server_instance(prompt_server)
    application = server_application(instance)
    queue: object = optional_prompt_queue(instance)
    if application is None or queue is None:
        raise RuntimeError(
            "Comfy's output saving application and queue surfaces are unavailable."
        )
    add_handler: object = getattr(instance, "add_on_prompt_handler", None)
    if not callable(add_handler):
        raise RuntimeError("Comfy's native prompt preparation hook is unavailable.")
    runtime = OutputSavingRuntime.from_host()
    hook = NativeSavingPromptHook(runtime.policy)
    observer = SavingQueueLifecycle(queue, runtime.policy)
    middleware = managed_image_middleware(runtime)

    def release() -> None:
        """Retire the queue observer, the prompt hook and the node bindings; saved images stay."""
        observer.close()
        hook.close()
        release_runtime_images(runtime.images)
        runtime.journal.close()

    bound = False
    try:
        runtime.policy.retain_active(observer.live_ids())
        bind_runtime_images(runtime.images)
        add_handler(hook)
        register_saving_routes(routes, runtime)
        application.middlewares.append(middleware)
        bound = True
    finally:
        if not bound:
            release()

    async def close_runtime(app: web.Application) -> None:
        """Release owned queue hooks and node bindings without deleting saved images or preferences."""
        release()

    async def stop_artifacts(app: web.Application) -> None:
        """Cancel and observe artifact workers before the server releases its application lifetime."""
        await runtime.artifact_workers.close()

    application.on_shutdown.append(stop_artifacts)
    application.on_cleanup.append(close_runtime)

    def withdraw() -> None:
        """Leave the host as it was when the routes declared here never reach it."""
        release()
        application.middlewares.remove(middleware)
        application.on_shutdown.remove(stop_artifacts)
        application.on_cleanup.remove(close_runtime)

    return OutputSavingInstallation(runtime, withdraw)
