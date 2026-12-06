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
"""List the paths a change touches between two revisions for the installed-host selection."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

# SugarSubstitute keeps one living recording under the version it was first made with
# (`RECORDED_VERSION` in its conformance tests) and re-records it whenever the host changes; every
# other host records a new profile per release and keeps the older ones for replay.
LIVING_PROFILES = ("Sugar/integrations/shared/conformance/profiles/substitute/*.json",)


def changed_inputs(
    base: str, candidate: str | None, repository: Path
) -> tuple[str, ...]:
    """List changed paths, keeping recorded release transcripts immutable.

    ``candidate`` None compares the base with the working tree, untracked files included.
    """
    revisions = [base, candidate] if candidate else [base]
    delta = subprocess.check_output(
        ["git", "diff", "--no-renames", "--name-status", "-z", *revisions, "--"],
        cwd=repository,
    )
    fields = iter(delta.decode("utf-8").split("\0")[:-1])
    changes = list(zip(fields, fields, strict=True))
    if candidate is None:
        untracked = subprocess.check_output(
            ["git", "ls-files", "--others", "--exclude-standard", "-z"], cwd=repository
        )
        changes += [("A", p) for p in untracked.decode("utf-8").split("\0")[:-1]]
    paths = []
    for status, path in changes:
        paths.append(path)
        if not Path(path).match(
            "Sugar/integrations/shared/conformance/profiles/*/*.json"
        ) or any(Path(path).match(living) for living in LIVING_PROFILES):
            continue
        if status == "A":
            continue
        if status == "M":
            recordings = [
                json.loads(
                    subprocess.check_output(
                        ["git", "show", f"{revision}:{path}"], cwd=repository
                    )
                    if revision
                    else (repository / path).read_bytes()
                )
                for revision in (base, candidate)
            ]
            if json.dumps(recordings[0], sort_keys=True) == json.dumps(
                recordings[1], sort_keys=True
            ):
                continue
        raise ValueError(
            f"Historical editor release profile changed: {path}. Keep the recorded transcript "
            "and add the new host release alongside it so CI can replay both."
        )
    return tuple(paths)
