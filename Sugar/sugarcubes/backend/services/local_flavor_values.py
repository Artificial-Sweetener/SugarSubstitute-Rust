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
"""Normalize local flavor values and refuse names that collide with existing flavors."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

from ...cube_model import (
    normalize_flavor_id,
)
from ..responses import BackendError

_WHITESPACE_RE = re.compile(r"\s+")


def utc_now() -> str:
    """Return the current UTC timestamp for persisted state."""

    return datetime.now(tz=timezone.utc).isoformat(timespec="seconds")


def json_clone(value: Any) -> Any:
    """Return a JSON-compatible deep copy or raise a backend error."""

    try:
        return json.loads(json.dumps(value))
    except (TypeError, ValueError) as exc:
        raise BackendError(
            "Local flavor payload must be JSON serializable", status=400
        ) from exc


def normalize_id(value: Any) -> str:
    """Normalize a persisted local flavor id."""

    raw_value = str(value or "").strip()
    return normalize_flavor_id(raw_value) if raw_value else ""


def normalize_display_name(value: Any) -> str:
    """Normalize flavor display text for storage and comparisons."""

    if not isinstance(value, str):
        return ""
    return _WHITESPACE_RE.sub(" ", value.strip())


def name_key(value: Any) -> str:
    """Return the collision key for a flavor display name."""

    return normalize_display_name(value).casefold()


def build_flavor_keys(flavors: Sequence[Mapping[str, Any]]) -> dict[str, set[str]]:
    """Build normalized authored/local flavor collision keys."""

    ids: set[str] = set()
    names: set[str] = set()
    for flavor in flavors:
        flavor_id = (
            normalize_id(flavor.get("id")) if isinstance(flavor, Mapping) else ""
        )
        if flavor_id:
            ids.add(flavor_id)
        name = name_key(flavor.get("name")) if isinstance(flavor, Mapping) else ""
        if name:
            names.add(name)
    return {"ids": ids, "names": names}


def raise_if_authored_collision(
    *,
    flavor_id: str,
    flavor_name: str,
    authored_keys: Mapping[str, set[str]],
) -> None:
    """Reject a local flavor that conflicts with authored flavor keys."""

    if flavor_id and flavor_id in authored_keys["ids"]:
        raise BackendError(
            "Local flavor id collides with an authored flavor",
            status=409,
            details={"flavor_id": flavor_id},
        )
    name = name_key(flavor_name)
    if name and name in authored_keys["names"]:
        raise BackendError(
            "Local flavor name collides with an authored flavor",
            status=409,
            details={"flavor_name": flavor_name},
        )


def raise_if_local_name_collision(
    *,
    resolved_id: str,
    flavor_name: str,
    flavors: Sequence[Mapping[str, Any]],
) -> None:
    """Reject ambiguous local flavor display names."""

    name = name_key(flavor_name)
    for flavor in flavors:
        if normalize_id(flavor.get("id")) == resolved_id:
            continue
        if name_key(flavor.get("name")) == name:
            raise BackendError(
                "Local flavor name already exists for this surface",
                status=409,
                details={"flavor_name": flavor_name},
            )
