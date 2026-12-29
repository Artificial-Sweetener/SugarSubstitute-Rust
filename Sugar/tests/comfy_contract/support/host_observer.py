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
"""Expose read-only host facts to the disposable real-host test installation."""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
from collections.abc import Callable
from pathlib import Path
import sys
import time
from collections import defaultdict
from importlib import import_module
from types import CodeType, SimpleNamespace
from typing import Any
from uuid import uuid4

from aiohttp import web

from .host_protocol_binding import installed_module_identity
from .host_route_resolution import (
    observe_route_resolution,
    report_dispatch,
    sample_parameters,
)
from .host_queue_fixture import NativeQueueHold, wake_until_flags_read

from .host_monitoring import reserve_monitor
from .host_mesh_fixture import NativeMeshSample, mesh_batch_evidence

# How often the scenario reset asks Comfy whether the previous scenario's jobs have ended.
QUEUE_SETTLE_POLL_SECONDS = 0.02
# A reset normally answers in well under a second; a slower one writes where its time went.
SLOW_RESET_REPORT_SECONDS = 5.0
WINDOWS_ACCESS_DENIED = 5
WINDOWS_SHARING_VIOLATION = 32
LOGGER = logging.getLogger(__name__)


class NativeProgressSample:
    """Send a known progress update and lossless thumbnail through real Comfy execution."""

    OUTPUT_NODE = True
    RETURN_TYPES = ()
    FUNCTION = "sample"
    CATEGORY = "testing"

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, object]:
        return {"required": {"sample_id": ("STRING", {})}}

    def sample(self, sample_id: str) -> tuple[()]:
        from PIL import Image

        preview = Image.new("RGB", (2, 1), (17, 85, 204))
        progress = import_module("comfy.utils").ProgressBar(10)
        progress.update_absolute(5, preview=("PNG", preview, None))
        return ()


NODE_CLASS_MAPPINGS: dict[str, type[object]] = {
    "SugarCompatibilityMeshSample": NativeMeshSample,
    "SugarCompatibilityProgressSample": NativeProgressSample,
    "SugarCompatibilityQueueHold": NativeQueueHold,
}


def observe_startup(instance: Any) -> list[dict[str, object]]:
    """Record the actual listening return and subsequent updater acknowledgement without replacing either callable."""
    native = getattr(type(instance), "start_multi_address", None)
    events: list[dict[str, object]] = []
    if not inspect.iscoroutinefunction(native):
        return events
    start = native.__code__
    monitor = sys.monitoring
    tool = reserve_monitor("SugarCubes startup qualification")

    def entered(code: CodeType, offset: int) -> None:
        if code is start:
            # Comfy has now imported its custom nodes in its own order.
            for name, module in tuple(sys.modules.items()):
                if name.endswith("sugarcubes.backend.self_update.service"):
                    service = getattr(module, "SelfUpdateService", None)
                    accept = getattr(service, "accept_backend_start", None)
                    if inspect.isfunction(accept):
                        monitor.set_local_events(
                            tool, accept.__code__, monitor.events.PY_START
                        )
            return
        events.append(
            {
                "event": "backend acknowledgement",
                "nodesRegistered": sys._getframe(1).f_locals.get("nodes_registered"),
            }
        )

    def returned(code: CodeType, offset: int, value: object) -> None:
        events.append({"event": "native listening returned"})

    monitor.register_callback(tool, monitor.events.PY_START, entered)
    monitor.register_callback(tool, monitor.events.PY_RETURN, returned)
    monitor.set_local_events(
        tool, start, monitor.events.PY_START | monitor.events.PY_RETURN
    )
    return events


