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
"""Prove how many workers a host run uses and that their verdicts read as one run's."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest

from tools.compatibility.host_workers import (
    UNMEASURED_WORKER_BYTES,
    measured_worker_bytes,
    run_workers,
    verdicts,
    worker_count,
)

GIB = 1024**3


def test_the_worker_count_fits_measured_memory_and_the_spec_files() -> None:
    assert worker_count(40 * GIB, 3 * GIB, 100) == min(10, os.cpu_count() or 1)
    assert worker_count(2 * GIB, 3 * GIB, 100) == 1
    assert worker_count(400 * GIB, 1 * GIB, 2) == 2


def test_an_unmeasured_machine_plans_for_a_large_worker(tmp_path: Path) -> None:
    measurements = tmp_path / "worker-memory.json"
    assert measured_worker_bytes(measurements) == UNMEASURED_WORKER_BYTES
    measurements.write_text(json.dumps({"worker_bytes": 2 * GIB}), encoding="utf-8")
    assert measured_worker_bytes(measurements) == 2 * GIB


def test_workers_begin_together_and_report_the_memory_each_used(tmp_path: Path) -> None:
    gate = tmp_path / "gate"
    # Each worker marks itself ready, then waits for the shared go before it finishes.
    script = (
        "import pathlib,sys,time;g=pathlib.Path(sys.argv[1]);"
        "(g/f'worker-{sys.argv[2]}.ready').write_text('up');"
        "[time.sleep(0.05) for _ in iter(lambda:(g/'go').exists(),True)];"
        "sys.exit(int(sys.argv[2])==2)"
    )
    readings = iter([10 * GIB])
    codes, used = run_workers(
        lambda index, total: [sys.executable, "-c", script, str(gate), str(index)],
        2,
        gate,
        sample=lambda: next(readings, 6 * GIB),
    )
    assert codes == [0, 1]
    assert used == 2 * GIB


def report(*specs: tuple[str, str]) -> dict[str, object]:
    """A Playwright JSON report holding the given spec titles and outcomes."""
    return {
        "suites": [
            {
                "title": "menus.live.ts",
                "specs": [
                    {
                        "title": title,
                        "tests": [{"projectName": "chromium", "status": status}],
                    }
                    for title, status in specs
                ],
            }
        ]
    }


def test_sharded_verdicts_read_like_a_single_runs(tmp_path: Path) -> None:
    single, one, two = (tmp_path / name for name in ("single", "one", "two"))
    for folder, content in (
        (single, report(("opens", "expected"), ("closes", "flaky"))),
        (one, report(("opens", "expected"))),
        (two, report(("closes", "flaky"))),
    ):
        folder.mkdir()
        (folder / "checks.json").write_text(json.dumps(content), encoding="utf-8")
    assert verdicts([one, two]) == verdicts([single])
    with pytest.raises(ValueError, match="more than one worker"):
        verdicts([single, one])
