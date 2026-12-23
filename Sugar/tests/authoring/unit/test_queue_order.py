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
"""Prove waiting jobs are reordered in place, without losing or inventing any."""

from __future__ import annotations

import heapq
import threading
from types import SimpleNamespace

import pytest

from sugarcubes.authoring.queue_order import reordered_places
from sugarcubes.backend.native_waiting_queue import reorder_waiting_jobs
from sugarcubes.backend.responses import BackendError


class _Server:
    def __init__(self) -> None:
        self.updates = 0

    def queue_updated(self) -> None:
        self.updates += 1


class _Queue:
    """ComfyUI's queue as far as reordering touches it: a locked heap of job tuples."""

    def __init__(self, jobs: list[tuple[object, ...]]) -> None:
        self.mutex = threading.RLock()
        self.queue = list(jobs)
        heapq.heapify(self.queue)
        self.server = _Server()

    def run_order(self) -> list[str]:
        return [str(item[1]) for item in sorted(self.queue)]


def test_named_jobs_exchange_the_places_they_already_hold() -> None:
    waiting = [(3.0, "a"), (4.0, "b"), (7.0, "c"), (9.0, "d")]

    assert reordered_places(waiting, ["d", "a", "c", "b"]) == {
        "d": 3.0,
        "a": 4.0,
        "b": 9.0,
    }
    # A job that is not named keeps its place, and the others move around it.
    assert reordered_places(waiting, ["c", "a"]) == {"c": 3.0, "a": 7.0}
    assert reordered_places(waiting, ["a", "b", "c", "d"]) == {}


def test_names_that_no_longer_wait_and_repeats_are_ignored() -> None:
    waiting = [(1.0, "a"), (2.0, "b")]

    assert reordered_places(waiting, ["gone", "b", "b", "a"]) == {"b": 1.0, "a": 2.0}
    assert reordered_places(waiting, []) == {}
    assert reordered_places([], ["a"]) == {}


def test_the_queue_is_reordered_in_place_and_keeps_every_job_whole() -> None:
    queue = _Queue(
        [
            (1, "a", {"prompt": 1}, {"extra": "a"}, ["9"], {"secret": "kept"}),
            (2, "b", {"prompt": 2}, {}, [], {}),
            (3, "c", {"prompt": 3}, {}, [], {}),
        ]
    )

    original_heap = queue.queue
    original = {item[1]: item for item in original_heap}
    assert reorder_waiting_jobs(queue, ["c", "a", "b"]) == ["c", "a", "b"]
    assert queue.run_order() == ["c", "a", "b"]
    assert queue.queue is original_heap
    for item in queue.queue:
        assert all(a is b for a, b in zip(item[1:], original[item[1]][1:], strict=True))
    moved = next(item for item in queue.queue if item[1] == "a")
    assert moved == (2, "a", {"prompt": 1}, {"extra": "a"}, ["9"], {"secret": "kept"})
    # The heap is still a heap, so ComfyUI takes the jobs in the new order.
    assert [heapq.heappop(queue.queue)[1] for _ in range(3)] == ["c", "a", "b"]
    assert queue.server.updates == 1


def test_an_unchanged_order_tells_nobody_and_an_unknown_shape_is_refused() -> None:
    queue = _Queue([(1, "a"), (2, "b")])

    assert reorder_waiting_jobs(queue, ["a", "b"]) == ["a", "b"]
    assert queue.server.updates == 0

    strange = _Queue([(1, "a")])
    strange.queue.append(("not a place", "b"))
    with pytest.raises(BackendError) as refused:
        reorder_waiting_jobs(strange, ["b", "a"])
    assert refused.value.status == 409
    assert strange.queue == [(1, "a"), ("not a place", "b")]

    with pytest.raises(BackendError) as missing:
        reorder_waiting_jobs(object(), ["a"])
    assert missing.value.status == 503


def test_native_notification_observes_committed_priorities_after_unlock() -> None:
    lock = threading.Lock()
    payload = {"private": "same object"}
    jobs = [(0.5, "first", payload), (1.5, "untouched"), (2.5, "last")]
    middle = jobs[1]
    notifications: list[list[tuple[object, ...]]] = []

    def notify() -> None:
        assert not lock.locked()
        notifications.append(sorted(jobs))

    queue = SimpleNamespace(
        queue=jobs, mutex=lock, server=SimpleNamespace(queue_updated=notify)
    )
    order = ["gone", "last", "last", "first"]
    assert reorder_waiting_jobs(queue, order) == ["last", "untouched", "first"]
    assert reorder_waiting_jobs(queue, order) == ["last", "untouched", "first"]
    assert notifications == [[(0.5, "last"), middle, (2.5, "first", payload)]]
    assert notifications[0][1] is middle
    assert notifications[0][2][2] is payload

    unavailable = SimpleNamespace(mutex=lock, queue=())
    with pytest.raises(BackendError) as missing:
        reorder_waiting_jobs(unavailable, order)
    assert missing.value.status == 503
    assert not lock.locked()


