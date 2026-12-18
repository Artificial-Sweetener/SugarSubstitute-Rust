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
"""Prove cancelled callers drain blocking work and retain diagnostic failure context."""

from __future__ import annotations

import asyncio
from threading import Event
import pytest

from sugarcubes.runtime.worker_completion import (
    complete_blocking_work,
    complete_worker,
)
from tests.support.no_progress import wait_for_event, await_outcome


def test_blocking_failure_after_cancellation_remains_observable(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Report the original worker exception even when the request returns cancellation."""
    started, release = Event(), Event()

    def operation() -> None:
        """Expose a bounded blocking failure after the caller cancels its waiter."""
        started.set()
        wait_for_event(release, "Proof did not release the worker.")
        raise ValueError("fixture physical publication failed")

    async def exercise() -> None:
        """Retain the actual worker task until its exception is observed."""
        task = asyncio.create_task(complete_blocking_work(operation))
        try:
            await asyncio.to_thread(wait_for_event, started)
            for _ in range(3):
                task.cancel()
                await asyncio.sleep(0)
            assert not task.done()
        finally:
            release.set()
            with pytest.raises(asyncio.CancelledError):
                await task

    asyncio.run(exercise())
    assert len(caplog.records) == 1
    assert isinstance(caplog.records[0].exc_info, tuple)
    assert isinstance(caplog.records[0].exc_info[1], ValueError)
    assert str(caplog.records[0].exc_info[1]) == "fixture physical publication failed"


def test_repeated_cancellation_signals_once_and_drains_expected_stop(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A cooperative stop holds the lease until cleanup finishes without reporting an expected exit."""

    async def exercise() -> None:
        """Interleave a second cancellation with the worker's stop path."""
        signals: list[bool] = []
        started = asyncio.Event()
        stopping = asyncio.Event()
        release = asyncio.Event()

        def stop() -> None:
            """Notify the worker that it may finish."""
            signals.append(True)
            stopping.set()

        async def work() -> None:
            """Hold the last physical resource until the proof allows release."""
            started.set()
            await stopping.wait()
            await release.wait()
            raise InterruptedError

        worker = asyncio.create_task(work())
        operation = asyncio.create_task(
            complete_worker(worker, signal=stop, expected=(InterruptedError,))
        )
        await started.wait()
        await asyncio.sleep(0)
        try:
            operation.cancel()
            await stopping.wait()
            operation.cancel()
            await asyncio.sleep(0)
            assert not operation.done() and not worker.done()
        finally:
            release.set()
        with pytest.raises(asyncio.CancelledError):
            await operation
        assert worker.done() and signals == [True]

    asyncio.run(await_outcome(exercise()))
    assert not caplog.records
