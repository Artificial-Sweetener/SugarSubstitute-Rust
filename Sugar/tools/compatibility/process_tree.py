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
"""Measure and stop process trees, and read the memory the machine has left.

A host worker is a harness process with a ComfyUI server, a Playwright runner and a browser
below it, so its memory is the sum over that tree. Measuring the tree, not the machine's drop in
available memory, keeps other programs out of the measurement.

A virtual environment's ``python.exe`` on Windows is a launcher that runs the real interpreter as
its child, so a server is stopped only once every process below the launched one has exited.
"""

from __future__ import annotations

import ctypes
import os
import signal
import subprocess
import sys
import time
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

# Windows process access needed to read another process's memory counters.
_QUERY_LIMITED_INFORMATION = 0x1000
# Windows process access needed to end a process and wait for its exit.
_TERMINATE = 0x0001
_SYNCHRONIZE = 0x00100000
_WAIT_FOREVER = 0xFFFFFFFF
_SNAPSHOT_PROCESSES = 0x2


class _MemoryStatus(ctypes.Structure):
    _fields_ = [
        ("length", ctypes.c_ulong),
        ("load", ctypes.c_ulong),
        ("total_physical", ctypes.c_ulonglong),
        ("available_physical", ctypes.c_ulonglong),
        ("total_commit", ctypes.c_ulonglong),
        ("available_commit", ctypes.c_ulonglong),
        ("total_virtual", ctypes.c_ulonglong),
        ("available_virtual", ctypes.c_ulonglong),
        ("available_extended", ctypes.c_ulonglong),
    ]


class _ProcessEntry(ctypes.Structure):
    _fields_ = [
        ("size", ctypes.c_ulong),
        ("usage", ctypes.c_ulong),
        ("pid", ctypes.c_ulong),
        ("heap", ctypes.c_size_t),
        ("module", ctypes.c_ulong),
        ("threads", ctypes.c_ulong),
        ("parent", ctypes.c_ulong),
        ("priority", ctypes.c_long),
        ("flags", ctypes.c_ulong),
        ("executable", ctypes.c_wchar * 260),
    ]


class _MemoryCounters(ctypes.Structure):
    _fields_ = [
        ("size", ctypes.c_ulong),
        ("page_faults", ctypes.c_ulong),
        ("peak_working_set", ctypes.c_size_t),
        ("working_set", ctypes.c_size_t),
        ("peak_paged_pool", ctypes.c_size_t),
        ("paged_pool", ctypes.c_size_t),
        ("peak_nonpaged_pool", ctypes.c_size_t),
        ("nonpaged_pool", ctypes.c_size_t),
        ("pagefile", ctypes.c_size_t),
        ("peak_pagefile", ctypes.c_size_t),
        ("private", ctypes.c_size_t),
    ]


# Each platform reads and ends processes through its own interface; only one set is defined.
if sys.platform == "win32":

    def available_memory() -> int:
        """Bytes a new worker can still commit without paging the running ones out."""
        status = _MemoryStatus()
        status.length = ctypes.sizeof(_MemoryStatus)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            raise OSError("GlobalMemoryStatusEx failed")
        return int(min(status.available_physical, status.available_commit))

    def _parents() -> dict[int, int]:
        """Every running process's parent."""
        kernel32 = ctypes.windll.kernel32
        kernel32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
        snapshot = kernel32.CreateToolhelp32Snapshot(_SNAPSHOT_PROCESSES, 0)
        if snapshot in (None, ctypes.c_void_p(-1).value):
            raise OSError("CreateToolhelp32Snapshot failed")
        entry = _ProcessEntry()
        entry.size = ctypes.sizeof(_ProcessEntry)
        parents = {}
        try:
            found = kernel32.Process32FirstW(
                ctypes.c_void_p(snapshot), ctypes.byref(entry)
            )
            while found:
                parents[int(entry.pid)] = int(entry.parent)
                found = kernel32.Process32NextW(
                    ctypes.c_void_p(snapshot), ctypes.byref(entry)
                )
        finally:
            kernel32.CloseHandle(ctypes.c_void_p(snapshot))
        return parents

    def _private_bytes(pid: int) -> int:
        """Memory one process has committed for itself; a process that has exited holds none."""
        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        handle = kernel32.OpenProcess(_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return 0
        counters = _MemoryCounters()
        counters.size = ctypes.sizeof(_MemoryCounters)
        try:
            if not kernel32.K32GetProcessMemoryInfo(
                ctypes.c_void_p(handle), ctypes.byref(counters), counters.size
            ):
                return 0
            return int(counters.private)
        finally:
            kernel32.CloseHandle(ctypes.c_void_p(handle))

    def _end(process: subprocess.Popen[bytes], descendants: set[int]) -> None:
        """End a process and the given descendants, returning once all of them have exited."""
        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        # Holding a handle keeps each identity valid until it is waited on, so a reused pid never
        # stands in for a process that already exited.
        handles = [
            handle
            for pid in descendants
            if (handle := kernel32.OpenProcess(_TERMINATE | _SYNCHRONIZE, False, pid))
        ]
        try:
            process.terminate()
            process.wait()
            for handle in handles:
                kernel32.TerminateProcess(ctypes.c_void_p(handle), 1)
                kernel32.WaitForSingleObject(ctypes.c_void_p(handle), _WAIT_FOREVER)
        finally:
            for handle in handles:
                kernel32.CloseHandle(ctypes.c_void_p(handle))

else:

    def available_memory() -> int:
        """Bytes a new worker can still commit without paging the running ones out."""
        with open("/proc/meminfo", encoding="utf-8") as meminfo:
            for line in meminfo:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) * 1024
        raise OSError("The available memory cannot be read on this platform")

    def _parents() -> dict[int, int]:
        """Every running process's parent."""
        parents = {}
        for stat in Path("/proc").glob("[0-9]*/stat"):
            try:
                fields = stat.read_text(encoding="utf-8").rpartition(")")[2].split()
            except OSError:
                continue
            parents[int(stat.parent.name)] = int(fields[1])
        return parents

    def _private_bytes(pid: int) -> int:
        """Memory one process has committed for itself; a process that has exited holds none."""
        try:
            status = Path(f"/proc/{pid}/status").read_text(encoding="utf-8")
        except OSError:
            return 0
        for line in status.splitlines():
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) * 1024
        return 0

    def _end(process: subprocess.Popen[bytes], descendants: set[int]) -> None:
        """End a process and the given descendants, returning once all of them have exited."""
        process.terminate()
        process.wait()
        for pid in descendants:
            try:
                os.kill(pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        while any(Path(f"/proc/{pid}").exists() for pid in descendants):
            time.sleep(0.1)


def process_tree(roots: Iterable[int]) -> set[int]:
    """The given processes and every running process below them."""
    children: dict[int, list[int]] = defaultdict(list)
    for pid, parent in _parents().items():
        if pid != parent:
            children[parent].append(pid)
    seen: set[int] = set()
    pending = list(roots)
    while pending:
        pid = pending.pop()
        if pid not in seen:
            seen.add(pid)
            pending.extend(children[pid])
    return seen


def tree_memory(roots: Iterable[int]) -> int:
    """Bytes held by the given processes and every process below them."""
    return sum(_private_bytes(pid) for pid in process_tree(roots))


def stop_tree(process: subprocess.Popen[bytes]) -> None:
    """End a process and everything below it, returning once all of them have exited."""
    _end(process, process_tree([process.pid]) - {process.pid})
