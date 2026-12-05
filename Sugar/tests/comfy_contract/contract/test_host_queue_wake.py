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
"""Prove the scenario reset reaches a Comfy worker whose single wake-up was lost."""

from __future__ import annotations

import asyncio
import threading

from tests.comfy_contract.support.host_queue_fixture import wake_until_flags_read

# Comfy's worker waits this long for work when nothing needs collecting; a reset must not wait it out.
IDLE_TIMEOUT_SECONDS = 1000.0


class WorkerQueue:
    """The parts of Comfy's PromptQueue its worker loop waits on, as every supported host has them."""

    def __init__(self) -> None:
        self.mutex = threading.RLock()
        self.not_empty = threading.Condition(self.mutex)
        self.queue: list[object] = []
        self.flags: dict[str, object] = {}
        self.idle_timeouts = 0

    def get(self, timeout: float | None = None) -> object | None:
        with self.not_empty:
            while len(self.queue) == 0:
                if not self.not_empty.wait(timeout=timeout):
                    self.idle_timeouts += 1
                if timeout is not None and len(self.queue) == 0:
                    return None
            return self.queue.pop()

    def set_flag(self, name: str, data: object) -> None:
        with self.mutex:
            self.flags[name] = data
            self.not_empty.notify()

    def get_flags(self, reset: bool = True) -> dict[str, object]:
        with self.mutex:
            flags = dict(self.flags)
            if reset:
                self.flags = {}
            return flags


def test_a_reset_wakes_a_worker_that_missed_the_flags_wake_up() -> None:
    queue = WorkerQueue()
    busy = threading.Event()
    stop = threading.Event()

    def worker() -> None:
        # The worker is still finishing a job when the reset sets its flag, then waits idle.
        busy.wait()
        while not stop.is_set():
            queue.get(IDLE_TIMEOUT_SECONDS)
            queue.get_flags()

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    queue.set_flag("free_memory", True)
    busy.set()
    asyncio.run(wake_until_flags_read(queue, 0.01))
    # The worker read the flags because the reset woke it, not because its idle wait ran out.
    assert queue.get_flags(reset=False) == {}
    assert queue.idle_timeouts == 0
    stop.set()
    # A queued item ends the worker's wait however its loop is timed.
    with queue.not_empty:
        queue.queue.append("stop")
        queue.not_empty.notify()
    thread.join()
