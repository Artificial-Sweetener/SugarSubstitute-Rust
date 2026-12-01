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
"""Locate the active Comfy server and execution runtime for startup, routes and queue requests."""

from __future__ import annotations

import sys


def installed_prompt_server() -> object | None:
    """Read the server exported by the already-loaded host module."""
    module = sys.modules.get("server")
    return getattr(module, "PromptServer", None) if module is not None else None


def prompt_server_instance(prompt_server: object) -> object:
    """Accept a direct instance for installation and retain explicit singleton absence."""
    return getattr(prompt_server, "instance", prompt_server)


def installed_prompt_server_instance() -> object | None:
    """Queue commands require the singleton on the live server class on every request."""
    return getattr(installed_prompt_server(), "instance", None)


def installed_execution_module() -> object | None:
    """Observe only the execution runtime that the host has already loaded."""
    return sys.modules.get("execution")
