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
"""Account for every route the backend serves by what reaches it.

The inventory joins a route to each request the page makes at a fixed method and address.
`route-consumers.toml` classifies every other recorded route:

- `named`: first-party source names the address and sends it through a transport whose method
  the inventory cannot read, or hands it to the browser as a resource address.
- `supplied`: the backend supplies the address in a response and the page validates it before
  loading it.
- `provider`: no source in this repository requests the route; it stays served as part of the
  pack's HTTP surface. The entry names who reviews that and by when.

The review keeps that register equal to the source: a route gains a classification the moment
it loses its last fixed request, loses it when one appears, and a `named` or `supplied` entry
holds only while the file it cites still names the address.
"""

from __future__ import annotations

import re
import tomllib
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

from tools.compatibility.exclusion import Exclusion, read_exclusion
from tools.compatibility.observation import Touch
from tools.compatibility.product_routes import (
    ROUTE_FILE,
    address_matches,
    address_path,
)

CONSUMER_FILE = "route-consumers.toml"
_NAMED = "named"
_SUPPLIED = "supplied"
_PROVIDER = "provider"
_ADDRESS_KINDS = {
    "extension request path",
    "product route reference",
    "extension wire route",
}


@dataclass(frozen=True, slots=True)
class RouteConsumer:
    """How one route without a fixed-address request is reached, and where that is proven."""

    route: str
    consumer: str
    by: tuple[str, ...]
    reason: str
    # A `provider` route is served without a consumer; its entry is reviewed by a date.
    exclusion: Exclusion | None = None


def route_consumers(
    entries: Sequence[Touch], handlers: Iterable[str]
) -> tuple[set[Touch], dict[str, dict[str, list[str]]]]:
    """Join exact client verbs to recorded routes; retain unresolved methods as possible callers."""
    by_path: dict[str, list[str]] = defaultdict(list)
    consumers: dict[str, dict[str, list[str]]] = {}
    for route in handlers:
        template = route.partition(" ")[2]
        by_path[re.sub(r"\{[^}]+\}", "{}", template)].append(route)
        consumers[route] = {"exact": [], "possible": []}
    exact: set[Touch] = set()
    for entry in entries:
        if entry.kind != "extension request path":
            continue
        method, _, address = entry.assumption.partition(" ")
        candidates = by_path.get(address_path(address), [])
        registered_method = method
        if method == "HEAD" and not any(r.startswith("HEAD ") for r in candidates):
            registered_method = "GET"
        matches = [
            route
            for route in candidates
            if method == "*" or route.partition(" ")[0] == registered_method
        ]
        proven = method != "*" and len(matches) == 1
        if proven:
            exact.add(entry)
        for route in matches:
            consumers[route]["exact" if proven else "possible"].append(
                f"{entry.path}:{entry.line}:{entry.column} {entry.assumption}"
            )
    return exact, consumers


def _strings(value: object, field: str, route: str) -> tuple[str, ...]:
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ValueError(f"{CONSUMER_FILE}: `{field}` of {route} must list strings.")
    return tuple(value)


def declared_consumers(text: str) -> list[RouteConsumer]:
    """Read the register, refusing an entry whose shape cannot be reviewed."""
    declared: list[RouteConsumer] = []
    for entry in tomllib.loads(text).get("route", []):
        if not isinstance(entry, dict):
            raise ValueError(f"{CONSUMER_FILE}: every [[route]] must be a table.")
        route, consumer, reason = (
            entry.get(field) for field in ("route", "consumer", "reason")
        )
        if not isinstance(route, str) or not route:
            raise ValueError(f"{CONSUMER_FILE}: every [[route]] names its `route`.")
        if consumer not in {_NAMED, _SUPPLIED, _PROVIDER}:
            raise ValueError(
                f"{CONSUMER_FILE}: `consumer` of {route} must be `{_NAMED}`, "
                f"`{_SUPPLIED}` or `{_PROVIDER}`."
            )
        if not isinstance(reason, str) or not reason.strip():
            raise ValueError(f"{CONSUMER_FILE}: {route} must give its `reason`.")
        review = {"owner", "review_by"} if consumer == _PROVIDER else set()
        unknown = sorted(entry.keys() - {"route", "consumer", "by", "reason"} - review)
        if unknown:
            raise ValueError(
                f"{CONSUMER_FILE}: {route} has unknown fields {', '.join(unknown)}."
            )
        declared.append(
            RouteConsumer(
                route,
                consumer,
                _strings(entry.get("by", []), "by", route),
                reason,
                (
                    read_exclusion(
                        f"{CONSUMER_FILE}: {route}",
                        {"reason": reason, **{key: entry.get(key) for key in review}},
                    )
                    if consumer == _PROVIDER
                    else None
                ),
            )
        )
    return declared