def test_a_named_identifier_two_waiting_jobs_share_is_refused_before_anything_moves() -> (
    None
):
    twins: list[tuple[object, ...]] = [
        (1, "a", {"prompt": 1}),
        (2, "twin", {"prompt": 2}),
        (3, "twin", {"prompt": 3}),
        (4, "b", {"prompt": 4}),
    ]
    queue = _Queue(twins)
    held = list(queue.queue)

    with pytest.raises(BackendError) as refused:
        reorder_waiting_jobs(queue, ["twin", "a"])
    assert refused.value.status == 409
    assert all(now is before for now, before in zip(queue.queue, held, strict=True))
    assert queue.server.updates == 0
    assert queue.mutex.acquire(blocking=False)
    queue.mutex.release()

    # Jobs that share an identifier nobody named keep their places while the others move.
    assert reorder_waiting_jobs(queue, ["b", "a"]) == ["b", "twin", "twin", "a"]
    assert {item[0]: item[2] for item in queue.queue} == {
        1: {"prompt": 4},
        2: {"prompt": 2},
        3: {"prompt": 3},
        4: {"prompt": 1},
    }
    assert queue.server.updates == 1


def test_waiting_jobs_that_cannot_be_ordered_are_refused_before_anything_moves() -> (
    None
):
    unplaced = SimpleNamespace(
        mutex=threading.Lock(),
        queue=[(1.0, "a"), (float("nan"), "b"), (3.0, "c")],
        server=_Server(),
    )
    held = list(unplaced.queue)
    with pytest.raises(BackendError) as refused:
        reorder_waiting_jobs(unplaced, ["c", "a"])
    assert refused.value.status == 409
    assert all(now is before for now, before in zip(unplaced.queue, held, strict=True))

    # Two jobs equal in place and identifier cannot be compared once others move around them.
    tied = SimpleNamespace(
        mutex=threading.Lock(),
        queue=[
            (1, "a", {}),
            (2, "same", {"prompt": 1}),
            (2, "same", {"prompt": 2}),
            (3, "b", {}),
        ],
        server=_Server(),
    )
    held = list(tied.queue)
    with pytest.raises(BackendError) as refused:
        reorder_waiting_jobs(tied, ["b", "a"])
    assert refused.value.status == 409
    assert all(now is before for now, before in zip(tied.queue, held, strict=True))
    assert tied.server.updates == 0
    assert not tied.mutex.locked()


def test_a_running_job_named_in_the_order_is_left_running_where_it_is() -> None:
    running = {0: (1, "running", {"prompt": 0})}
    queue = SimpleNamespace(
        mutex=threading.Lock(),
        queue=[(2, "a"), (3, "b")],
        currently_running=running,
        server=_Server(),
    )

    assert reorder_waiting_jobs(queue, ["running", "b", "foreign", "a"]) == ["b", "a"]
    assert queue.currently_running is running
    assert running == {0: (1, "running", {"prompt": 0})}
    assert sorted(queue.queue) == [(2, "b"), (3, "a")]


def test_a_reorder_waits_for_the_queue_lock_and_orders_the_queue_it_then_finds() -> (
    None
):
    class _Announced:
        """Say when the reorder reaches the lock, then make it wait as ComfyUI's own does."""

        def __init__(self) -> None:
            self.lock = threading.Lock()
            self.reached = threading.Event()

        def __enter__(self) -> None:
            self.reached.set()
            self.lock.acquire()

        def __exit__(self, *_: object) -> None:
            self.lock.release()

    mutex = _Announced()
    jobs = [(1, "a"), (2, "b"), (3, "c")]
    queue = SimpleNamespace(queue=jobs, mutex=mutex, server=_Server())
    answered: list[list[str]] = []
    mutex.lock.acquire()
    worker = threading.Thread(
        target=lambda: answered.append(reorder_waiting_jobs(queue, ["c", "b", "a"]))
    )
    worker.start()
    mutex.reached.wait()
    # While the reorder waits, ComfyUI cancels one named job and queues a new one.
    jobs.remove((2, "b"))
    heapq.heapify(jobs)
    heapq.heappush(jobs, (4, "d"))
    assert answered == []
    mutex.lock.release()
    worker.join()

    assert answered == [["c", "a", "d"]]
    assert sorted(jobs) == [(1, "c"), (3, "a"), (4, "d")]
    assert [heapq.heappop(jobs)[1] for _ in range(3)] == ["c", "a", "d"]
    assert queue.server.updates == 1
    assert not mutex.lock.locked()
