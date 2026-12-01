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
"""Resolve the current queue from the native server for optional observers and required execution."""

from __future__ import annotations

from typing import Protocol, TypeVar

_Queue = TypeVar("_Queue", covariant=True)


class NativeQueueServer(Protocol[_Queue]):
    """Expose the native queue with the concrete capabilities required by its caller."""

    @property
    def prompt_queue(self) -> _Queue:
        """Return the queue installed when this property is accessed."""
        ...


def optional_prompt_queue(prompt_server: object) -> object | None:
    """Leave availability handling to the feature that owns the observer or HTTP response."""
    return getattr(prompt_server, "prompt_queue", None)


def required_prompt_queue(instance: NativeQueueServer[_Queue]) -> _Queue:
    """Read the server's queue for the current insertion and propagate an absent native property."""
    return instance.prompt_queue
