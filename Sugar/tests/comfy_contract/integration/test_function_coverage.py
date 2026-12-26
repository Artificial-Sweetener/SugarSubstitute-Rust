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
"""Prove a change narrows to the contracts that ran the functions it edits, and only when safe."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from tools.compatibility import impact as impact_module
from tools.compatibility.contract_manifest import LiveContract
from tools.compatibility.function_coverage import (
    ChangedCode,
    FunctionCoverage,
    changed_ranges,
    covering_contracts,
    measured_functions,
    record_coverage,
    shipped_modules,
)
from tools.compatibility.impact import assess
from tools.compatibility.select_proof import contracts_for_host

MODULE = "frontend/comfyui/feature.ts"
ASSET = "Sugar/web/comfyui/feature.js"
# The astral character in the header makes UTF-16 offsets differ from code points.
BASE = (
    "// \U0001f36c header\n"  # 0-13
    "export function first() {\n"  # 13-39
    "    const value = 1;\n"  # 39-60
    "    return () => value;\n"  # 60-84
    "}\n"  # 84-86
    "export function second() {\n"  # 86-113
    "    return 2;\n"  # 113-127
    "}\n"  # 127-129
)
# V8's ranges: each function from its keyword to its closing brace, the module as a whole.
FIRST = "20-85"
NESTED = "71-82"
SECOND = "93-128"
WHOLE = "0-129"
HOST = "core@1.0.0"
OTHER = "core@2.0.0"
EVERY_CONTRACT = {"loads", "first", "second", "nested", "server"}
EMPTY: FunctionCoverage = {"contracts": [], "measured": {}, "sets": [], "modules": {}}


def git(repository: Path, *args: str) -> str:
    return subprocess.check_output(
        [
            "git",
            "-c",
            "user.email=fixture@example.test",
            "-c",
            "user.name=Fixture",
            "-c",
            "commit.gpgSign=false",
            "-c",
            "core.autocrlf=false",
            *args,
        ],
        cwd=repository,
        text=True,
    ).strip()


def repository_with(repository: Path, files: dict[str, str]) -> str:
    """Commit the files and return the commit."""
    git(repository, "init", "-q")
    for name, text in files.items():
        path = repository / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    git(repository, "add", "--all", ".")
    git(repository, "commit", "-qm", "base")
    return git(repository, "rev-parse", "HEAD")


def edit(repository: Path, old: str, new: str) -> None:
    path = repository / ASSET
    text = path.read_bytes().decode("utf-8")
    assert text.count(old) == 1
    path.write_bytes(text.replace(old, new).encode("utf-8"))


def coverage_for(
    repository: Path, base: str, *, second_ran: bool = True
) -> FunctionCoverage:
    """Record the fixture module's functions on one host at the base blob."""
    functions = {
        WHOLE: {"loads", "first", "second", "nested"},
        FIRST: {"first", "nested"},
        NESTED: {"nested"},
    }
    if second_ran:
        functions[SECOND] = {"second"}
    return record_coverage(
        EMPTY,
        HOST,
        EVERY_CONTRACT,
        {MODULE: functions},
        shipped_modules(base, repository),
    )


@pytest.fixture
def base(tmp_path: Path) -> str:
    return repository_with(
        tmp_path, {ASSET: BASE, "Sugar/frontend/comfyui/feature.ts": "x"}
    )


def select(
    repository: Path,
    base: str,
    coverage: FunctionCoverage,
    hosts: tuple[str, ...] = (HOST,),
) -> set[str] | None:
    chosen = covering_contracts(
        coverage, MODULE, ChangedCode(base, None, repository), hosts, EVERY_CONTRACT
    )
    return None if chosen is None else chosen[0]


def test_changed_ranges_count_utf16_units_of_the_base_file(
    tmp_path: Path, base: str
) -> None:
    code = ChangedCode(base, None, tmp_path)
    edit(tmp_path, "    return 2;\n", "    return 3;\n")
    assert changed_ranges(code, ASSET.removeprefix("Sugar/")) == [(113, 127)]
    edit(tmp_path, "}\nexport function second", "}\n// note\nexport function second")
    assert changed_ranges(code, ASSET.removeprefix("Sugar/")) == [(86, 86), (113, 127)]


def test_an_edit_inside_a_function_selects_the_contracts_that_ran_it(
    tmp_path: Path, base: str
) -> None:
    edit(tmp_path, "    return 2;\n", "    return 3;\n")
    assert select(tmp_path, base, coverage_for(tmp_path, base)) == {"second"}


def test_a_line_wider_than_a_nested_function_selects_the_enclosing_one(
    tmp_path: Path, base: str
) -> None:
    edit(tmp_path, "    return () => value;\n", "    return () => value + 1;\n")
    assert select(tmp_path, base, coverage_for(tmp_path, base)) == {"first", "nested"}


def test_an_edit_in_a_function_no_scenario_ran_keeps_the_import_chain(
    tmp_path: Path, base: str
) -> None:
    edit(tmp_path, "    return 2;\n", "    return 3;\n")
    assert (
        select(tmp_path, base, coverage_for(tmp_path, base, second_ran=False)) is None
    )


