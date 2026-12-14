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
"""Prove the pack's own routes are held to their record in source, both ways, with their callers.

A route added, renamed or given another method fails before any host runs, even when the number
of routes is unchanged; every product address the source names must be one the backend registers.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from tools.compatibility.inventory import ROOT
from tools.compatibility.observation import Touch
from tools.compatibility.product_routes import (
    RouteRegistration,
    route_findings,
    scan_registrations,
)

BACKEND = """\
from server import required_route_decorators

_BASE = "/sugarcubes/v1/items"


def register(server, handlers):
    routes = required_route_decorators(server)
    routes.get("/sugarcubes/status")(handlers.status)
    routes.delete("/sugarcubes")(handlers.delete)
    session = _BASE + "/{item_id:[a-f0-9]{32}}"
    routes.get(session + "/preview")(handlers.preview)
    required_route_decorators(server).post("/sugarcubes/projects/folder")(handlers.folder)


def computed(server, name):
    server.routes.post("/sugarcubes/" + name)(None)
"""


def scanned(tmp_path: Path) -> tuple[list[RouteRegistration], list[str]]:
    package = tmp_path / "sugarcubes"
    package.mkdir()
    (package / "routes.py").write_text(BACKEND, encoding="utf-8")
    return scan_registrations(tmp_path)


def test_every_registration_form_is_read_and_a_computed_path_is_named(
    tmp_path: Path,
) -> None:
    registrations, problems = scanned(tmp_path)
    assert [registration.route for registration in registrations] == [
        "GET /sugarcubes/status",
        "DELETE /sugarcubes",
        "GET /sugarcubes/v1/items/{item_id}/preview",
        "POST /sugarcubes/projects/folder",
    ]
    assert problems == [
        "sugarcubes/routes.py:16 registers a POST route whose path is not built from "
        "literals; name it with string constants."
    ]


RECORDED = {
    "GET /sugarcubes/status",
    "DELETE /sugarcubes",
    "GET /sugarcubes/v1/items/{item_id}/preview",
    "POST /sugarcubes/projects/folder",
}


def request(path: str, line: int, assumption: str, kind: str) -> Touch:
    return Touch(path, line, kind, assumption)


def test_a_recorded_registration_set_and_its_callers_pass(tmp_path: Path) -> None:
    registrations, _ = scanned(tmp_path)
    callers = [
        request("a.ts", 1, "GET /sugarcubes/status", "extension request path"),
        request("a.ts", 2, "HEAD /sugarcubes/status", "extension request path"),
        request("a.ts", 3, "DELETE /sugarcubes?cube_id=x", "extension request path"),
        request(
            "b.ts", 1, "/sugarcubes/v1/items/{}/preview", "product route reference"
        ),
        request("b.ts", 2, "/sugarcubes/v1/items/", "product route reference"),
        request("c.rs", 1, "/sugarcubes/status", "extension wire route"),
    ]
    assert route_findings(registrations, RECORDED, callers) == []


def test_an_unrecorded_root_method_and_a_method_change_fail_at_the_same_count(
    tmp_path: Path,
) -> None:
    registrations, _ = scanned(tmp_path)
    without_root = RECORDED - {"DELETE /sugarcubes"} | {"DELETE /sugarcubes/status"}
    findings = route_findings(registrations, without_root, [])
    assert findings == [
        "sugarcubes/routes.py:9 registers DELETE /sugarcubes, which "
        "registered-route-handlers.json does not record; review it there with its handler.",
        "registered-route-handlers.json records DELETE /sugarcubes/status, which the "
        "backend does not register.",
    ]


def test_a_second_registration_and_callers_of_unregistered_routes_fail(
    tmp_path: Path,
) -> None:
    registrations, _ = scanned(tmp_path)
    twice = [*registrations, RouteRegistration("GET /sugarcubes/status", "x.py", 1)]
    findings = route_findings(
        twice,
        RECORDED,
        [
            request("a.ts", 4, "POST /sugarcubes/status", "extension request path"),
            request("b.ts", 3, "/sugarcubes/assets/icon", "product route reference"),
            request("c.rs", 2, "/sugarcubes/repos", "extension wire route"),
        ],
    )
    assert findings == [
        "GET /sugarcubes/status is registered 2 times.",
        "a.ts:4 requests POST /sugarcubes/status, which the backend does not register.",
        "b.ts:3 names /sugarcubes/assets/icon, which the backend does not register.",
        "c.rs:2 names /sugarcubes/repos, which the backend does not register.",
    ]


def test_the_collector_reports_a_resource_address_once_beside_its_request(
    tmp_path: Path,
) -> None:
    source = """\
declare const api: { fetchApi(route: string, init?: object): Promise<unknown> };
declare const cubeId: string;
export const icon = `/sugarcubes/assets/icon?cube_id=${encodeURIComponent(cubeId)}`;
export const load = () => api.fetchApi('/sugarcubes/status');
export const other = '/sugarcubesque';
"""
    (tmp_path / "tsconfig.json").write_text('{"files":[]}', encoding="utf-8")
    (tmp_path / "fixture.ts").write_text(source, encoding="utf-8")
    rows = json.loads(
        subprocess.check_output(
            [
                "node",
                str(ROOT / "node_modules/tsx/dist/cli.mjs"),
                str(ROOT / "scripts/compatibility/frontend-inventory.ts"),
            ],
            cwd=tmp_path,
            input='["fixture.ts"]',
            text=True,
        )
    )
    routes = sorted(
        (row["line"], row["kind"], row["assumption"])
        for row in rows
        if row["kind"] in {"product route reference", "extension request path"}
    )
    assert routes == [
        (3, "product route reference", "/sugarcubes/assets/icon"),
        (4, "extension request path", "GET /sugarcubes/status"),
    ]
