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
"""Prove the incident path for deliberate frontend and backend regressions."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from report import checks, summarize
from qualification import Qualification
from host_state import first_measurement_change
from issue_alert import notification_findings

ROOT = Path(__file__).resolve().parents[2]


def inject_fault(frontend: Path, fault: str) -> tuple[str, str, tuple[str, ...]]:
    """Apply one upstream-only change and name the live behavior and evidence it must produce."""
    if fault == "loaded-node-hook":
        dispatch = "invokeExtensions(`loadedGraphNode`,"
        matches = []
        for asset in (frontend / "assets").glob("*.js"):
            source = asset.read_text(encoding="utf-8")
            if dispatch in source:
                matches.append((asset, source))
        if len(matches) != 1 or matches[0][1].count(dispatch) != 1:
            raise ValueError(
                "Expected one loadedGraphNode dispatch in the control frontend"
            )
        asset, source = matches[0]
        asset.write_text(
            source.replace(dispatch, "invokeExtensions(`retiredLoadedNode`,"),
            encoding="utf-8",
        )
        return (
            "deliberate-missing-loaded-node-hook",
            "reloading a workflow retires pending input notifications",
            ("editsBeforeReactivation", "loadedGraphNode", "ComfyInputBindings.ts"),
        )
    if fault == "workflow-extra":
        # The pinned LGraph serializer copies extra before adding the native viewport.
        copy_extra = re.compile(
            r"(?P<bag>[\w$]+)=\{\.\.\.this\.extra\};(?=[\w$]+\.saveViewportWithGraph\b)"
        )
        matches = []
        for asset in (frontend / "assets").glob("*.js"):
            source = asset.read_text(encoding="utf-8")
            matches.extend(
                (asset, match.group("bag")) for match in copy_extra.finditer(source)
            )
        if len(matches) != 1:
            raise ValueError(
                f"Expected one native graph extra serializer, found {len(matches)}"
            )
        asset, bag = matches[0]
        source = asset.read_text(encoding="utf-8")
        asset.write_text(
            copy_extra.sub(
                lambda match: match[0] + f"delete {bag}.sugarcubes_composition;", source
            ),
            encoding="utf-8",
        )
        return (
            "deliberate-workflow-extra-loss",
            "workflow composition preserves exact seed digits",
            ("18446744073709551615", "digits", "links", "ComfyWorkflowComposition.ts"),
        )
    if fault == "module-export":
        shim = frontend / "scripts/ui.js"
        text = shim.read_text(encoding="utf-8")
        original = "export const $el ="
        if text.count(original) != 1:
            raise ValueError(
                "Expected the pinned frontend to expose a single $el export"
            )
        shim.write_text(text.replace(original, "const $el ="), encoding="utf-8")
        return (
            "deliberate-missing-export",
            "installed frontend modules expose",
            ("/scripts/ui.js#$el", "missing export", "ComfyDialogElement.ts"),
        )
    index = frontend / "index.html"
    text = index.read_text(encoding="utf-8")
    if "</head>" not in text:
        raise ValueError(
            "Cannot apply the simulated upstream stylesheet to this frontend"
        )
    outcome: tuple[str, str, tuple[str, ...]]
    if fault == "theme-role":
        card = 'html[data-sc-visual-style="fluent"] .lg-node[data-node-id="1"]'
        rule = (
            card
            + "{--sc-motion-fast:471ms!important}"
            + card
            + "{--sc-surface:var(--colorNeutralBackground1)!important;--colorNeutralBackground1:#884422!important}"
        )
        outcome = (
            "deliberate-theme-role",
            "fluent native node survives",
            ("--sc-motion-fast", "150ms", "471ms"),
        )
    elif fault == "frame-look":
        # The drift ComfyUI frontend 1.59 brought: a page-wide border colour outlining the frame's buttons.
        rule = "header.sc-substitute-frame [data-sc-button],.sc-orb-actions [data-sc-button]{border-color:#494a50!important}"
        outcome = (
            "deliberate-frame-outline",
            "the Substitute Frame keeps the control look",
            (
                "Frame look drift in frameButtonsWithVisibleBorder",
                "transparent border",
                "Add Cube",
            ),
        )
    elif fault == "prompt-paint":
        rule = ".sugarprompt-editor .sp-reorder-chip{--sp-reorder-native-0-0-outline:rgb(211,11,44)!important}"
        outcome = (
            "deliberate-prompt-chip-property",
            "projected prompt edits survive canvas shortcuts",
            ("--sp-reorder-native-0-0-outline", "prompt chip: rgb(211,11,44)"),
        )
    else:
        rule = "[data-sc-substitute-toolbar-line]{min-height:52px!important}"
        outcome = ("deliberate-52px", "44px toolbar", ("44px", "52px"))
    index.write_text(
        text.replace("</head>", f"<style>{rule}</style></head>", 1), encoding="utf-8"
    )
    return outcome


def rename_native_user_file_keyword(checkout: Path) -> None:
    """Simulate an upstream keyword rename while retaining the native method and its body."""
    owner = checkout / "app/user_manager.py"
    source = owner.read_text(encoding="utf-8")
    old = 'def get_request_user_filepath(self, request, file, type="userdata", create_dir=True):'
    if source.count(old) != 1:
        raise ValueError(
            "Expected the pinned native user-file method with its create_dir keyword"
        )
    new = old.replace("create_dir=True", "make_dir=True")
    owner.write_text(
        source.replace(old, new + "\n        create_dir = make_dir"), encoding="utf-8"
    )


def hide_api_alias(checkout: Path, method: str, path: str) -> None:
    """Make exactly one handler unreachable through the prefixed route on a disposable core."""
    owner = checkout / "server.py"
    source = owner.read_text(encoding="utf-8")
    prefix = 'api_routes.route(route.method, "/api" + route.path)'
    if source.count(prefix) != 1:
        raise ValueError("Expected the pinned PromptServer API alias registration")
    changed = (
        'api_routes.route(route.method, ("/compatibility-drill" if route.method =='
        f" {json.dumps(method)} and route.path == {json.dumps(path)}"
        ' else "/api" + route.path))'
    )
    owner.write_text(source.replace(prefix, changed), encoding="utf-8")


def hide_bare_route(checkout: Path, method: str, path: str) -> None:
    """Keep exactly one handler off its unprefixed path while its prefixed alias stays mounted."""
    owner = checkout / "server.py"
    source = owner.read_text(encoding="utf-8")
    mount = "self.app.add_routes(self.routes)"
    if source.count(mount) != 1:
        raise ValueError(
            "Expected the pinned PromptServer mount of its own route table"
        )
    changed = (
        "self.app.add_routes([route for route in self.routes if not ("
        f"isinstance(route, web.RouteDef) and route.method == {json.dumps(method)}"
        f" and route.path == {json.dumps(path)})])"
    )
    owner.write_text(source.replace(mount, changed), encoding="utf-8")


# The namespace root is one registration with two public addresses. Each drill removes one of
# them on a disposable core and names the single request that must then fail.
ROOT_ROUTE_DRILLS = {
    "root-route-api": (hide_api_alias, "/api/sugarcubes"),
    "root-route-bare": (hide_bare_route, "/sugarcubes"),
}


def verify_root_route(candidate: Path, address: str) -> None:
    """Require the removed address of the root to fail alone, beside an intact neighbor.

    The router's resolution and a real request are separate observers; each must name the same
    single address.
    """
    records = json.loads((candidate / "scenario-host-states.json").read_bytes())
    states = [value for record in records for value in record["observed"]]
    routing = next((value for value in states if "registrations" in value), None)
    dispatch = next(
        (
            value
            for value in states
            if "registrations" not in value and "examined" in value
        ),
        None,
    )
    own = f"DELETE /sugarcubes | DELETE {address}"
    if (
        routing is None
        or set(routing["differences"]) != {own}
        or routing["registrationChanges"]
        or not {"DELETE /sugarcubes", "DELETE /sugarcubes/repos"}
        <= set(routing["registrations"])
    ):
        raise RuntimeError(
            f"The drill must isolate DELETE {address} with every route still registered"
            " and the neighboring DELETE /sugarcubes/repos resolving under both prefixes."
        )
    if (
        dispatch is None
        or set(dispatch["differences"]) != {own}
        or dispatch["differences"][own]["observed"]["handler"]
        == dispatch["differences"][own]["expected"]["handler"]
    ):
        raise RuntimeError(
            f"A real DELETE {address} must be the one request that misses its handler."
        )


def replace_revisions_handler(checkout: Path) -> None:
    """Bind both URL prefixes to the wrong read-only handler before the native router mounts them."""
    owner = checkout / "server.py"
    source = owner.read_text(encoding="utf-8")
    anchor = "        api_routes = web.RouteTableDef()"
    if source.count(anchor) != 1:
        raise ValueError("Expected the pinned PromptServer route mounting block")
    injection = """
        replacement = next(r.handler for r in self.routes
                           if isinstance(r, web.RouteDef) and r.method == "GET" and r.path == "/sugarcubes/release-notes")
        for i, r in enumerate(self.routes):
            if isinstance(r, web.RouteDef) and r.method == "GET" and r.path == "/sugarcubes/revisions":
                self.routes._items[i] = web.RouteDef(r.method, r.path, replacement, r.kwargs)
                break
        else:
            raise RuntimeError("Expected the installed SugarCubes revision route")
