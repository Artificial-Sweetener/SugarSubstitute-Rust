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
"""Schedule serial, coalesced enrichment independently of scans and foreground requests."""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import asynccontextmanager
import logging

from ..application.automatic_enrichment import AutomaticModelEnrichment
from ..application.ports import ModelCatalogRepository
from .jobs import ModelBackgroundJobs, ModelJob

_LOGGER = logging.getLogger(__name__)
# How many recently shown models are remembered for the front of a reconsidered backlog.
_SHOWN_MODELS = 512


class ModelEnrichmentWorker:
    """Process one model at a time and prioritize model fields currently in use."""

    def __init__(
        self,
        repository: ModelCatalogRepository,
        enrichment: AutomaticModelEnrichment,
        jobs: ModelBackgroundJobs,
        interval: float = 60,
        *,
        after_refresh: Callable[[str], Awaitable[None]] | None = None,
        published: Callable[[Sequence[str]], Awaitable[None]] | None = None,
    ) -> None:
        """Bind the authoritative use case and job owner to a bounded scheduler.

        ``after_refresh`` runs for a model once its enrichment found provider metadata and
        has released the metadata lease, so follow-up work takes a lease of its own.
        ``published`` announces a finished job to catalog consumers: what a card shows can
        change without any catalog row changing, when a lookup finds nothing or a fetch fails.
        """
        self._repository = repository
        self._enrichment = enrichment
        self._jobs = jobs
        self._after_refresh = after_refresh
        self._published = published
        self._interval = interval
        self._reconsider = False
        self._catch_up: tuple[str, Callable[[], None]] | None = None
        self._shown: OrderedDict[str, None] = OrderedDict()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._pending: OrderedDict[str, tuple[bool, str | None]] = OrderedDict()
        self._wake = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._current: str | None = None
        self._paused = 0
        self._generation = 0
        self._ready = asyncio.Event()
        self._ready.set()
        self._idle = asyncio.Event()
        self._idle.set()

    def start(self) -> None:
        """Start once after scanning publishes approved catalog evidence."""
        if self._task is None:
            self._loop = asyncio.get_running_loop()
            self._task = asyncio.create_task(self._run())
            self._task.add_done_callback(self._observe_failure)

    def prioritize(self, identities: Sequence[str]) -> None:
        """Move visible models that are still waiting ahead of the rest of the backlog.

        A model that is owed nothing is not queued: naming it changes nothing.
        """
        for identity in reversed(identities):
            self._shown[identity] = None
            self._shown.move_to_end(identity, last=False)
        while len(self._shown) > _SHOWN_MODELS:
            self._shown.popitem()
        for identity in reversed(identities):
            if identity in self._pending:
                self._pending.move_to_end(identity, last=False)
        self._wake.set()

    def reconsider(self) -> None:
        """Re-evaluate every model on the scheduler's next turn, after a preference changed.

        Safe from any thread: settings are saved off the host loop.
        """
        self._reconsider = True
        if self._loop is not None and not self._loop.is_closed():
            self._loop.call_soon_threadsafe(self._wake.set)

    async def refill(self, *, verify_files: bool = True) -> None:
        """Append current candidates while retaining visible-model priority.

        The idle timer passes ``verify_files=False``: it exists to pick up retries that came
        due, and leaves checking stored image files to a start or a folder scan.
        """
        await self._ready.wait()
        generation = self._generation
        entries = await asyncio.to_thread(self._repository.list_entries)
        owed = await asyncio.to_thread(
            lambda: self._enrichment.owed(
                sorted(entries, key=lambda item: item.evidence.size_bytes),
                verify_files=verify_files,
            )
        )
        if generation == self._generation:
            for identity in owed:
                if identity != self._current:
                    self._pending.setdefault(identity, (True, None))
        self._wake.set()

    @asynccontextmanager
    async def pause(self) -> AsyncIterator[None]:
        """Drain the current automatic job and prevent a new scheduler decision during maintenance."""
        self._paused += 1
        self._ready.clear()
        try:
            await self._idle.wait()
            yield
        finally:
            self._paused -= 1
            if not self._paused:
                self._ready.set()
                self._wake.set()

    def discard_pending(self) -> None:
        """Invalidate both queued candidates and refill results chosen before maintenance."""
        self._generation += 1
        self._pending.clear()

    def reconsider_misses(self, provider: str, invalidate: Callable[[], None]) -> None:
        """Coalesce effective configuration changes into one pass on the worker loop."""

        def schedule() -> None:
            self._catch_up = (provider, invalidate)
            self._reconsider = True
            self._wake.set()

        loop = self._loop
        if loop is None:
            schedule()
        elif not loop.is_closed():
            loop.call_soon_threadsafe(schedule)

    async def request_refresh(
        self, provider: str, *, misses_only: bool = False
    ) -> None:
        """Queue deliberate current-policy refresh without deleting existing presentation."""
        eligible = (
            self._enrichment.can_retry_miss
            if misses_only
            else self._enrichment.supports_provider
        )

        def candidates() -> tuple[str, ...]:
            return tuple(
                entry.evidence.location_id
                for entry in self._repository.list_entries()
                if eligible(entry, provider)
            )

        generation = self._generation
        identities = await asyncio.to_thread(candidates)
        if generation != self._generation:
            return
        for identity in identities:
            self._pending[identity] = (False, provider if misses_only else None)
        self._wake.set()
        self.start()

    async def refresh(
        self,
        model_id: str,
        *,
        automatic: bool = False,
        retry_provider: str | None = None,
    ) -> ModelJob:
        """Share one per-model job between automatic and explicit consumer requests."""
        if await asyncio.to_thread(self._repository.find_entry, model_id) is None:
            raise ValueError("The requested model was not found in the catalog.")

        async def operation() -> dict[str, object]:
            """Run follow-up work only after the enrichment released its metadata lease."""
            before = await asyncio.to_thread(self._repository.revision)
            try:
                result = await self._enrichment.refresh(
                    model_id, automatic=automatic, retry_provider=retry_provider
                )
            finally:
                # A job that changed a catalog row announced itself with that commit.
                if self._published is not None and before == await asyncio.to_thread(
                    self._repository.revision
                ):
                    await self._published((model_id,))
            if result.get("status") == "found" and self._after_refresh is not None:
                await self._after_refresh(model_id)
            return result

        return self._jobs.start(f"metadata-refresh:{model_id}", operation)

    def status(self) -> dict[str, object]:
        """Report progress independently of the completed stat-only scan."""
        return {
            "queued": len(self._pending),
            "modelId": self._current,
            "running": self._task is not None and not self._task.done(),
        }

    async def close(self) -> None:
        """Drain the scheduler before the shared job owner closes its operations."""
        if self._task is not None:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            self._task = None
        self._pending.clear()

    async def _run(self) -> None:
        """Drain serial batches and reconsider durable retry decisions on idle turns."""
        while True:
            self._wake.clear()
            if self._reconsider:
                await self._refill_reconsidered()
            while self._pending:
                await self._ready.wait()
                if self._reconsider:
                    await self._refill_reconsidered()
                if not self._pending:
                    break
                self._current, (automatic, retry_provider) = self._pending.popitem(
                    last=False
                )
                self._idle.clear()
                try:
                    job = await self.refresh(
                        self._current,
                        automatic=automatic,
                        retry_provider=retry_provider,
                    )
                    await self._jobs.wait(job.job_id)
                except (OSError, RuntimeError, ValueError):
                    _LOGGER.exception(
                        "Automatic model enrichment could not be scheduled",
                        extra={"model_id": self._current},
                    )
                finally:
                    self._current = None
                    self._idle.set()
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=self._interval)
            except TimeoutError:
                await self.refill(verify_files=False)

    async def _refill_reconsidered(self) -> None:
        """Queue the models a changed preference made stale without waiting for an idle poll.

        The models consumers showed most recently go first, so what a person is looking at
        changes first.
        """
        self._reconsider = False
        catch_up, self._catch_up = self._catch_up, None
        if catch_up is not None:
            provider, invalidate = catch_up
            await self._ready.wait()
            invalidate()
            await self.request_refresh(provider, misses_only=True)
        await self.refill()
        self.prioritize(tuple(self._shown))

    def _observe_failure(self, task: asyncio.Task[None]) -> None:
        """Surface unexpected lifecycle failures rather than silently abandoning the backlog."""
        if not task.cancelled():
            error = task.exception()
            if error is not None:
                _LOGGER.error(
                    "Automatic model enrichment worker stopped",
                    exc_info=(type(error), error, error.__traceback__),
                )