def test_top_level_insertions_between_functions_keep_the_import_chain(
    tmp_path: Path, base: str
) -> None:
    edit(
        tmp_path,
        "}\nexport function second",
        "}\nconst added = 1;\nexport function second",
    )
    assert select(tmp_path, base, coverage_for(tmp_path, base)) is None


def test_an_insertion_before_a_function_is_not_inside_it(
    tmp_path: Path, base: str
) -> None:
    edit(tmp_path, "export function first", "first();\nexport function first")
    assert select(tmp_path, base, coverage_for(tmp_path, base)) is None


def test_unchanged_shipped_code_keeps_the_import_chain(
    tmp_path: Path, base: str
) -> None:
    (tmp_path / "Sugar/frontend/comfyui/feature.ts").write_text("y", encoding="utf-8")
    assert select(tmp_path, base, coverage_for(tmp_path, base)) is None


def test_stale_or_partial_coverage_keeps_the_import_chain(
    tmp_path: Path, base: str
) -> None:
    edit(tmp_path, "    return 2;\n", "    return 3;\n")
    coverage = coverage_for(tmp_path, base)
    assert select(tmp_path, base, coverage, (HOST, OTHER)) is None
    stale = coverage["modules"][MODULE].copy()
    stale["blob"] = "0" * 40
    assert select(tmp_path, base, {**coverage, "modules": {MODULE: stale}}) is None
    unmeasured = covering_contracts(
        coverage,
        MODULE,
        ChangedCode(base, None, tmp_path),
        (HOST,),
        {"second", "new"},
    )
    assert unmeasured is None


def test_bundled_modules_are_never_narrowed(tmp_path: Path) -> None:
    base = repository_with(
        tmp_path,
        {
            ASSET: BASE,
            "Sugar/web/comfyui/inlined.js": "export const x = 1;\n",
            "Sugar/web/comfyui/bundle.js": "// frontend/comfyui/inlined.ts\nconst x = 1;\n",
        },
    )
    assert set(shipped_modules(base, tmp_path)) == {MODULE}


def test_recording_merges_hosts_on_the_same_blob_and_restarts_on_a_new_one() -> None:
    first = record_coverage(
        EMPTY, HOST, {"a", "b"}, {MODULE: {"1-9": {"a"}}}, {MODULE: "blob1"}
    )
    both = record_coverage(
        first, OTHER, {"a", "b"}, {MODULE: {"1-9": {"b"}}}, {MODULE: "blob1"}
    )
    entry = both["modules"][MODULE]
    assert entry["hosts"] == [HOST, OTHER]
    assert both["sets"][entry["functions"]["1-9"]] == "3"
    moved = record_coverage(
        both, OTHER, {"a", "b"}, {MODULE: {"2-8": {"b"}}}, {MODULE: "blob2"}
    )
    assert moved["modules"][MODULE]["hosts"] == [OTHER]
    assert set(moved["modules"][MODULE]["functions"]) == {"2-8"}


def test_scenarios_without_the_page_still_measure_their_contract() -> None:
    contracts: list[LiveContract] = [
        {
            "id": key,
            "test": title,
            "owners": [],
            "assumption": "",
            "repair": "",
            "evidence": {"kind": "assertion"},
        }
        for key, title in (("server", "server route"), ("ui", "opens the panel"))
    ]
    measured, ran = measured_functions(
        [
            {"scenario": "server route answers", "runtime": "python", "observed": {}},
            {
                "scenario": "opens the panel twice",
                "runtime": "javascript-paths",
                "observed": {MODULE: {"1-9": []}},
            },
        ],
        contracts,
    )
    assert measured == {"server", "ui"}
    assert ran == {MODULE: {"1-9": {"ui"}}}


def test_firefox_keeps_the_import_chain_where_chromium_narrows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = "Sugar/frontend/comfyui/ui/core/ComfyTooltipParts.ts"
    wide = assess((path,))
    narrow = set(wide.contracts[:1])
    monkeypatch.setattr(
        impact_module,
        "covering_contracts",
        lambda *_: (narrow, "1 edited browser function"),
    )
    narrowed = assess((path,), code=ChangedCode("HEAD", None, Path(".")))
    firefox_only = set(narrowed.chromium_skips)
    # Chromium runs the narrowed contracts and those the module's historical fixtures name.
    in_chromium = set(narrowed.contracts) - firefox_only
    assert narrow <= in_chromium < set(wide.contracts)
    assert firefox_only and firefox_only.isdisjoint(in_chromium)
    assert set(narrowed.contracts) <= set(wide.contracts)
    record: dict[str, object] = {
        "host_proof": "required",
        "browsers": ["chromium", "firefox"],
        "selected_contracts": {c: c for c in narrowed.contracts},
        "hosts": {},
        "chromium_skips": list(narrowed.chromium_skips),
    }
    chromium = contracts_for_host(record, HOST, False)
    firefox = contracts_for_host(record, HOST, True)
    assert chromium is not None and set(chromium) == in_chromium
    assert firefox is not None and set(firefox) == set(narrowed.contracts)
