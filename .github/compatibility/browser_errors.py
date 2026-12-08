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
"""Attribute measured browser errors to installed SugarCubes assets and user scenarios."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlsplit
from zipfile import ZipFile, BadZipFile


@dataclass(frozen=True, order=True)
class BrowserError:
    kind: str
    message: str
    location: str
    stack_location: str

    def authored_source(self, root: Path) -> str:
        """Only name an authored counterpart when it exists in this checkout."""
        path = self.location.split(":", 1)[0]
        if path.startswith("Sugar/web/") and path.endswith(".js"):
            source = "Sugar/frontend/" + path[len("Sugar/web/") : -3] + ".ts"
            if (root / source).is_file():
                return source
        return ""


def asset(url: str) -> str:
    """Project an installed pack URL to its repository path."""
    path = urlsplit(url).path
    prefix = "/extensions/SugarCubes/"
    if path.startswith(prefix):
        relative = path[len(prefix) :]
        if (
            relative
            and not any(part in {".", "..", ""} for part in relative.split("/"))
            and "\\" not in relative
        ):
            return "Sugar/web/" + PurePosixPath(relative).as_posix()
    return ""


def observed_errors(events: object) -> tuple[BrowserError, ...]:
    """Keep errors with an actual pack location, or an explicit SugarCubes failure message."""
    if not isinstance(events, list):
        raise ValueError("Invalid browser-errors evidence")
    found = set()
    for event in events:
        if not isinstance(event, dict) or not isinstance(event.get("message"), str):
            raise ValueError("Malformed browser error observation")
        if any(
            event.get(field) is not None and not isinstance(event[field], str)
            for field in ("url", "stack")
        ):
            raise ValueError("Malformed browser error location")
        kind = event.get("kind")
        if kind not in ("console", "exception", "resource"):
            raise ValueError("Unknown browser error kind")
        message = event["message"]
        location = asset(event.get("url") or "")
        if (
            location
            and isinstance(event.get("lineNumber"), int)
            and event["lineNumber"] >= 0
        ):
            location += f":{event['lineNumber'] + 1}"
        stack_location = ""
        match = re.search(
            r"(https?://[^\s()]+?/extensions/SugarCubes/[^\s()]+?):(\d+):\d+",
            event.get("stack") or "",
        )
        if match and (stack_location := asset(match[1])):
            stack_location += ":" + match[2]
        if not location:
            location = stack_location
        if not (location or message.startswith("SugarCubes failed ")):
            continue
        # The Cube mount logger sends the stable reason first, followed by a browser-specific object preview.
        if message.startswith("SugarCubes failed to mount a Cube node surface:"):
            message = re.split(
                r" \{nodeId:| JSHandle@object(?:$|\s)", message, maxsplit=1
            )[0]
        message = re.sub(r"(https?://(?:127\.0\.0\.1|localhost)):\d+", r"\1", message)
        found.add(
            BrowserError(
                kind,
                message.strip(),
                location,
                stack_location if stack_location != location else "",
            )
        )
    return tuple(sorted(found))


EXPECTED_BROWSER_ERROR = "expected-browser-error"


def declared_errors(*annotation_lists: object) -> tuple[str, ...]:
    """Read the message fragments a scenario declared as failures it provokes on purpose."""
    return tuple(
        sorted(
            {
                annotation["description"]
                for annotations in annotation_lists
                if isinstance(annotations, list)
                for annotation in annotations
                if isinstance(annotation, dict)
                and annotation.get("type") == EXPECTED_BROWSER_ERROR
                and isinstance(annotation.get("description"), str)
                and annotation["description"]
            }
        )
    )


def undeclared(
    errors: tuple[BrowserError, ...], declared: tuple[str, ...]
) -> tuple[BrowserError, ...]:
    """Drop the failures the scenario provokes on purpose, as its own browser error gate does.

    Whether a provoked failure lands on a pack asset depends on timing, so comparing it with the
    control would report the scenario's own doing as a host change.
    """
    return tuple(
        error
        for error in errors
        if not any(fragment in error.message for fragment in declared)
    )


def legacy_console_errors(trace: Path) -> tuple[BrowserError, ...]:
    """Recover positively identified console errors from older failed-check recordings."""
    events: list[dict[str, Any]] = []
    try:
        with ZipFile(trace) as archive:
            for member in archive.namelist():
                if not member.endswith(".trace"):
                    continue
                with archive.open(member) as stream:
                    for line in stream:
                        if b'"console"' not in line or b"SugarCubes" not in line:
                            continue
                        row = json.loads(line)
                        if (
                            row.get("type") == "console"
                            and row.get("messageType") == "error"
                        ):
                            events.append(
                                {
                                    "kind": "console",
                                    "message": row["text"],
                                    **row.get("location", {}),
                                }
                            )
    except (BadZipFile, OSError, KeyError, ValueError):
        return ()
    return observed_errors(events)
