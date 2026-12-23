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
"""Preserve native job identity and metadata while reordering the Comfy waiting heap."""

from __future__ import annotations

from collections import Counter
import heapq
import logging
import math

from ..authoring.queue_order import reordered_places
from ..comfy.queue_entries import PRIORITY_SLOT, PROMPT_ID_SLOT
from .responses import BackendError

# Keep existing queue-order log filters effective when a native job moves.
_LOGGER = logging.getLogger(f"{__package__}.queue_order_routes")


def _unorderable() -> BackendError:
    """Refuse a heap this code cannot order without guessing."""

    return BackendError(
        "ComfyUI's queue holds jobs in a form that cannot be reordered", status=409
    )


def reorder_waiting_jobs(queue: object, order: list[str]) -> list[str]:
    """Reorder ComfyUI's waiting jobs in place and return their identifiers in run order.

    ComfyUI keeps waiting jobs in a heap of tuples whose first item is the job's place and
    whose second is its identifier, and offers no way to move one. The jobs are moved
    here, under the queue's own lock, by exchanging their places: every job keeps its
    identifier, its prompt and the credentials ComfyUI holds for it, which resubmitting a
    job would lose.

    Nothing moves unless the whole heap and the named jobs can be ordered: every entry has a
    finite place and an identifier, no named identifier belongs to two waiting jobs, and no
    two jobs would share both place and identifier, which ComfyUI's heap cannot compare.
    """

    mutex: object = getattr(queue, "mutex", None)
    enter: object = getattr(mutex, "__enter__", None)
    leave: object = getattr(mutex, "__exit__", None)
    if not callable(enter) or not callable(leave):
        raise BackendError("ComfyUI's queue is unavailable", status=503)
    enter()
    try:
        items: object = getattr(queue, "queue", None)
        if not isinstance(items, list):
            raise BackendError("ComfyUI's queue is unavailable", status=503)
        waiting: list[tuple[float, str]] = []
        for item in items:
            if (
                not isinstance(item, tuple)
                or len(item) <= PROMPT_ID_SLOT
                or isinstance(item[PRIORITY_SLOT], bool)
                or not isinstance(item[PRIORITY_SLOT], (int, float))
                or not math.isfinite(item[PRIORITY_SLOT])
                or not isinstance(item[PROMPT_ID_SLOT], str)
            ):
                # An entry of a shape this code does not know must not be reordered blind.
                raise _unorderable()
            waiting.append((float(item[PRIORITY_SLOT]), item[PROMPT_ID_SLOT]))
        holders = Counter(job for _, job in waiting)
        if any(holders[job] > 1 for job in order):
            raise BackendError(
                "ComfyUI's queue holds more than one job under an identifier in this order",
                status=409,
            )
        places = reordered_places(waiting, order)
        if places:
            moved = [
                item
                if (place := places.get(item[PROMPT_ID_SLOT])) is None
                else (type(item[PRIORITY_SLOT])(place), *item[PROMPT_ID_SLOT:])
                for item in items
            ]
            ordered = {(item[PRIORITY_SLOT], item[PROMPT_ID_SLOT]) for item in moved}
            if len(ordered) != len(moved):
                raise _unorderable()
            heapq.heapify(moved)
            items[:] = moved
        result = [
            job
            for _, job in sorted(
                (item[PRIORITY_SLOT], item[PROMPT_ID_SLOT]) for item in items
            )
        ]
    finally:
        leave(None, None, None)
    if places:
        server: object = getattr(queue, "server", None)
        updated: object = getattr(server, "queue_updated", None)
        if callable(updated):
            updated()
        _LOGGER.info(
            "Waiting jobs reordered",
            extra={"operation": "queue_reorder", "moved": len(places)},
        )
    return result