def provider_exclusions(declared: Iterable[RouteConsumer]) -> list[Exclusion]:
    """Return each route served without a consumer, with who reviews that and by when."""
    return [
        consumer.exclusion for consumer in declared if consumer.exclusion is not None
    ]


def _static_segments(route: str) -> list[str]:
    return [
        part
        for part in route.partition(" ")[2].split("/")
        if part and not part.startswith("{")
    ]


def _file_gap(
    root: Path, consumer: RouteConsumer, path: str, entries: Sequence[Touch]
) -> str | None:
    """Say why a cited file does not show the route's address, or None when it does."""
    file = root / path
    if not file.is_file():
        return "which does not exist"
    text = file.read_text(encoding="utf-8")
    missing = [part for part in _static_segments(consumer.route) if part not in text]
    if missing:
        return f"which does not name `{missing[0]}`"
    if consumer.consumer == _SUPPLIED:
        return None
    template = consumer.route.partition(" ")[2]
    named = any(
        entry.path == path
        and entry.kind in _ADDRESS_KINDS
        and address_matches(
            template,
            address_path(entry.assumption.rpartition(" ")[2]),
            prefix=True,
        )
        for entry in entries
    )
    return None if named else "where the inventory reads no address of that route"


def consumer_findings(
    root: Path,
    declared: Sequence[RouteConsumer],
    recorded: Iterable[str],
    entries: Sequence[Touch],
) -> list[str]:
    """Hold the register to the record, to the fixed requests in source and to the files it cites."""
    _, clients = route_consumers(entries, recorded)
    counts = Counter(consumer.route for consumer in declared)
    findings = [
        f"{CONSUMER_FILE} classifies {route} {count} times."
        for route, count in counts.items()
        if count > 1
    ]
    findings.extend(
        f"{route} has no first-party request at a fixed method and address and no entry in "
        f"{CONSUMER_FILE}; classify what reaches it there."
        for route, sites in sorted(clients.items())
        if not sites["exact"] and route not in counts
    )
    for consumer in declared:
        route = consumer.route
        if route not in clients:
            findings.append(
                f"{CONSUMER_FILE} classifies {route}, which {ROUTE_FILE} does not record."
            )
            continue
        if clients[route]["exact"]:
            site = clients[route]["exact"][0].partition(" ")[0]
            findings.append(
                f"{CONSUMER_FILE} classifies {route}, which {site} requests directly; "
                "delete the entry."
            )
            continue
        if consumer.consumer == _PROVIDER:
            if consumer.by:
                findings.append(
                    f"{CONSUMER_FILE}: {route} is a `{_PROVIDER}` route and cites source; "
                    f"classify it `{_NAMED}` or `{_SUPPLIED}`, or drop `by`."
                )
            continue
        if not consumer.by:
            findings.append(
                f"{CONSUMER_FILE}: {route} is `{consumer.consumer}` and must cite the "
                "source that names it in `by`."
            )
        for path in consumer.by:
            gap = _file_gap(root, consumer, path, entries)
            if gap is not None:
                findings.append(f"{CONSUMER_FILE}: {route} cites {path}, {gap}.")
    return findings
