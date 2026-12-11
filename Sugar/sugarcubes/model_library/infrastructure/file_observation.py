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
"""Compare approved model file observations across the watcher and background readers."""

from os import stat_result

from ..domain.models import ModelEvidence


def physical_file_key(stat: stat_result) -> str:
    """Distinguish files replaced with identical size and modification time."""
    return f"{stat.st_dev}:{stat.st_ino}" if stat.st_ino else ""


def matches_file_observation(evidence: ModelEvidence, stat: stat_result) -> bool:
    """Accept older unkeyed evidence and require exact physical identity when known."""
    return (
        stat.st_size == evidence.size_bytes
        and stat.st_mtime_ns == evidence.modified_ns
        and (not evidence.file_key or physical_file_key(stat) == evidence.file_key)
    )