class PackExecution:
    """Observe executed pack lines during each scenario in the disposable interpreter."""

    def __init__(self) -> None:
        """Defer monitoring until an explicit request from the test harness."""
        self.tool: int | None = None
        self.lines: dict[str, set[int]] = defaultdict(set)
        self.paths: dict[CodeType, str] = {}

    def begin(self) -> None:
        """Select only SugarCubes code objects for per-line events across host threads."""
        monitor = sys.monitoring
        if self.tool is None:
            tool = reserve_monitor("SugarCubes compatibility")
            self.tool = tool

            def enter(code: CodeType, offset: int) -> object:
                """Enable local events on product code and stop scanning other code objects."""
                _, found, path = code.co_filename.replace("\\", "/").partition(
                    "/custom_nodes/SugarCubes/"
                )
                if found:
                    self.paths[code] = path
                    monitor.set_local_events(tool, code, monitor.events.LINE)
                return monitor.DISABLE

            def line(code: CodeType, number: int) -> None:
                """Retain unique source lines reached during this scenario."""
                self.lines[self.paths[code]].add(number)

            monitor.register_callback(tool, monitor.events.PY_START, enter)
            monitor.register_callback(tool, monitor.events.LINE, line)
            monitor.set_events(tool, monitor.events.PY_START)
        self.lines.clear()

    def snapshot(self) -> dict[str, list[int]]:
        """Freeze the window before serializing concurrent worker observations."""
        recorded = self.lines
        self.lines = defaultdict(set)
        return {path: sorted(lines) for path, lines in sorted(recorded.items())}


def member_kind(value: object) -> str:
    """Describe the stored member without running a property or invoking a host operation."""
    if isinstance(value, (classmethod, staticmethod)):
        value = value.__func__
    if callable(value):
        return "callable"
    if value is None:
        return "null"
    if isinstance(value, property):
        return "property"
    for kind, label in (
        (bool, "boolean"),
        (str, "string"),
        ((int, float), "number"),
        (dict, "mapping"),
        (list, "list"),
        (tuple, "tuple"),
        ((set, frozenset), "set"),
    ):
        if isinstance(value, kind):
            return label
    return "object"


def startup_hook(instance: Any) -> dict[str, object]:
    """Identify the native listening method and the pack observer attached during real startup."""
    name = "start_multi_address"
    native = getattr(type(instance), name, None)
    active = getattr(instance, name, None)
    try:
        parameters = (
            list(inspect.signature(native).parameters) if callable(native) else None
        )
    except (TypeError, ValueError):
        parameters = None
    module = getattr(active, "__module__", None)
    if isinstance(module, str):
        module = installed_module_identity(module)
    return {
        "nativeCoroutine": inspect.iscoroutinefunction(native),
        "nativeParameters": parameters,
        "installedCoroutine": inspect.iscoroutinefunction(active),
        "observerModule": module,
        "observer": getattr(active, "__qualname__", None),
    }


def observe(instance: Any, registry: dict[str, Any]) -> dict[str, object]:
    """Snapshot actual registrations, native node contracts and queue collaborators."""
    routes = sorted(
        {
            f"{route.method} {route.resource.canonical.removeprefix('/api')}"
            for route in instance.app.router.routes()
            if route.resource
            and (
                route.resource.canonical == "/api/sugarcubes"
                or route.resource.canonical.startswith("/api/sugarcubes/")
            )
            and route.method != "HEAD"
        }
    )
    definitions = {}
    for name, constructor in registry.items():
        if name.startswith("SugarCubes."):
            inputs = constructor.INPUT_TYPES()
            definitions[name] = {
                "required": sorted(inputs.get("required", {})),
                "optional": sorted(inputs.get("optional", {})),
                "outputs": list(constructor.RETURN_TYPES),
                "method": constructor.FUNCTION,
                "outputNode": getattr(constructor, "OUTPUT_NODE", False),
            }
    targets = {
        "execution": sys.modules["execution"],
        "server": instance,
        "userFiles": getattr(instance, "user_manager", None),
        "queue": instance.prompt_queue,
        "replacements": getattr(instance, "node_replace_manager", None),
        "folder_paths": sys.modules["folder_paths"],
    }
    missing = object()
    return {
        "routes": routes,
        "nodeDefinitions": definitions,
        "startupHook": startup_hook(instance),
        "members": {
            label: {
                key: member_kind(member)
                for key in sorted(dir(value))
                if not key.startswith("__")
                and (member := inspect.getattr_static(value, key, missing))
                is not missing
            }
            for label, value in targets.items()
        },
    }


