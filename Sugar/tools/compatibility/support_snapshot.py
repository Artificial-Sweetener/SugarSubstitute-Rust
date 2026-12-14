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
"""Write reviewed compatibility snapshots with the exact bytes Git stores for them."""

from __future__ import annotations

import json
from pathlib import Path


def write_snapshot(
    path: Path, value: object, *, indent: int = 2, sort_keys: bool = False
) -> None:
    """Store a reviewed JSON snapshot with LF line endings on every platform.

    The support snapshots are declared ``eol=lf``. Writing platform newlines leaves
    CRLF bytes in a Windows worktree that Git reports as clean, so a byte-level census
    of the checkout would see a change that no commit contains.
    """
    path.write_text(
        json.dumps(value, indent=indent, sort_keys=sort_keys) + "\n",
        encoding="utf-8",
        newline="\n",
    )
