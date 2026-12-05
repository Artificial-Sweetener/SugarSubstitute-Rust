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
"""Record which host form every SugarCubes module resolved to on one installed host.

An adapter detects the form the running host offers and takes that form's code path. Two hosts
running the same SugarCubes build therefore resolved a module to the same form exactly when the
complete suite took the same path through it on both: the same browser functions ran, the same
blocks inside them were skipped, and the same Python lines ran. Each module's form is recorded as
a digest of that path, beside the source digest of the module it was measured on.
"""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from pathlib import Path
from typing import TypedDict

FORMS_NAME = "host-forms.json"
DIGESTS_NAME = "source-digests.json"
SCOPE = (
    Path(__file__).resolve().parents[2]
    / "tests/comfy_contract/support/source-scope.json"
)


def source_digests(pack: Path) -> dict[str, str]:
    """Digest every reviewed runtime source of the pack as it is now."""
    scope: list[str] = json.loads(SCOPE.read_bytes())
    return {
        path: hashlib.sha256((pack / path).read_bytes()).hexdigest()
        for path in scope
        if (pack / path).is_file()
    }


def write_source_digests(output: Path, pack: Path) -> None:
    """Keep the sources a run measures, so its forms are only reused for the same code."""
    (output / DIGESTS_NAME).write_text(
        json.dumps(source_digests(pack), indent=2) + "\n", encoding="utf-8"
    )


class HostForms(TypedDict):
    """The path digest of every module a complete host run reached, and the run it came from."""

    scenarios: int
    modules: dict[str, str]


def module_forms(samples: list[dict[str, object]]) -> dict[str, str]:
    """Digest each module's path across every scenario of one run.

    A browser function counts as run when any scenario ran it, and a block inside it as skipped
    only when every scenario that ran the function skipped it. Python lines count as run when any
    scenario ran them.
    """
    skipped: dict[str, dict[str, set[str]]] = defaultdict(dict)
    lines: dict[str, set[int]] = defaultdict(set)
    for sample in samples:
        observed = sample["observed"]
        if not isinstance(observed, dict):
            raise ValueError(f"Malformed coverage sample for {sample.get('scenario')}")
        if sample["runtime"] == "javascript-paths":
            for module, functions in observed.items():
                for key, blocks in functions.items():
                    seen = skipped[module].get(key)
                    skipped[module][key] = (
                        set(blocks) if seen is None else seen & set(blocks)
                    )
        elif sample["runtime"] == "python":
            for module, numbers in observed.items():
                lines[module].update(numbers)
    paths: dict[str, object] = {
        module: {key: sorted(blocks) for key, blocks in sorted(functions.items())}
        for module, functions in skipped.items()
    }
    paths.update({module: sorted(numbers) for module, numbers in lines.items()})
    return {
        module: hashlib.sha256(
            json.dumps(path, sort_keys=True).encode("utf-8")
        ).hexdigest()
        for module, path in sorted(paths.items())
    }


def record_host_forms(output: Path) -> HostForms:
    """Write the module forms of a run beside its other evidence."""
    samples = [
        json.loads(file.read_text(encoding="utf-8"))
        for file in sorted((output / "source-coverage").glob("*.json"))
    ]
    forms: HostForms = {
        "scenarios": len(
            {s["scenario"] for s in samples if s["runtime"] == "javascript-paths"}
        ),
        "modules": module_forms(samples),
    }
    (output / FORMS_NAME).write_text(
        json.dumps(forms, indent=2) + "\n", encoding="utf-8"
    )
    return forms
