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
"""Run one host's scenarios across several workers, each with its own ComfyUI server.

The worker count comes from memory: the memory a worker used in the last measured run on this
machine, against the memory available now. Workers start one at a time and begin their scenarios
together once every server answers, because a server starting beside running scenarios slows
them past their waits. Each worker writes an ordinary host run folder, so its verdicts, coverage
and forms read exactly like a single-worker run's.

Run ``python -m tools.compatibility.host_workers --comfy ... --python ... --output OUT -- <Playwright
arguments>``; ``--workers`` fixes the count.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import subprocess
import sys
import time
from collections.abc import Callable, Sequence
from pathlib import Path

from tools.compatibility.pack_install import SUGAR

MEASUREMENT_NAME = "worker-memory.json"
# Before any run on this machine has been measured, plan for a worker larger than any seen so far.
UNMEASURED_WORKER_BYTES = 4 * 1024**3
# Leave room for the operating system, the editor and memory a worker may still grow into.
USABLE_SHARE = 0.75
SAMPLE_SECONDS = 5


def available_memory() -> int:
    """Bytes a new worker can still commit without paging the running ones out."""
    if os.name == "nt":

        class MemoryStatus(ctypes.Structure):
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

        status = MemoryStatus()
        status.length = ctypes.sizeof(MemoryStatus)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            raise OSError("GlobalMemoryStatusEx failed")
        return int(min(status.available_physical, status.available_commit))
    with open("/proc/meminfo", encoding="utf-8") as meminfo:
        for line in meminfo:
            if line.startswith("MemAvailable:"):
                return int(line.split()[1]) * 1024
    raise OSError("The available memory cannot be read on this platform")


def worker_count(available: int, worker_bytes: int, scenario_files: int) -> int:
    """Fit as many workers as memory allows, never more than there are spec files to split."""
    fitting = int(available * USABLE_SHARE) // max(worker_bytes, 1)
    return max(1, min(fitting, scenario_files, os.cpu_count() or 1))


def measured_worker_bytes(measurements: Path) -> int:
    """The memory one worker used in the last measured run on this machine."""
    if not measurements.is_file():
        return UNMEASURED_WORKER_BYTES
    recorded: dict[str, int] = json.loads(measurements.read_bytes())
    return recorded["worker_bytes"]


def run_workers(
    command: Callable[[int, int], list[str]],
    count: int,
    gate: Path,
    sample: Callable[[], int] = available_memory,
) -> tuple[list[int], int]:
    """Start the workers through one start gate and return their exit codes and memory use.

    Memory use is the largest drop in available memory below the level before the first worker
    started, divided across the workers.
    """
    baseline = lowest = sample()
    processes: list[subprocess.Popen[bytes]] = []
    gate.mkdir(parents=True, exist_ok=True)
    for index in range(1, count + 1):
        process = subprocess.Popen(command(index, count), cwd=SUGAR)
        processes.append(process)
        while process.poll() is None and not (gate / f"worker-{index}.ready").exists():
            time.sleep(1)
            lowest = min(lowest, sample())
    (gate / "go").write_text("go", encoding="utf-8")
    lowest = min(lowest, sample())
    while any(process.poll() is None for process in processes):
        time.sleep(SAMPLE_SECONDS)
        lowest = min(lowest, sample())
    return [process.wait() for process in processes], max(
        (baseline - lowest) // count, 1
    )


def _entries(value: object, key: str) -> list[dict[str, object]]:
    """Read a list of report objects, rejecting a report Playwright did not write."""
    items = value.get(key, []) if isinstance(value, dict) else None
    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
        raise ValueError(f"Malformed Playwright report: {key}")
    return items


def verdicts(runs: Sequence[Path]) -> dict[str, str]:
    """Read each scenario's final outcome from the Playwright reports of one or more runs."""
    outcomes: dict[str, str] = {}

    def visit(suite: dict[str, object], titles: list[str]) -> None:
        title = str(suite.get("title", ""))
        path = [*titles, title] if title else titles
        for spec in _entries(suite, "specs"):
            for test in _entries(spec, "tests"):
                name = " > ".join([*path, str(spec["title"]), str(test["projectName"])])
                if name in outcomes:
                    raise ValueError(f"{name} ran in more than one worker")
                outcomes[name] = str(test["status"])
        for child in _entries(suite, "suites"):
            visit(child, path)

    for run in runs:
        for suite in _entries(json.loads((run / "checks.json").read_bytes()), "suites"):
            visit(suite, [])
    return outcomes


def main() -> int:
    """Split one host's run across the workers its memory allows."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy", type=Path, required=True)
    parser.add_argument("--python", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=int, help="Use this many workers")
    parser.add_argument("--selection", type=Path)
    parser.add_argument("--test-timeout", type=int, default=10800)
    parser.add_argument("playwright_args", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    measurements = output.parent / MEASUREMENT_NAME
    worker_bytes = measured_worker_bytes(measurements)
    available = available_memory()
    files = len(list((SUGAR / "tests/comfy_contract/integration").glob("*.live.ts")))
    count = args.workers or worker_count(available, worker_bytes, files)
    passthrough = [a for a in args.playwright_args if a != "--"]

    def command(index: int, total: int) -> list[str]:
        shard = [f"--shard={index}/{total}"] if total > 1 else []
        selection = ["--selection", str(args.selection)] if args.selection else []
        return [
            sys.executable,
            "-m",
            "tools.compatibility.host",
            "--comfy",
            str(args.comfy),
            "--python",
            str(args.python),
            "--output",
            str(output / f"worker-{index}"),
            "--test-timeout",
            str(args.test_timeout),
            "--start-gate",
            str(output / "gate"),
            *selection,
            "--",
            *passthrough,
            *shard,
        ]

    started = time.monotonic()
    codes, used = run_workers(command, count, output / "gate")
    record = {
        "workers": count,
        "planned_worker_bytes": worker_bytes,
        "available_bytes": available,
        "worker_bytes": used,
        "seconds": round(time.monotonic() - started),
        "exit_codes": codes,
    }
    (output / "workers.json").write_text(
        json.dumps(record, indent=2) + "\n", encoding="utf-8"
    )
    measurements.write_text(
        json.dumps({"worker_bytes": used}, indent=2) + "\n", encoding="utf-8"
    )
    return max(codes, default=0)


if __name__ == "__main__":
    raise SystemExit(main())
