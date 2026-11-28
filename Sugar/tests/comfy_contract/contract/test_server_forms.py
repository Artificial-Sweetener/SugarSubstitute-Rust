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
from types import ModuleType, SimpleNamespace

import pytest
from aiohttp import web

from sugarcubes.backend.queue_order_routes import _comfy_queue
from sugarcubes.backend.responses import BackendError
from sugarcubes.comfy.installed_runtime import installed_execution_module
from sugarcubes.frontend_assets import install_canvas_module_mime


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
