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
"""Read reviewed registers as the merge base recorded them.

The staged gate runs in an exported copy of the index with no Git metadata, so the
repository is named by `SUGARCUBES_REPOSITORY` when it is not the scanned tree itself.
`SUGARCUBES_HOST_ACCESS_BASE` names the base commit; otherwise it is the merge base of `HEAD`
with `origin/main`, which is the commit the change will be reviewed against.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

REPOSITORY_VARIABLE = "SUGARCUBES_REPOSITORY"
BASE_VARIABLE = "SUGARCUBES_HOST_ACCESS_BASE"


@dataclass(frozen=True, slots=True)
class ReviewBase:
    """The commit a change is compared with, and where the component sits in that repository."""

    repository: Path
    commit: str
    prefix: str

    def read(self, relative: str) -> str | None:
        """Return a component file at the base commit, or None when the base did not have it."""
        result = subprocess.run(
            [
                "git",
                "-C",
                str(self.repository),
                "show",
                f"{self.commit}:{self.prefix}{relative}",
            ],
            capture_output=True,
            encoding="utf-8",
            check=False,
        )
        return result.stdout if result.returncode == 0 else None


def _git(repository: Path, *arguments: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repository), *arguments],
        capture_output=True,
        encoding="utf-8",
        check=True,
    ).stdout.strip()


def review_base(root: Path) -> ReviewBase:
    """Resolve the base commit, failing with what to set when the clone cannot name one."""
    repository = Path(os.environ.get(REPOSITORY_VARIABLE) or root)
    try:
        commit = os.environ.get(BASE_VARIABLE) or _git(
            repository, "merge-base", "HEAD", "origin/main"
        )
        commit = _git(repository, "rev-parse", "--verify", f"{commit}^{{commit}}")
        prefix = _git(repository, "rev-parse", "--show-prefix")
    except (OSError, subprocess.CalledProcessError) as error:
        raise ValueError(
            f"Host-access review needs the base commit. Fetch origin/main or set {BASE_VARIABLE}."
        ) from error
    return ReviewBase(repository, commit, prefix)
