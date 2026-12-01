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
"""Bind and release the native queue instance methods observed by SugarCubes."""

from __future__ import annotations

from collections.abc import Callable
from typing import cast

QUEUE_INSERT = "put"
QUEUE_TERMINAL_METHODS = ("task_done", "wipe_queue", "delete_queue_item")


class NativeQueueMethod:
    """Capture one bound method and restore it only while our replacement owns that slot."""

    def __init__(self, queue: object, name: str, unavailable: str) -> None:
        """Resolve the callable before installing any wrapper that delegates to it."""
        original: object = getattr(queue, name, None)
        if not callable(original):
            raise RuntimeError(unavailable)
        self._queue = queue
        self._name = name
        self.original = cast(Callable[..., object], original)

    def replace(self, wrapper: Callable[..., object]) -> Callable[[], None]:
        """Install the observer and return the identity-checked release for this exact replacement."""
        setattr(self._queue, self._name, wrapper)

        def restore() -> None:
            """Preserve a later extension's method and the receiver of the captured original."""
            if getattr(self._queue, self._name, None) is wrapper:
                setattr(self._queue, self._name, self.original)

        return restore