def install() -> None:
    """Register the isolated observer after the host has constructed its application."""
    server = getattr(sys.modules["server"], "PromptServer").instance

    profile_mode: dict[str, bool] = {}

    async def open_profile_mode(request: web.Request) -> web.Response:
        """Let the disposable server exercise its installed multi-user routes for one scenario."""
        if profile_mode:
            return web.Response(status=409, text="A native profile scenario is active")
        args = import_module("comfy.cli_args").args
        token = uuid4().hex
        profile_mode[token] = args.multi_user
        args.multi_user = True
        return web.json_response({"token": token})

    async def close_profile_mode(request: web.Request) -> web.Response:
        token = request.match_info["token"]
        if token not in profile_mode:
            return web.Response(status=404)
        import_module("comfy.cli_args").args.multi_user = profile_mode.pop(token)
        return web.Response(status=204)

    folders = import_module("folder_paths")
    user_root = Path(folders.get_user_directory())
    file_roots = [
        Path(folders.get_input_directory()),
        Path(folders.get_output_directory()),
        Path(folders.get_temp_directory()),
    ]
    user_baseline: dict[Path, bytes] = {}
    baseline_captured: list[bool] = []
    # A scenario whose reset outlived its fixture's wait sends the next reset while the first still
    # runs; two restores removing the same files would each find the other's deletions.
    reset_in_progress = asyncio.Lock()

    def scenario_entries() -> list[Path]:
        """List what scenarios store through Comfy: user profiles and the input, output and temp files.

        `__` folders under the user directory hold the running server's own state.
        """
        roots = [
            profile
            for profile in user_root.iterdir()
            if profile.is_dir() and not profile.name.startswith("__")
        ] + [root for root in file_roots if root.is_dir()]
        return [entry for root in roots for entry in root.rglob("*")]

    def stored_user_files() -> dict[Path, bytes]:
        return {
            file: file.read_bytes() for file in scenario_entries() if file.is_file()
        }

    async def user_state(request: web.Request) -> web.Response:
        return web.json_response({"baseline": bool(baseline_captured)})

    async def capture_user_baseline(request: web.Request) -> web.Response:
        """Keep the first settled page's stored files; a restarted browser worker cannot replace them."""
        if not baseline_captured:
            user_baseline.update(await asyncio.to_thread(stored_user_files))
            baseline_captured.append(True)
        return web.Response(status=204)

    async def settle_queue() -> tuple[float, float]:
        """End the previous scenario's jobs and forget them before the next scenario observes the queue.

        Returns the seconds spent draining the jobs and the seconds Comfy's worker took to
        release its memory, for the report a slow reset writes.
        """
        queue = server.prompt_queue
        interrupt = import_module("nodes").interrupt_processing
        started = time.monotonic()
        queue.wipe_queue()
        NativeQueueHold.release_all()
        while queue.get_tasks_remaining():
            interrupt(True)
            await asyncio.sleep(QUEUE_SETTLE_POLL_SECONDS)
        interrupt(False)
        queue.wipe_history()
        drained = time.monotonic()
        # Comfy's worker drops its cached node outputs, which name files this reset removes.
        queue.set_flag("free_memory", True)
        await wake_until_flags_read(queue, QUEUE_SETTLE_POLL_SECONDS)
        return drained - started, time.monotonic() - drained

    async def reset_scenario_state(request: web.Request) -> web.Response:
        """Return the queue and every stored file to the baseline so no scenario inherits another's."""
        if not baseline_captured:
            return web.Response(status=409, text="No user baseline has been captured")
        async with reset_in_progress:
            return await reset_to_baseline()

    async def reset_to_baseline() -> web.Response:
        """Run one reset alone, reporting where a slow one spent its time."""
        started = time.monotonic()
        drain_seconds, release_seconds = await settle_queue()
        queued = time.monotonic()
        held: list[str] = []

        def released(
            entry: Path, remove: Callable[[], None], holds: tuple[int, ...]
        ) -> None:
            """Remove an entry once nothing holds it: Comfy may still be serving a preview it wrote."""
            while True:
                try:
                    remove()
                    return
                except FileNotFoundError:
                    return
                except PermissionError as error:
                    if getattr(error, "winerror", None) not in holds:
                        raise
                    if str(entry) not in held:
                        held.append(str(entry))
                    time.sleep(QUEUE_SETTLE_POLL_SECONDS)

        def restore() -> float:
            waited = time.monotonic()
            for file in sorted(scenario_entries(), reverse=True):
                if file.is_file() and file not in user_baseline:
                    released(file, file.unlink, (WINDOWS_SHARING_VIOLATION,))
                elif file.is_dir() and not any(file.iterdir()):
                    # A folder whose last file was just removed stays held until that file's
                    # final handle closes, and Windows reports that as access denied.
                    released(
                        file,
                        file.rmdir,
                        (WINDOWS_SHARING_VIOLATION, WINDOWS_ACCESS_DENIED),
                    )
            for file, content in user_baseline.items():
                if not file.is_file() or file.read_bytes() != content:
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_bytes(content)
            return waited

        thread_started = await asyncio.to_thread(restore)
        finished = time.monotonic()
        if finished - started >= SLOW_RESET_REPORT_SECONDS:
            LOGGER.warning(
                "Slow scenario reset: %.1f s in all; jobs drained in %.1f s, Comfy released "
                "memory in %.1f s, a worker thread became free in %.1f s, files restored in "
                "%.1f s; entries that were held: %s",
                finished - started,
                drain_seconds,
                release_seconds,
                thread_started - queued,
                finished - thread_started,
                held or "none",
            )
        return web.Response(status=204)

    server.routes.get("/sugar-test-host/user-state")(user_state)
    server.routes.post("/sugar-test-host/user-state/baseline")(capture_user_baseline)
    server.routes.post("/sugar-test-host/scenario/reset")(reset_scenario_state)
    server.routes.post("/sugar-test-host/profile-mode")(open_profile_mode)
    server.routes.delete("/sugar-test-host/profile-mode/{token}")(close_profile_mode)

    startup_events = observe_startup(server)

    class OutputCapture:
        def __init__(self) -> None:
            self.events: list[dict[str, Any]] = []

        def on_cube_output(self, event: Any) -> None:
            from dataclasses import asdict

            self.events.append(asdict(event))

    output_captures: dict[str, OutputCapture] = {}

    def cube_output_api() -> tuple[Any, Any]:
        output = sys.modules["nodes"].NODE_CLASS_MAPPINGS["SugarCubes.CubeOutput"]
        package = output.__module__.rsplit(".", 1)[0]
        return output, import_module(".runtime.cube_output_events", package)

    async def start_output_capture(request: web.Request) -> web.Response:
        output, events = cube_output_api()
        token = uuid4().hex
        captured = OutputCapture()
        events.register_cube_output_observer(captured)
        try:
            output().forward(
                "out-of-execution witness",
                "Compatibility/Standalone.cube",
                "Standalone",
            )
        except BaseException:
            events.unregister_cube_output_observer(captured)
            raise
        output_captures[token] = captured
        return web.json_response({"token": token, "outside": captured.events[0]})

    async def read_output_capture(request: web.Request) -> web.Response:
        capture = output_captures.get(request.match_info["token"])
        if capture is None:
            raise web.HTTPNotFound()
        return web.json_response(list(capture.events))

    async def release_output_capture(request: web.Request) -> web.Response:
        capture = output_captures.pop(request.match_info["token"], None)
        if capture is not None:
            _, events = cube_output_api()
            events.unregister_cube_output_observer(capture)
        return web.json_response({"released": True})

    server.routes.post("/sugar-test-host/output-events")(start_output_capture)
    server.routes.get("/sugar-test-host/output-events/{token}")(read_output_capture)
    server.routes.delete("/sugar-test-host/output-events/{token}")(
        release_output_capture
    )

    from .host_library_source import LocalLibrarySource

    library_source = LocalLibrarySource()

    async def prepare_library_source(request: web.Request) -> web.Response:
        output, events = cube_output_api()
        package = output.__module__.rsplit(".", 1)[0]
        repo = request.match_info["repo"]
        if repo not in library_source.repositories:
            raise web.HTTPNotFound()
        pack = Path(events.__file__).resolve().parents[2]
        return web.json_response(
            await asyncio.to_thread(library_source.prepare, pack, package, repo)
        )

    async def read_library_source(request: web.Request) -> web.Response:
        repo = request.match_info["repo"]
        if repo not in library_source.sources:
            raise web.HTTPNotFound()
        return web.json_response(await asyncio.to_thread(library_source.state, repo))

    server.routes.post("/sugar-test-host/library-source/{repo}")(prepare_library_source)
    server.routes.get("/sugar-test-host/library-source/{repo}")(read_library_source)

    async def captured_definition(request: web.Request) -> web.Response:
        """Read one persisted content-addressed object from this disposable installation."""
        digest = request.match_info["digest"]
        if len(digest) != 64 or any(char not in "0123456789abcdef" for char in digest):
            raise web.HTTPBadRequest(reason="Expected a lowercase SHA-256 digest")
        _, output_events = cube_output_api()
        pack = Path(output_events.__file__).resolve().parents[2]
        artifact = (
            pack / ".sugarcubes" / "captured_cubes" / "objects" / (digest + ".json")
        )
        if not artifact.is_file():
            raise web.HTTPNotFound()
        return web.json_response(json.loads(artifact.read_bytes()))

    server.routes.get("/sugar-test-host/captured-definition/{digest}")(
        captured_definition
    )

    async def register_legacy_image(request: web.Request) -> web.Response:
        """Use Comfy's installed replacement registry with a dedicated retired CPU image type."""
        io = import_module("comfy_api.latest").io

        server.node_replace_manager.register(
            io.NodeReplace(
                new_node_id="EmptyImage",
                old_node_id="SugarCompatibilityRetiredImage",
                input_mapping=[
                    {"old_id": "legacy_width", "new_id": "width"},
                    {"old_id": "height", "new_id": "height"},
                    {"old_id": "batch_size", "new_id": "batch_size"},
                    {"old_id": "color", "new_id": "color"},
                ],
            )
        )
        return web.json_response({"registered": "SugarCompatibilityRetiredImage"})

    server.routes.post("/sugar-test-host/replacements/legacy-image")(
        register_legacy_image
    )

    async def read(request: web.Request) -> web.Response:
        """Resolve facts at request time, after the host has loaded all custom nodes."""
        facts = observe(server, getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS"))
        return web.json_response({**facts, "startupEvents": startup_events})

    async def route_resolution(request: web.Request) -> web.Response:
        return await observe_route_resolution(request, server.routes)

    server.routes.get("/sugar-test-host/route-resolution")(route_resolution)

    async def route_samples(request: web.Request) -> web.Response:
        return web.json_response(sample_parameters(server.routes))

    server.routes.get("/sugar-test-host/route-samples")(route_samples)
    server.app.middlewares.append(report_dispatch)
    server.routes.get("/sugar-test-host/facts")(read)

    async def private_store_sample(request: web.Request) -> web.Response:
        """Place a harmless witness beside the installed store in this disposable host."""
        registry = getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS")
        package = registry["SugarCubes.CubeOutput"].__module__.rsplit(".", 1)[0]
        factory = import_module(
            ".model_library.infrastructure.comfy_credentials", package
        ).host_civitai_credential_store
        folders = import_module("folder_paths")
        user_root = Path(folders.get_user_directory()).resolve()
        expected = (
            Path(folders.get_system_user_directory("sugarcubes")) / "credentials"
        ).resolve()
        directory = factory()._path.parent.resolve()
        relative = (
            directory.relative_to(user_root).as_posix()
            if directory.is_relative_to(user_root)
            else None
        )
        marker = None
        if relative and directory == expected:
            directory.mkdir(parents=True, exist_ok=True)
            marker = "compatibility-witness-" + uuid4().hex + ".txt"
            (directory / marker).write_text("private scope witness", encoding="utf-8")
        return web.json_response(
            {
                "directory": relative,
                "matchesPrivateDirectory": directory == expected,
                "marker": marker,
            }
        )

    server.routes.post("/sugar-test-host/private-store-sample")(private_store_sample)

    server_file = sys.modules["server"].__file__
    core_root = Path(server_file).resolve().parent if server_file else None

    async def mesh_batch(request: web.Request) -> web.Response:
        """Explain missing model artifacts in terms of the installed mesh batch return."""
        return web.json_response(mesh_batch_evidence(core_root))

    server.routes.get("/sugar-test-host/mesh-batch")(mesh_batch)

    # Read once: a request must not depend on the disk answering while the machine is busy.
    call_forms = json.loads(
        Path(__file__).with_name("backend-call-forms.json").read_bytes()
    )

    async def protocol_calls(request: web.Request) -> web.Response:
        """Inspect native providers only after registration and never invoke their queue or file operations."""
        from .host_protocol_binding import installed_call

        for form in call_forms:
            if form["case"] == request.query.get("case"):
                return web.json_response(installed_call(server, form, core_root))
        raise web.HTTPNotFound(reason="Unknown SugarCubes Python call form")

    server.routes.get("/sugar-test-host/protocol-calls")(protocol_calls)

    async def open_queue_gate(request: web.Request) -> web.Response:
        return web.json_response({"token": NativeQueueHold.open()})

    async def release_queue_gate(request: web.Request) -> web.Response:
        NativeQueueHold.release(request.match_info["token"])
        return web.json_response({"released": True})

    server.routes.post("/sugar-test-host/queue-gates")(open_queue_gate)
    server.routes.delete("/sugar-test-host/queue-gates/{token}")(release_queue_gate)

    mask_watch: dict[str, Any] = {}

    async def start_mask_watch(request: web.Request) -> web.Response:
        """Record staged native mask inputs in this disposable host for one test."""
        if mask_watch:
            raise web.HTTPConflict(reason="A mask capture is already active")
        from hashlib import sha256

        module = next(
            item
            for name, item in tuple(sys.modules.items())
            if name.endswith(".output_saving.infrastructure.native_mask_bridge")
        )
        bridge = module.NativeManagedMaskBridge
        stage, remove = bridge._stage, bridge._remove
        events: list[dict[str, object]] = []
        token = uuid4().hex

        def staged(owner: Any, source: Path, destination: Path) -> None:
            stage(owner, source, destination)
            events.append(
                {
                    "event": "staged",
                    "name": destination.name,
                    "original": sha256(source.read_bytes()).hexdigest(),
                    "copy": sha256(destination.read_bytes()).hexdigest(),
                }
            )

        def removed(owner: Any, destination: Path) -> None:
            remove(owner, destination)
            events.append(
                {
                    "event": "removed",
                    "name": destination.name,
                    "exists": destination.exists(),
                }
            )

        mask_watch.update(
            token=token, events=events, bridge=bridge, stage=stage, remove=remove
        )
        bridge._stage, bridge._remove = staged, removed
        return web.json_response({"token": token})

    async def mask_watch_state(request: web.Request) -> web.Response:
        if request.match_info["token"] != mask_watch.get("token"):
            raise web.HTTPNotFound()
        root = (
            Path(import_module("folder_paths").get_temp_directory())
            / "SugarCubes_mask_sources"
        )
        response = {
            "events": list(mask_watch["events"]),
            "remaining": sorted(f.name for f in root.glob("*")),
        }
        if request.method == "DELETE":
            bridge = mask_watch["bridge"]
            bridge._stage, bridge._remove = mask_watch["stage"], mask_watch["remove"]
            mask_watch.clear()
        return web.json_response(response)

    server.routes.post("/sugar-test-host/mask-staging")(start_mask_watch)
    server.routes.get("/sugar-test-host/mask-staging/{token}")(mask_watch_state)
    server.routes.delete("/sugar-test-host/mask-staging/{token}")(mask_watch_state)

    refreshed_models: dict[str, Path] = {}

    async def add_model_choice(request: web.Request) -> web.Response:
        """Add a unique valid checkpoint to this disposable host's native checkpoints root.

        ``prefix`` names the file, so a scenario can choose where Comfy sorts it.
        """
        folders = import_module("folder_paths")
        source = Path(
            folders.get_full_path_or_raise(
                "checkpoints", "compatibility-catalog-only.safetensors"
            )
        )
        token = uuid4().hex
        prefix = request.query.get("prefix", "compatibility-refresh")
        if not prefix.replace("-", "").isalnum():
            raise web.HTTPBadRequest(
                text="A model prefix holds letters, digits and dashes."
            )
        model = source.with_name(f"{prefix}-{token}.safetensors")
        model.write_bytes(source.read_bytes())
        refreshed_models[token] = model
        return web.json_response({"token": token, "filename": model.name})

    async def remove_model_choice(request: web.Request) -> web.Response:
        model = refreshed_models.pop(request.match_info["token"], None)
        if model is not None:
            model.unlink(missing_ok=True)
        return web.json_response({"removed": model is not None})

    server.routes.post("/sugar-test-host/model-choice")(add_model_choice)
    server.routes.delete("/sugar-test-host/model-choice/{token}")(remove_model_choice)

    async def historical_job_id(request: web.Request) -> web.Response:
        """Supply a historical native queue entry whose key cannot be submitted by newer clients."""
        body = await request.json()
        queue = server.prompt_queue
        original = str(body["original"])
        reserved = f"compatibility route /?#%+ {original}"
        _, pending = queue.get_current_queue()
        queued = next((item for item in pending if item[1] == original), None)
        if (
            not queued
            or queued[3].get("sugarcubes_output_saving", {}).get("workflow_name")
            != "Reserved route fixture"
        ):
            raise web.HTTPConflict(
                reason="Expected the pending historical compatibility job"
            )
        if not queue.delete_queue_item(lambda item: item[1] == original):
            raise web.HTTPConflict(
                reason="The test worker already consumed the pending job"
            )
        queue.put((queued[0], reserved, *queued[2:]))
        return web.json_response({"id": reserved})

    server.routes.post("/sugar-test-host/historical-job-id")(historical_job_id)

    async def observe_queue_methods(request: web.Request) -> web.Response:
        """Run native insertion and retirement transitions independently of the active worker."""
        from .host_queue_fixture import queue_observations

        registry = getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS")
        package = registry["SugarCubes.CubeOutput"].__module__.rsplit(".", 1)[0]
        return web.json_response(queue_observations(server, package))

    server.routes.post("/sugar-test-host/queue-observers")(observe_queue_methods)

    async def publish_update_sample(request: web.Request) -> web.Response:
        """Publish one isolated updater snapshot from a worker through the installed emitter.

        A JSON body may name the version, revision and backend lifetime the snapshot carries.
        """
        registry = getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS")
        package = registry["SugarCubes.CubeOutput"].__module__.rsplit(".", 1)[0]
        routes = import_module(".backend.self_update_routes", package)
        state = import_module(".backend.self_update.update_state", package)
        subscribers: list[Any] = []
        source = SimpleNamespace(subscribe=subscribers.append)
        routes.publish_self_update_events(server, SimpleNamespace(self_update=source))
        if len(subscribers) != 1:
            return web.json_response({"subscriptions": len(subscribers)}, status=503)
        named = await request.json() if request.can_read_body else {}
        sample = state.UpdateSnapshot(
            current_version=str(named.get("currentVersion", "0.0.0")),
            phase=state.UpdatePhase.IDLE,
            revision=int(named.get("revision", 2718)),
            lifetime=int(named.get("lifetime", 1_800_000_000_000)),
        )
        await asyncio.to_thread(subscribers[0], sample)
        return web.json_response({"subscriptions": 1})

    server.routes.post("/sugar-test-host/updater-sample")(publish_update_sample)

    async def emit_console_sample(request: web.Request) -> web.Response:
        """Write two uniquely identified stdout lines through the installed Comfy logger."""
        lines = [f"SugarCubes compatibility console {uuid4().hex}"]
        lines.append(lines[0] + " continuation")
        print("\n".join(lines), flush=True)
        return web.json_response(lines)

    server.routes.post("/sugar-test-host/console-sample")(emit_console_sample)

    async def schema_consumers(request: web.Request) -> web.Response:
        """Exercise both installed SugarCubes readers on fixed legacy and current Comfy image nodes."""
        registry = getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS")
        package = registry["SugarCubes.CubeOutput"].__module__.rsplit(".", 1)[0]
        exporter = import_module(".exporter.definition_snapshot", package)
        spatial = import_module(
            ".execution.spatial_probe_registry", package
        ).SpatialProbeRegistry(lambda: registry)
        results = {}
        for name in ("ImageScale", "ImageCrop"):
            exported = exporter.resolve_definition_via_nodes(name)
            contract = spatial.contract(name)
            fields = exported["input"]["required"]
            kind, options = fields["width"]
            keys = (
                "output_is_list",
                "output_name",
                "name",
                "display_name",
                "category",
                "python_module",
                "description",
                "output_node",
                "experimental",
                "deprecated",
                "api_node",
            )
            portable = exporter.normalize_definition_snapshot(name, exported)
            results[name] = {
                "metadata": {key: exported[key] for key in keys if key in exported},
                "savedMetadata": {
                    key: portable[key] for key in keys if key in portable
                },
                "export": {
                    "name": exported["name"],
                    "outputs": exported["output"],
                    "image": fields["image"][0],
                    "width": [
                        kind,
                        {
                            key: options.get(key)
                            for key in ("default", "min", "max", "step")
                        },
                    ],
                },
                "spatial": {
                    "image": contract.inputs.get("image"),
                    "width": contract.inputs.get("width"),
                    "outputs": contract.outputs,
                    "bounds": contract.dimension_limits.get("width"),
                    "fixedFrame": contract.fixed_image_frame,
                    "outputNode": contract.output_node,
                },
            }
        return web.json_response(results)

    server.routes.get("/sugar-test-host/image-schema-consumers")(schema_consumers)

    async def export_registered_labels(request: web.Request) -> web.Response:
        """Read the installed exporter after the pack registered its own node classes."""
        registry = getattr(sys.modules["nodes"], "NODE_CLASS_MAPPINGS")
        package = registry["SugarCubes.CubeOutput"].__module__.rsplit(".", 1)[0]
        exporter = import_module(".exporter.definition_snapshot", package)
        result = {}
        for name in ("SugarCubes.CubeOutput", "ImageScale"):
            definition = exporter.resolve_definition_via_nodes(name)
            result[name] = (
                {key: definition.get(key) for key in ("name", "display_name", "output")}
                if definition is not None
                else None
            )
        return web.json_response(result)

    server.routes.get("/sugar-test-host/export-registered-labels")(
        export_registered_labels
    )

    def pack_modules() -> tuple[Any, Any] | None:
        """Find the loaded pack and its registration module from the prompt hook it bound."""
        for handler in server.on_prompt_handlers:
            module = type(handler).__module__
            if module.endswith(".output_saving.infrastructure.native_prompt_hook"):
                package = module.rsplit(".output_saving.infrastructure.", 1)[0]
                return (
                    sys.modules[package.rsplit(".", 1)[0]],
                    import_module(".host_registration", package),
                )
        return None

    def repeat_pack_registration() -> tuple[Any, Any] | None:
        """Ask the loaded pack to register again on the running server, as a second import would."""
        modules = pack_modules()
        if modules is None:
            return None
        entry, registration = modules
        folder = Path(entry.__file__).parent
        first = registration.pack_registration(type(server))
        return first, registration.register_pack(type(server), folder, folder.name)

    async def pack_registration(request: web.Request) -> web.Response:
        """Report what the pack registered, what a repeat adds and what a late registration is told."""
        modules = pack_modules()
        if modules is None:
            return web.json_response({"registered": False})
        owner = import_module(
            ".comfy.route_registration", modules[1].__name__.rsplit(".", 1)[0]
        )
        table = len(server.routes)
        repeated = repeat_pack_registration()
        assert repeated is not None
        first, second = repeated
        try:
            owner.checked_route_host(type(server))
            late = None
        except owner.RouteRegistrationRefused as refusal:
            late = {"fault": refusal.fault.value, "cause": str(refusal)}
        return web.json_response(
            {
                "registered": True,
                "complete": first.complete,
                "hostFailure": first.host_failure,
                "features": [
                    {
                        "feature": outcome.feature,
                        "required": outcome.required,
                        "routes": outcome.routes,
                        "failure": outcome.failure,
                    }
                    for outcome in first.features
                ],
                "repeat": {
                    "sameResult": second is first,
                    "routesAdded": len(server.routes) - table,
                },
                "late": late,
            }
        )

    server.routes.get("/sugar-test-host/pack-registration")(pack_registration)

    async def repeat_output_saving_install(request: web.Request) -> web.Response:
        """Repeat the pack's real registration on the same PromptServer and count its handlers."""

        def saving_hooks() -> list[object]:
            return [
                handler
                for handler in server.on_prompt_handlers
                if type(handler).__module__.endswith(
                    ".output_saving.infrastructure.native_prompt_hook"
                )
            ]

        before = saving_hooks()
        if not before:
            return web.json_response({"before": 0, "after": 0, "sameHandler": False})
        repeat_pack_registration()
        after = saving_hooks()
        return web.json_response(
            {"before": len(before), "after": len(after), "sameHandler": before == after}
        )

    server.routes.post("/sugar-test-host/reinstall-output-saving")(
        repeat_output_saving_install
    )

    async def image_privacy(request: web.Request) -> web.Response:
        """Exercise both native CLI flag states on this isolated, single-worker host."""
        arguments = import_module("comfy.cli_args").args
        previous = arguments.disable_metadata
        value = await request.json()
        if type(value) is not bool:
            raise web.HTTPBadRequest(
                reason="Expected a boolean disable_metadata setting"
            )
        arguments.disable_metadata = value
        return web.json_response({"previous": bool(previous)})

    server.routes.post("/sugar-test-host/image-privacy")(image_privacy)

    execution = PackExecution()

    async def begin_coverage(request: web.Request) -> web.Response:
        """Open the measurement window for the single active scenario."""
        execution.begin()
        return web.json_response({"recording": True})

    async def end_coverage(request: web.Request) -> web.Response:
        """Return the observed backend sources and line numbers."""
        return web.json_response(execution.snapshot())

    server.routes.post("/sugar-test-host/coverage/start")(begin_coverage)
    server.routes.get("/sugar-test-host/coverage")(end_coverage)


install()
