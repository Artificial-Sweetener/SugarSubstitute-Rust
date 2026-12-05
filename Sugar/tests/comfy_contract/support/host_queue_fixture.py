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
"""Exercise installed queue observers against a separate instance of the running host's queue class."""

from __future__ import annotations

import asyncio
from importlib import import_module
from threading import Event, Lock
from time import monotonic
from uuid import uuid4
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

# How often a held native node asks Comfy whether the run was interrupted.
INTERRUPT_POLL_SECONDS = 0.05


async def wake_until_flags_read(queue: Any, poll_seconds: float) -> None:
    """Wait until Comfy's worker has read the queue flags, waking it until it does.

    ``set_flag`` wakes the worker once. A wake that lands while the worker is still busy after a
    job is lost, and the worker then sleeps its whole idle timeout (1000 s) before it reads them.
    """
    while queue.get_flags(reset=False):
        with queue.not_empty:
            queue.not_empty.notify()
        await asyncio.sleep(poll_seconds)


class NativeQueueHold:
    """Keep this disposable worker busy until its matching test releases it."""

    OUTPUT_NODE = True
    RETURN_TYPES = ()
    FUNCTION = "hold"
    CATEGORY = "testing"
    _lock = Lock()
    _events: dict[str, Event] = {}

    @classmethod
    def INPUT_TYPES(cls) -> dict[str, object]:
        return {
            "required": {"token": ("STRING", {})},
            "optional": {"behavior": (["hold", "interrupt", "error", "previews"],)},
        }

    @classmethod
    def open(cls) -> str:
        token = str(uuid4())
        with cls._lock:
            cls._events[token] = Event()
        return token

    @classmethod
    def release(cls, token: str) -> None:
        with cls._lock:
            event = cls._events.pop(token, None)
        if event:
            event.set()

    @classmethod
    def release_all(cls) -> None:
        """Let every held node finish when its scenario ended without releasing it."""
        with cls._lock:
            events = list(cls._events.values())
            cls._events.clear()
        for event in events:
            event.set()

    def hold(self, token: str, behavior: str = "hold") -> tuple[()]:
        with self._lock:
            event = self._events.get(token)
        if event:
            try:
                guard = import_module(".no_progress", __package__)
                if behavior == "previews":
                    from PIL import Image

                    progress = import_module("comfy.utils").ProgressBar(10)
                    for step, pixel in ((3, (17, 85, 204)), (7, (200, 30, 90))):
                        progress.update_absolute(
                            step, preview=("PNG", Image.new("RGB", (2, 1), pixel), None)
                        )
                if behavior == "interrupt":
                    check = import_module(
                        "comfy.model_management"
                    ).throw_exception_if_processing_interrupted
                    deadline = monotonic() + guard.HANG_GUARD_SECONDS
                    while not event.wait(INTERRUPT_POLL_SECONDS):
                        check()
                        if monotonic() >= deadline:
                            raise guard.HangGuardExpired(
                                "The native worker received neither an interrupt nor a release"
                            )
                else:
                    guard.wait_for_event(
                        event, "the browser to release its pending queue"
                    )
                if behavior == "error":
                    raise ValueError(
                        "Compatibility image evaluation failed at the held native node"
                    )
            finally:
                self.release(token)
        return ()


def queue_observations(server: Any, package: str) -> dict[str, Any]:
    """Preserve native transitions, observer deliveries and the point of a rejected host call."""
    inserted: list[list[str]] = []
    retired: list[str] = []
    observed: dict[str, Any] = {"accepted": inserted, "retired": retired}
    step = "construct an isolated native queue"
    try:
        queue = type(server.prompt_queue)(SimpleNamespace(queue_updated=lambda: None))
        usage = import_module(
            ".model_library.infrastructure.comfy_model_usage", package
        )
        saving = import_module(".output_saving.infrastructure.queue_lifecycle", package)
        original_done = queue.task_done
        step = "install queue observers"
        model = usage.ComfyModelUsageObserver(
            queue,
            SimpleNamespace(
                record_values=lambda values: inserted.append(sorted(values))
            ),
        )
        lifecycle = saving.SavingQueueLifecycle(
            queue, SimpleNamespace(discard=retired.append)
        )
        step = "insert three native prompt tuples"
        for order, identity in enumerate(("running", "cancel", "clear")):
            queue.put(
                (
                    order,
                    identity,
                    {"1": {"inputs": {"value": identity}}},
                    {"outside": "extra"},
                    [],
                    {},
                )
            )
        step = "move first item to running"
        item, index = queue.get(timeout=0)
        observed["running"] = item[1]
        observed["beforeCancel"] = sorted(lifecycle.live_ids())
        step = "read live identities through the legacy snapshot alone"
        with patch.object(queue, "get_current_queue_volatile", None, create=True):
            observed["legacySnapshot"] = sorted(lifecycle.live_ids())
        step = "cancel one pending item"
        observed["cancelResult"] = queue.delete_queue_item(
            lambda pending: pending[1] == "cancel"
        )
        observed["afterCancel"] = sorted(lifecycle.live_ids())
        step = "clear pending work"
        queue.wipe_queue()
        observed["afterClear"] = sorted(lifecycle.live_ids())
        step = "complete running work"
        queue.task_done(index, {"outputs": {}}, status=None)
        observed["afterCompletion"] = sorted(lifecycle.live_ids())
        observed["history"] = sorted(queue.history)
        step = "release while another extension retains the insertion wrapper"
        retained = queue.put

        def later_extension(value: object) -> object:
            return retained(value)

        queue.put = later_extension
        model.close()
        lifecycle.close()
        queue.put((4, "after-release", {}, {}, [], {}))
        observed["laterExtensionRetained"] = queue.put is later_extension
        observed["completionRestored"] = queue.task_done == original_done
        observed["afterRelease"] = sorted(lifecycle.live_ids())
    except (
        AttributeError,
        ImportError,
        IndexError,
        KeyError,
        RuntimeError,
        TypeError,
        ValueError,
    ) as error:
        observed["failedStep"] = step
        observed["error"] = f"{type(error).__name__}: {error}"
    return observed