"""
    owner.write_text(source.replace(anchor, injection + anchor), encoding="utf-8")


def verify_loader_dispatch(candidate: Path, report: str) -> None:
    """Require the notification to identify the first missing edit on the restored image loader."""
    [record] = json.loads((candidate / "scenario-host-states.json").read_bytes())
    [control], [observed] = record["control"], record["observed"]
    first = first_measurement_change((control,), (observed,))
    if (
        control["editsBeforeReactivation"] != [1, 1]
        or observed["editsBeforeReactivation"] != [0, 0]
        or control["restoredEdits"] != 1
        or observed["restoredEdits"] != 0
        or "editsBeforeReactivation" not in first
        or first not in "\n".join(notification_findings(report))
    ):
        raise RuntimeError(
            "The local alert did not isolate the missing native loader dispatch."
        )


def verify_waiting_order(candidate: Path, report: str) -> None:
    """Require a correct displayed queue, a divergent completed order and the exact changed worker."""
    [reorder] = json.loads((candidate / "scenario-host-states.json").read_bytes())
    before, completed = reorder["control"]
    after, divergent = reorder["observed"]
    if (
        before != after
        or completed["completed"] != ["last", "middle", "first"]
        or divergent == completed
        or sorted(divergent["completed"]) != sorted(completed["completed"])
    ):
        raise RuntimeError(
            "Expected all retained prompts to complete in a different order after a correct queue preview."
        )
    if reorder.get("changedCoreDefinitionsByOwner") != {
        "execution.PromptQueue.get": ["sugarcubes/backend/native_waiting_queue.py"]
    }:
        raise RuntimeError(
            "The silent execution change must identify the native worker and its SugarCubes consumer."
        )
    notice = "\n".join(notification_findings(report))
    field = first_measurement_change(
        tuple(reorder["control"]), tuple(reorder["observed"])
    )
    if not field or field not in notice or "execution.PromptQueue.get" not in notice:
        raise RuntimeError(
            "The issue notification must name the first changed completion and the native worker."
        )


def main() -> int:
    """Compare the working installed host with a disposable upstream copy containing one fault."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy", type=Path, required=True)
    parser.add_argument("--python", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--fault",
        choices=(
            "toolbar",
            "module-export",
            "theme-role",
            "python-keyword",
            "route-prefix",
            "route-handler",
            *ROOT_ROUTE_DRILLS,
            "queue-history",
            "waiting-order",
            "prompt-paint",
            "workflow-extra",
            "loaded-node-hook",
            "frame-look",
        ),
        default="toolbar",
    )
    args = parser.parse_args()
    evidence = args.output.resolve()
    evidence.mkdir(parents=True, exist_ok=False)
    interpreter = args.python.resolve()
    control_core = args.comfy.resolve()
    with tempfile.TemporaryDirectory(
        dir=evidence.parent, prefix="comfy-drill-"
    ) as temp:
        candidate_core = control_core
        frontend_override = []
        if args.fault in {
            "python-keyword",
            "route-prefix",
            "route-handler",
            *ROOT_ROUTE_DRILLS,
            "queue-history",
            "waiting-order",
        }:
            candidate_core = Path(temp) / "core"
            subprocess.run(
                [
                    "git",
                    "clone",
                    "--quiet",
                    "--shared",
                    str(control_core),
                    str(candidate_core),
                ],
                check=True,
            )
            if args.fault == "waiting-order":
                owner = candidate_core / "execution.py"
                source = owner.read_text(encoding="utf-8")
                take = "item = heapq.heappop(self.queue)"
                if source.count(take) != 1:
                    raise ValueError(
                        "Expected one priority-based dequeue in the pinned native worker"
                    )
                owner.write_text(
                    source.replace(take, "item = self.queue.pop()"), encoding="utf-8"
                )
                broken = "deliberate-worker-order"
                scenario = "reordering waiting jobs exchanges only their places"
                expected = (
                    "execution.PromptQueue.get",
                    "execution.py:",
                    "native_waiting_queue.py",
                    "completed",
                )
            elif args.fault == "queue-history":
                owner = candidate_core / "execution.py"
                source = owner.read_text(encoding="utf-8")
                method = "    def delete_history_item(self, id_to_delete):\n        with self.mutex:\n            self.history.pop(id_to_delete, None)"
                if source.count(method) != 1:
                    raise ValueError(
                        "Expected the control's exact native history deletion method"
                    )
                owner.write_text(
                    source.replace(
                        method,
                        method.replace(
                            "self.history.pop(id_to_delete, None)",
                            'raise RuntimeError("History deletion failed in compatibility drill")',
                        ),
                    ),
                    encoding="utf-8",
                )
                broken = "deliberate-queue-history"
                scenario = r"queue\.delete_history_item\(_\) installed Python providers|spatial scale discovery measures native image sizes"
                expected = (
                    "New backend exception",
                    "History deletion failed in compatibility drill",
                    "in delete_history_item",
                    "Reviewed interface in the innermost SugarCubes module",
                    "test_completion_between_history_and_queue_observation_is_not_a_failure",
                )
            elif args.fault == "route-handler":
                replace_revisions_handler(candidate_core)
                broken = "deliberate-route-handler"
                scenario = "both public route prefixes resolve"
                expected = (
                    "GET /sugarcubes/revisions",
                    "list_revisions",
                    "get_release_notes_version",
                    "CubeLibraryApi.ts:",
                )
            elif args.fault in ROOT_ROUTE_DRILLS:
                hide, address = ROOT_ROUTE_DRILLS[args.fault]
                hide(candidate_core, "DELETE", "/sugarcubes")
                broken = f"deliberate-{args.fault}"
                scenario = (
                    "both public route prefixes resolve|is dispatched to its handler"
                )
                expected = (f"DELETE {address}", "delete_cube")
            elif args.fault == "route-prefix":
                hide_api_alias(candidate_core, "GET", "/sugarcubes/identity_policy")
                broken = "deliberate-route-prefix"
                scenario = "both public route prefixes resolve|the Comfy client previews output naming"
                expected = (
                    "GET /api/sugarcubes/identity_policy",
                    "get_identity_policy",
                    "Request source with caller-selectable method",
                    "CubeLibraryApi.ts:",
                )
            else:
                rename_native_user_file_keyword(candidate_core)
                broken = "deliberate-user-file-keyword"
                scenario = "installed Python providers"
                expected = (
                    "userFiles.get_request_user_filepath(_, _, create_dir=_)",
                    "make_dir",
                    "app/user_manager.py:",
                    "user_files.py::NativeUserFiles.get_request_user_filepath",
                )
        else:
            static = subprocess.check_output(
                [
                    str(interpreter),
                    "-c",
                    "import importlib.util as u; print(u.find_spec('comfyui_frontend_package').submodule_search_locations[0])",
                ],
                text=True,
                timeout=30,
            ).strip()
            frontend = Path(temp) / "frontend"
            shutil.copytree(Path(static) / "static", frontend)
            broken, scenario, expected = inject_fault(frontend, args.fault)
            frontend_override = ["--frontend-root", str(frontend)]
        matrix = []
        for name in ["control", broken]:
            target = evidence / name
            override = frontend_override if name != "control" else []
            run = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "tools.compatibility.host",
                    "--comfy",
                    str(control_core if name == "control" else candidate_core),
                    "--python",
                    str(interpreter),
                    "--output",
                    str(target),
                    *override,
                    "--",
                    "--project",
                    "chromium",
                    "--grep",
                    scenario,
                ],
                cwd=ROOT / "Sugar",
                check=False,
                timeout=800,
            )
            versions = json.loads(
                (target / "versions.json").read_text(encoding="utf-8")
            )
            matrix.append({"name": name, **versions})
            if (
                name == "control"
                and run.returncode
                or name != "control"
                and run.returncode == 0
                and args.fault != "prompt-paint"
            ):
                raise RuntimeError(
                    f"Unexpected {name} exit {run.returncode}; inspect {target}"
                )
    if args.fault in {
        "module-export",
        "theme-role",
        "prompt-paint",
        "route-prefix",
        "route-handler",
        *ROOT_ROUTE_DRILLS,
        "waiting-order",
    }:
        subprocess.run(
            [
                sys.executable,
                "-m",
                "tools.compatibility.inventory",
                "--output",
                str(evidence / "control/touch-points.json"),
            ],
            cwd=ROOT / "Sugar",
            check=True,
        )
    assessment = Qualification()
    body, failed, complete = summarize(
        {"include": matrix}, evidence, evidence.as_uri(), qualification=assessment
    )
    assessment.write(evidence / "qualification.json", complete=complete, scoped=True)
    (evidence / "alert.md").write_text(body, encoding="utf-8")
    if not (
        complete
        and failed
        and assessment.verdict(complete) == "Incompatible"
        and (
            "native selector or CSS changes require review"
            if args.fault == "prompt-paint"
            else "New divergence"
        )
        in body
        and all(detail in body for detail in expected)
    ):
        raise RuntimeError(
            f"The alert did not identify the injected {args.fault} change: {expected}"
        )
    if args.fault == "waiting-order":
        verify_waiting_order(evidence / broken, body)
    if args.fault == "loaded-node-hook":
        verify_loader_dispatch(evidence / broken, body)
    if args.fault == "queue-history":
        if body.count("Reviewed interface in the innermost SugarCubes module") != 1:
            raise RuntimeError(
                "Repeated logging of the same queue failure must produce one repair lead."
            )
        observed = checks(evidence / broken / "checks.json")
        if len(observed) != 2 or {
            check.name for check in observed.values() if check.error
        } != {
            "spatial scale discovery measures native image sizes and removes only its own queue history"
        }:
            raise RuntimeError(
                "The unchanged method signature must pass while the spatial measurement fails."
            )
    if args.fault == "route-handler":
        [record] = json.loads(
            (evidence / broken / "scenario-host-states.json").read_bytes()
        )
        routing = record["observed"][0]
        if (
            routing["differences"]
            or set(routing["registrationChanges"]) != {"GET /sugarcubes/revisions"}
            or set(routing["registrations"])
            != set(record["control"][0]["registrations"])
        ):
            raise RuntimeError(
                "The drill must isolate the handler swap with every route still mounted."
            )
    if args.fault in ROOT_ROUTE_DRILLS:
        verify_root_route(evidence / broken, ROOT_ROUTE_DRILLS[args.fault][1])
    if args.fault == "route-prefix":
        records = json.loads(
            (evidence / broken / "scenario-host-states.json").read_bytes()
        )
        states = [value for record in records for value in record["observed"]]
        routing = next(value for value in states if "registrations" in value)
        client = next(value for value in states if "requests" in value)
        alias = "/api/sugarcubes/identity_policy"
        differences = {
            f"GET /sugarcubes/identity_policy | {method} {alias}"
            for method in ("GET", "HEAD")
        }
        failed_requests = [
            (req["method"], req["path"], req["status"])
            for req in client["requests"]
            if req["status"] != 200
        ]
        if (
            set(routing["differences"]) != differences
            or failed_requests != [("GET", alias, 404)] * 2
            or not client["rendered"]
            or not client["retained"]
            or client["overrideRead"]
        ):
            raise RuntimeError(
                "The route drill must isolate the two failed alias resolutions and their two client GETs."
            )
    if args.fault == "workflow-extra":
        [outcome] = json.loads(
            (evidence / broken / "scenario-host-states.json").read_bytes()
        )
        [before], [after] = outcome["control"], outcome["observed"]
        links = before["links"]
        lost = {"digits": None, "links": None, "sibling": "retained"}
        # With no composition, the reopened page reads the link from its own relation
        # metadata; the exact digits are recorded nowhere else.
        reopened = {**lost, "links": links}
        if (
            before["digits"] != "18446744073709551615"
            or len(links) != 1
            or links[0]["target"] == links[0]["source"]
            or any(
                json.loads(links[0][end])[::2] != ["cube", "text"]
                for end in ("target", "source")
            )
            or after["digits"] is not None
            or after["links"] != links
            or "composition" in after
            or after["phases"]
            != {
                "live": before["phases"]["live"],
                "serialized": lost,
                "loaded": reopened,
                "resaved": reopened,
            }
            or not all(state["fixture"] == "retained" for state in (before, after))
        ):
            raise RuntimeError(
                "The incident must isolate lost composition from retained sibling metadata"
            )
    if args.fault == "prompt-paint":
        changes = json.loads(
            (evidence / broken / "presentation-changes.json").read_bytes()
        )
        chip = next(
            row
            for row in changes
            if row["selector"] == "--sp-reorder-native-0-0-outline"
            and row.get("state") == "projected-prompt"
        )
        if not any(
            "reorder-native-recipe.ts:" in path for path in chip["sugarLocations"]
        ) or not any("reorder-preview.ts:" in path for path in chip["sugarLocations"]):
            raise RuntimeError(
                "The prompt paint incident must locate the reader and producer of this indexed property"
            )
    if args.fault == "module-export":
        changes = json.loads(
            (evidence / broken / "native-member-changes.json").read_bytes()
        )["chromium"]
        binding = next(row for row in changes if row["member"] == "/scripts/ui.js#$el")
        if (
            binding["candidate"]
            or binding.get("controlKind") != "function"
            or not any(
                site["source"].endswith("/ComfyDialogElement.ts") and site["lines"]
                for site in binding["consumers"]
            )
            or not binding.get("repairs")
            or "### Historical behavior and repair fixtures" in body
        ):
            raise RuntimeError("The missing export has no precise repair evidence")
    if args.fault == "theme-role":
        changes = json.loads(
            (evidence / broken / "theme-role-changes.json").read_bytes()
        )
        roles = [row for row in changes if row["role"] == "--sc-motion-fast"]
        if {row["phase"] for row in roles} != {"mounted", "remounted"}:
            raise RuntimeError(
                "The incident must retain the initial and remounted theme divergence"
            )
        for role in roles:
            if (role["expected"], role["actual"]) != ("150ms", "471ms") or not any(
                "/FluentThemeTokens.ts:" in site for site in role["providerLocations"]
            ):
                raise RuntimeError(
                    "The theme role has no measured values or Fluent provider location"
                )
            if not any(
                row["value"] == "471ms"
                and row["priority"] == "important"
                and row["sheet"]
                and row["rule"]
                and 0 in row["matches"]
                and '.lg-node[data-node-id="1"]' in row["selector"]
                for row in role["matchingDeclarations"]
            ):
                raise RuntimeError(
                    "The incident did not locate the injected CSS rule on the measured node"
                )
        surfaces = [row for row in changes if row["role"] == "--sc-surface"]
        if {row["phase"] for row in surfaces} != {"mounted", "remounted"}:
            raise RuntimeError(
                "The injected surface must be visible before and after the renderer transition"
            )
        for row in surfaces:
            inputs = row["propertyInputs"]
            neutral = inputs["--colorNeutralBackground1"]
            if (
                row["expected"] != "#292929"
                or row["actual"] != "#884422"
                or "--colorNeutralBackground1" not in inputs["--sc-surface"]["inputs"]
                or neutral["computedOnNode"] != "#884422"
                or not any(
                    use["module"].startswith("node_modules/@fluentui/")
                    and use["use"] == "reference"
                    and use["line"] > 0
                    and use["column"] > 0
                    and use["version"]
                    for use in neutral["bundledSourceUses"]
                )
            ):
                raise RuntimeError(
                    "The surface incident must identify the observed neutral and its bundled Fluent source"
                )
    print(f"Confirmed {args.fault} incident: {evidence / 'alert.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
