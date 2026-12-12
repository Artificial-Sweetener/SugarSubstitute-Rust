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
#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
"""Address compiled Cube nodes by their longest registered instance prefix."""

from __future__ import annotations

from collections.abc import Iterable


def execution_node_id(instance_id: str, symbol: str | int) -> str:
    """Append one local node to the enclosing execution path."""

    return f"{instance_id}:{symbol}"


def descendant_path(path: str, parent: str) -> str:
    """Return the path below an exact ancestor or empty text for unrelated nodes."""

    prefix = f"{parent}:"
    return path[len(prefix) :] if path.startswith(prefix) else ""


class ExecutionInstances:
    """Match qualified ids even when one instance name contains another."""

    def __init__(self, instances: Iterable[str]) -> None:
        """Prefer the longest complete instance before considering a child symbol."""

        self._instances = sorted(set(instances), key=len, reverse=True)

    def locate(self, path: str) -> tuple[str, str] | None:
        """Identify the outer Cube member of a flattened node."""

        for instance in self._instances:
            suffix = descendant_path(path, instance)
            if suffix:
                return instance, suffix.partition(":")[0]
        return None
