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
"""Prove the self-update routes and websocket events the Updates entry uses."""

from __future__ import annotations

import asyncio
import sys
import types
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from sugarcubes.backend.pack_install.startup import run_startup_update
from sugarcubes.nodes import NODE_CLASS_MAPPINGS
from sugarcubes.backend.routes import (
    build_route_handlers,
    follow_host_start,
    register_routes,
)
from sugarcubes.backend.self_update import build_self_update_service
from sugarcubes.backend.self_update.comfy_start import watch_comfy_start
from sugarcubes.backend.self_update.update_state import UpdatePhase, UpdateSnapshot
from sugarcubes.backend.self_update_routes import (
    SELF_UPDATE_EVENT,
    publish_self_update_events,
)
from tests.backend_api.support.backend_fixtures import (
    FakeRequest,
    InlineJobs,
    decode_json_response,
)
from tests.backend_api.support.typing_support import BackendServicesFactory
from tests.pack_install.support.pack_fixture import install_registry_pack, pack_files
from tests.self_update.support.fake_release_web import FakeReleaseWeb


class RouteRecorder:
    """Record route registration and websocket messages like PromptServer."""

    def __init__(self) -> None:
        """Start with no routes and no messages."""

        self.registered: list[tuple[str, str]] = []
        self.messages: list[tuple[str, object]] = []
        self.started = False
        self.routes = self

    def _record(self, method: str, path: str) -> Callable[[Any], Any]:
        self.registered.append((method, path))
        return lambda handler: handler

    def get(self, path: str) -> Callable[[Any], Any]:
        """Record a GET route."""

        return self._record("GET", path)

    def post(self, path: str) -> Callable[[Any], Any]:
        """Record a POST route."""

        return self._record("POST", path)

    def patch(self, path: str) -> Callable[[Any], Any]:
        """Record a PATCH route."""

        return self._record("PATCH", path)

    def delete(self, path: str) -> Callable[[Any], Any]:
        """Record a DELETE route."""

        return self._record("DELETE", path)

    def send_sync(self, event: str, payload: object) -> None:
        """Record one websocket message."""

        self.messages.append((event, payload))


class RecordingServer(RouteRecorder):
    """A PromptServer whose start method has the shape ComfyUI uses today."""

    async def start_multi_address(
        self,
        addresses: list[tuple[str, int]],
        call_on_start: object = None,
        verbose: bool = True,
    ) -> None:
        """Stand in for ComfyUI starting its listeners."""

        self.started = True


def _services_with_pack(
    tmp_path: Path, factory: BackendServicesFactory, running: str = "1.0.0"
) -> tuple[Any, Path]:
    pack = tmp_path / "custom_nodes" / "SugarCubes"
    if not pack.exists():
        install_registry_pack(tmp_path, pack_files("1.0.0"))
    web = FakeReleaseWeb()
    web.publish_registry("1.0.0", pack_files("1.0.0"))
    web.publish_registry("1.1.0", pack_files("1.1.0"))
    web.publish_empty_github()
    updater = build_self_update_service(
        pack_folder=pack,
        running_version=running,
        http=web,
        clock=lambda: 1,
        runner=InlineJobs(),
    )
    services_root = tmp_path / f"services-{running}"
    services_root.mkdir()
    return replace(factory(services_root), self_update=updater), pack


