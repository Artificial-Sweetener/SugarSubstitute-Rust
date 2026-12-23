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
"""Probe the installed HTTP router and server with SugarCubes' actual registrations without invoking handlers."""

from __future__ import annotations

import inspect
import json
import re
from collections.abc import Awaitable, Callable, Iterator
from pathlib import Path
from typing import Any

from aiohttp import web
from yarl import URL

DISPATCH_HEADER = "X-Sugar-Test-Dispatch"
DISPATCHED_HEADER = "X-Sugar-Test-Dispatched"

# Each restriction belongs to the matching route and its descendants.
_PARAMETER_CASES = {
    "/sugarcubes/v1/models/discovery/{plan_id}": (
        "plan_id",
        ("0123456789abcdef" * 2,),
        ("a" * 31, "a" * 33, "A" * 32),
    ),
    "/sugarcubes/v1/models/discovery/{plan_id}/preview/{index}/{provider_id}": (
        "index",
        ("0", "999"),
        ("1000", "x"),
    ),
    "/sugarcubes/v1/models/{model_id}/versions/{version_id}/preview": (
        "version_id",
        ("1", "9999999999999999"),
        ("0", "01", "10000000000000000"),
    ),
    "/sugarcubes/v1/models/{model_id}/updates/{decision}": (
        "decision",
        ("dismiss", "disable"),
        ("dismissed", "check"),
    ),
}


def parameter_cases(template: str) -> Iterator[tuple[dict[str, str], bool]]:
    """Give every argument its own value so a renamed or swapped capture is observable."""
    fields = {key: f"sample {key}" for key in re.findall(r"\{(\w+)\}", template)}
    constraints = [
        rule
        for route, rule in _PARAMETER_CASES.items()
        if template == route or template.startswith(route + "/")
    ]
    for field, accepted, _ in constraints:
        fields[field] = accepted[0]
    yield fields, True
    for field, accepted, rejected in constraints:
        for value in accepted[1:]:
            yield {**fields, field: value}, True
        for value in rejected:
            yield {**fields, field: value}, False


def handler_location(handler: Callable[..., Any]) -> str:
    """Identify the resolved callable across installations and retain its repair location."""
    target = inspect.unwrap(handler)
    code = getattr(target, "__code__", None)
    if not code:
        return f"{type(target).__module__}.{type(target).__qualname__}"
    file = Path(code.co_filename)
    pack = Path(__file__).resolve().parent.parent / "SugarCubes"
    source = (
        file.relative_to(pack).as_posix() if file.is_relative_to(pack) else file.name
    )
    return f"{source}:{code.co_firstlineno} ({target.__qualname__})"


def _pack_routes(declarations: web.RouteTableDef) -> Iterator[tuple[str, web.RouteDef]]:
    """Name each SugarCubes declaration by its method and canonical template."""
    for route in declarations:
        if not isinstance(route, web.RouteDef) or not (
            route.path == "/sugarcubes" or route.path.startswith("/sugarcubes/")
        ):
            continue
        template = (
            web.DynamicResource(route.path).canonical
            if "{" in route.path
            else route.path
        )
        yield f"{route.method} {template}", route


def sample_parameters(declarations: web.RouteTableDef) -> dict[str, dict[str, str]]:
    """Give each declared route one accepted value for every parameter it captures."""
    return {
        name: next(parameter_cases(name.partition(" ")[2]))[0]
        for name, _ in _pack_routes(declarations)
    }


@web.middleware
async def report_dispatch(
    request: web.Request,
    handler: Callable[[web.Request], Awaitable[web.StreamResponse]],
) -> web.StreamResponse:
    """Answer a marked request with the route the server dispatched it to, before its handler runs.

    The request has crossed the listening server, its router and every outer middleware, so the
    answer is what a client's request reaches. It travels in a header because a HEAD response
    carries no body.
    """
    if DISPATCH_HEADER not in request.headers:
        return await handler(request)
    match = request.match_info
    resource = match.route.resource
    report = {
        "handler": handler_location(match.handler),
        "resource": resource.canonical if resource else None,
        "parameters": dict(match),
    }
    # A request no route takes keeps the status the router gives it.
    status = getattr(match.route, "status", 200)
    return web.Response(status=status, headers={DISPATCHED_HEADER: json.dumps(report)})


async def observe_route_resolution(
    request: web.Request, declarations: web.RouteTableDef
) -> web.Response:
    """Compare public path resolution to the registered callable and captured parameters."""
    registered: dict[str, str] = {}
    differences: dict[str, object] = {}
    examined = 0
    for name, route in _pack_routes(declarations):
        template = name.partition(" ")[2]
        registered[name] = handler_location(route.handler)
        for parameters, accepted in parameter_cases(template):
            path = template.format_map(parameters)
            methods = [route.method]
            # Every historical GET handler also serves HEAD at both public prefixes.
            # Derive the probe from that behavior even if the new host disables automatic HEAD.
            if route.method == "GET":
                methods.append("HEAD")
            for method in methods:
                for prefix in ("", "/api"):
                    url = URL.build(path=prefix + path)
                    resolved = await request.app.router.resolve(
                        request.clone(method=method, rel_url=url)
                    )
                    examined += 1
                    matched = resolved.handler is route.handler
                    if matched != accepted or (
                        matched and dict(resolved) != parameters
                    ):
                        differences[f"{name} | {method} {url}"] = {
                            "shouldReachRegistration": accepted,
                            "reachedRegistration": matched,
                            "expectedParameters": parameters if accepted else None,
                            "observedParameters": dict(resolved),
                            "registeredHandler": registered[name],
                            "resolvedHandler": handler_location(resolved.handler),
                        }
    return web.json_response(
        {"registrations": registered, "examined": examined, "differences": differences}
    )
