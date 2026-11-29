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
"""Connect changed native object members to the SugarCubes expressions that consume them."""

from __future__ import annotations

import json
import re
from pathlib import Path


def change_sites(
    owner: str,
    member: str,
    inventory: dict[str, list[str]],
    sites: dict[tuple[str, str], list[int]],
) -> list[dict[str, object]]:
    """Resolve both typed and receiver-qualified expressions without matching unrelated widget fields."""
    aliases = {
        "app": {"app", "appref", "apprecord", "comfyapp", "comfyapplication"},
        "graph": {"graph", "comfygraph"},
        "canvas": {"canvas", "graphcanvas", "comfycanvas"},
        "node": {"node", "nodeData", "comfynode"},
        "link": {"link", "comfylink"},
        "widget": {"widget", "comfywidget"},
        "output": {"output", "comfyoutput"},
        "litegraph": {"litegraph", "litegraphhost"},
        "workflow": {"workflow", "workflowstore"},
        "folder_paths": {"folder_paths", "FolderPaths", "StartupFolderRegistry"},
        "execution": {"execution", "_execution", "ComfyExecutionModuleLike"},
        "server": {"server", "prompt_server", "_prompt_server", "PromptServerLike"},
        "queue": {"prompt_queue", "PromptQueueLike"},
        "replacements": {"node_replace_manager", "NodeReplacementManagerLike"},
    }.get(owner, {owner})
    receivers = "|".join(re.escape(value) for value in sorted(aliases))
    pattern = re.compile(
        rf"(?<![\w$])(?:{receivers})\??\.{re.escape(member)}(?![\w$])", re.IGNORECASE
    )
    classified = {
        "server": ("host server resource",),
        "userFiles": ("host user file operation",),
        "ui": ("host UI registry",),
        "app": ("host extension registry",),
        "extensionmanager": ("host workflow registry",),
        "workflow": ("host selected workflow",),
        "settings": ("host settings operation",),
        "widget": (
            "host widget identity",
            "host widget flag",
            "host previous widget value",
        ),
        "node": (
            "host node identity",
            "host node class",
            "host node position",
            "host node size",
            "host node attachment",
            "host node widget list",
            "host widget change hook",
        ),
        "link": ("host link endpoint",),
        "canvas": ("host editor canvas",),
        "graph": ("host graph hook",),
    }
    exact = {f"{kind} {member}" for kind in classified.get(owner, ())}
    if owner == "folder_paths":
        exact.add(f"host model-root registry {member}")
        exact.update(
            (
                f"host directory getter {member}",
                f"host import target folder_paths.{member}",
            )
        )
    if owner == "server":
        exact.add(f"host server binding {member}")
    consumers = []
    for path, entries in inventory.items():
        for entry in entries:
            if entry in exact or (
                entry.startswith(
                    (
                        "host member ",
                        "typed host member ",
                        "host adapter member ",
                        "host protocol ",
                    )
                )
                and pattern.search(entry)
            ):
                consumers.append(
                    {
                        "source": path,
                        "lines": sites.get((path, entry), []),
                        "expression": entry,
                    }
                )
    return consumers


def changed_members(
    before: Path,
    after: Path,
    inventory: dict[str, list[str]],
    sites: dict[tuple[str, str], list[int]],
    *,
    backend: bool = False,
) -> list[dict[str, object]]:
    """Compare captured native object shapes and keep additions as well as removals."""

    def read_shape(path: Path) -> dict[str, dict[str, str | None]]:
        value = json.loads(path.read_text(encoding="utf-8"))
        shape = value.get("members") if backend and isinstance(value, dict) else value
        if not isinstance(shape, dict):
            raise ValueError(f"Malformed native member snapshot in {path.name}")
        result: dict[str, dict[str, str | None]] = {}
        for owner, fields in shape.items():
            if isinstance(fields, dict) and all(
                isinstance(kind, str) for kind in fields.values()
            ):
                result[owner] = fields
            elif isinstance(fields, list) and all(
                isinstance(key, str) for key in fields
            ):
                result[owner] = dict.fromkeys(fields)
            else:
                raise ValueError(f"Malformed native member snapshot in {path.name}")
        return result

    control, candidate = (read_shape(path) for path in (before, after))
    changes = []
    for owner in sorted(control.keys() | candidate.keys()):
        previous, current = control.get(owner, {}), candidate.get(owner, {})
        for member in sorted(previous.keys() | current.keys()):
            before_kind, after_kind = previous.get(member), current.get(member)
            if (
                member in previous
                and member in current
                and (
                    before_kind is None
                    or after_kind is None
                    or before_kind == after_kind
                )
            ):
                continue
            change = {
                "member": f"{owner}.{member}",
                "control": member in previous,
                "candidate": member in current,
                "consumers": change_sites(owner, member, inventory, sites),
            }
            if before_kind is not None:
                change["controlKind"] = before_kind
            if after_kind is not None:
                change["candidateKind"] = after_kind
            changes.append(change)
    return changes