def test_routes_check_choose_and_withdraw_an_update(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """The page reads state, asks for a check, chooses and withdraws an install."""

    services, _pack = _services_with_pack(tmp_path, backend_services_factory)
    handlers = build_route_handlers(services)
    state = decode_json_response(asyncio.run(handlers.get_self_update(FakeRequest())))
    assert (state["schema"], state["state"]) == (1, "idle")
    checked = decode_json_response(
        asyncio.run(handlers.check_self_update(FakeRequest(body={"force": True})))
    )
    assert checked["state"] == "checking"
    ready = decode_json_response(asyncio.run(handlers.get_self_update(FakeRequest())))
    assert (ready["state"], ready["availableVersion"]) == ("ready", "1.1.0")
    bad = asyncio.run(handlers.schedule_self_update(FakeRequest(body={"version": "x"})))
    assert bad.status == 400
    stale = asyncio.run(
        handlers.schedule_self_update(FakeRequest(body={"version": "2.0.0"}))
    )
    assert stale.status == 409
    chosen = decode_json_response(
        asyncio.run(
            handlers.schedule_self_update(FakeRequest(body={"version": "1.1.0"}))
        )
    )
    assert chosen["state"] == "scheduled"
    withdrawn = decode_json_response(
        asyncio.run(handlers.cancel_self_update(FakeRequest()))
    )
    assert withdrawn["state"] == "ready"
    assert withdrawn["revision"] > ready["revision"]


def _installed_and_restarted(
    tmp_path: Path, factory: BackendServicesFactory, server: Any = None
) -> tuple[Any, Path, Any]:
    """Install 1.1.0 at a start, then register the new version's routes."""

    services, pack = _services_with_pack(tmp_path, factory)
    services.self_update.request_check(force=True)
    services.self_update.schedule_install("1.1.0")
    run_startup_update(pack)
    restarted, _pack = _services_with_pack(tmp_path, factory, running="1.1.0")
    server = server or RecordingServer()
    register_routes(server, restarted, server)
    follow_host_start(server, restarted)
    return restarted, pack, server


def _comfy_nodes(monkeypatch: pytest.MonkeyPatch, *, registered: bool) -> None:
    """Stand in for ComfyUI's node registry after custom nodes imported."""

    module = types.ModuleType("nodes")
    module.__dict__["NODE_CLASS_MAPPINGS"] = (
        dict(NODE_CLASS_MAPPINGS) if registered else {}
    )
    monkeypatch.setitem(sys.modules, "nodes", module)


def test_full_start_and_page_load_accept_a_fresh_install(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The new version is accepted at listening, settled by its first page."""

    restarted, pack, server = _installed_and_restarted(
        tmp_path, backend_services_factory
    )
    transaction = pack / ".sugarcubes" / "updates" / "transaction"
    assert ("POST", "/sugarcubes/self-update/page-load") in server.registered
    assert transaction.exists() and not server.messages
    _comfy_nodes(monkeypatch, registered=True)
    asyncio.run(server.start_multi_address([("127.0.0.1", 8188)]))
    assert server.started
    events = [
        payload for event, payload in server.messages if event == SELF_UPDATE_EVENT
    ]
    assert events and isinstance(events[-1], dict)
    notice = events[-1]["notice"]
    assert isinstance(notice, dict) and notice["kind"] == "installed"
    handlers = build_route_handlers(restarted)
    asyncio.run(
        handlers.report_self_update_page_load(FakeRequest(body={"loaded": True}))
    )
    assert not transaction.exists()
    assert run_startup_update(pack) is None


def test_version_that_fails_after_its_routes_register_rolls_back(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Routes alone prove nothing: unregistered nodes leave the update unaccepted."""

    _restarted, pack, server = _installed_and_restarted(
        tmp_path, backend_services_factory
    )
    _comfy_nodes(monkeypatch, registered=False)
    asyncio.run(server.start_multi_address([("127.0.0.1", 8188)]))
    outcome = run_startup_update(pack)
    assert outcome is not None
    assert (outcome.kind.value, outcome.reason) == ("restored", "did-not-start")
    assert (pack / "__init__.py").read_text(encoding="utf-8") == "VERSION = '1.0.0'\n"


def test_page_reported_load_failure_rolls_back_at_the_next_start(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A page that could not load SugarCubes counts as a failed start."""

    restarted, pack, server = _installed_and_restarted(
        tmp_path, backend_services_factory
    )
    _comfy_nodes(monkeypatch, registered=True)
    asyncio.run(server.start_multi_address([("127.0.0.1", 8188)]))
    handlers = build_route_handlers(restarted)
    bad = asyncio.run(handlers.report_self_update_page_load(FakeRequest(body={})))
    assert bad.status == 400
    asyncio.run(
        handlers.report_self_update_page_load(FakeRequest(body={"loaded": False}))
    )
    outcome = run_startup_update(pack)
    assert outcome is not None
    assert (outcome.kind.value, outcome.reason) == ("restored", "page-did-not-load")
    assert (pack / "__init__.py").read_text(encoding="utf-8") == "VERSION = '1.0.0'\n"


class RenamedStartServer(RouteRecorder):
    """A ComfyUI whose server start method was renamed."""

    async def start_sites(self, addresses: list[object]) -> None:
        """Stand in for a renamed start."""

        self.started = True


class ReshapedStartServer(RouteRecorder):
    """A ComfyUI whose server start method takes different parameters."""

    async def start_multi_address(self, sites: list[object]) -> None:
        """Stand in for a reshaped start."""

        self.started = True


@pytest.mark.parametrize("server_type", [RenamedStartServer, ReshapedStartServer])
def test_unobservable_start_is_confirmed_by_the_page_and_never_rolled_back(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    server_type: type[RouteRecorder],
) -> None:
    """A changed ComfyUI keeps a good update and says so in one plain warning."""

    with caplog.at_level("WARNING", logger="sugarcubes.self_update"):
        restarted, pack, server = _installed_and_restarted(
            tmp_path, backend_services_factory, server_type()
        )
    warnings = [
        record.getMessage()
        for record in caplog.records
        if "couldn't confirm" in record.getMessage()
    ]
    assert warnings == [
        "SugarCubes update: couldn't confirm ComfyUI finished starting; "
        "the update will be confirmed when the page loads"
    ]
    assert not server.started
    journal = pack / ".sugarcubes" / "updates" / "transaction" / "journal.json"
    assert '"unobserved"' in journal.read_text(encoding="utf-8")
    assert run_startup_update(pack) is None
    assert (pack / "__init__.py").read_text(
        encoding="utf-8"
    ) == "VERSION = '1.1.0'" + "\n"
    _comfy_nodes(monkeypatch, registered=True)
    handlers = build_route_handlers(restarted)
    asyncio.run(
        handlers.report_self_update_page_load(FakeRequest(body={"loaded": True}))
    )
    assert not journal.exists()


def test_start_observer_preserves_native_arguments_result_and_failure_order(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failed listen cannot acknowledge an update; success follows the completed native await."""
    sentinel = object()
    address = object()
    callback = object()
    events: list[object] = []

    class Server:
        fail = True

        async def start_multi_address(
            self, addresses: object, call_on_start: object = None, verbose: bool = True
        ) -> object:
            events.append((addresses, call_on_start, verbose))
            await asyncio.sleep(0)
            if self.fail:
                raise OSError("listen failed")
            events.append("listening")
            return sentinel

    server = Server()
    node = type("ObservedNode", (), {})
    monkeypatch.setitem(
        sys.modules,
        "nodes",
        types.SimpleNamespace(NODE_CLASS_MAPPINGS={"Observed": node}),
    )
    assert watch_comfy_start(
        server, expected_nodes={"Observed": node}, on_started=events.append
    )
    with pytest.raises(OSError, match="listen failed"):
        asyncio.run(server.start_multi_address(address, callback, False))
    server.fail = False
    assert asyncio.run(server.start_multi_address(address, callback, False)) is sentinel
    assert events == [
        (address, callback, False),
        (address, callback, False),
        "listening",
        True,
    ]


def test_updater_subscription_captures_the_available_sender_and_skips_unavailable_senders() -> (
    None
):
    """Unchanged worker callbacks keep their installed sender even if the host later replaces it."""
    listeners: list[Callable[[UpdateSnapshot], None]] = []
    services: Any = types.SimpleNamespace(
        self_update=types.SimpleNamespace(subscribe=listeners.append)
    )
    server = types.SimpleNamespace()
    publish_self_update_events(server, services)
    server.send_sync = 0
    publish_self_update_events(server, services)
    assert not listeners
    messages: list[tuple[str, dict[str, Any]]] = []
    server.send_sync = lambda name, body: messages.append((name, body))
    publish_self_update_events(server, services)
    del server.send_sync
    assert len(listeners) == 1
    listeners[0](UpdateSnapshot("1.0.0", UpdatePhase.IDLE, revision=42))
    assert [(name, value["state"], value["revision"]) for name, value in messages] == [
        (SELF_UPDATE_EVENT, "idle", 42)
    ]
