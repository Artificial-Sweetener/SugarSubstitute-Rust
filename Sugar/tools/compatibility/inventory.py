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
"""Index first-party host assumptions with their source locations and behavioral owners."""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import subprocess
import tomllib
from collections import defaultdict
from dataclasses import asdict
from pathlib import Path

from tools.architecture.scanner import visible_repository_paths
from tools.compatibility.ownership_report import (
    write_interface_report,
    write_scope_review,
)
from tools.compatibility.ownership import interaction_for_touch, verify_ownership
from tools.compatibility.observation import Touch
from tools.compatibility.python_inventory import python_observations
from tools.testing.policy import load_test_policy

ROOT = Path(__file__).resolve().parents[2]
SUPPORT = ROOT / "tests" / "comfy_contract" / "support"
SCRIPT_SUFFIXES = frozenset(
    {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"}
)


def readiness_members(path: str, contents: str) -> list[Touch]:
    """Locate the system_stats object/array signature consumed by native JSON readers."""
    entries: list[Touch] = []
    functions = list(
        re.finditer(
            r"(?m)^\s*(?:pub(?:\([^()]*\))?\s+)?(?:async\s+)?fn\s+\w+", contents
        )
    )
    for index, function in enumerate(functions):
        end = (
            functions[index + 1].start()
            if index + 1 < len(functions)
            else len(contents)
        )
        body = contents[function.start() : end]
        if not re.search(r"\b(?:is_object|as_object|is_array|as_array)\b", body):
            continue
        fields: dict[str, list[tuple[str, int]]] = defaultdict(list)
        aliases = dict(re.findall(r"\blet\s+(\w+)\s*=\s*&?\s*(\w+)\s*;", body))
        for access in re.finditer(
            r'\b(\w+)\s*(?:\.\s*get\s*\(\s*"(?P<get>system|devices)"\s*\)|\[\s*"(?P<index>system|devices)"\s*\])',
            body,
        ):
            field = "get" if access["get"] else "index"
            root = access[1]
            seen: set[str] = set()
            while root in aliases and root not in seen:
                seen.add(root)
                root = aliases[root]
            line = contents.count("\n", 0, function.start() + access.start(field)) + 1
            fields[root].append((access[field], line))
        for members in fields.values():
            if {key for key, _ in members} == {"system", "devices"}:
                entries.extend(
                    Touch(
                        path,
                        line,
                        "readiness member",
                        key,
                        "Validate the native system_stats response before attaching the editor guest.",
                    )
                    for key, line in members
                )
    return entries


def native_edges(path: str) -> list[Touch]:
    """Locate wire dependencies in native editor clients and host-facing stylesheet selectors."""
    entries: list[Touch] = []
    contents = (ROOT / path).read_text(encoding="utf-8-sig")
    if path.endswith((".css", ".html")):
        for landmark in re.finditer(
            r"(?<![\w-])graph-canvas-container(?![\w-])", contents
        ):
            entries.append(
                Touch(
                    path,
                    contents.count("\n", 0, landmark.start()) + 1,
                    "host graph container landmark",
                    landmark[0],
                    "Native graph container in authored markup or stylesheet.",
                )
            )
        for component in re.finditer(
            r"""\bdata-sc-style-widget\s*\^?=\s*["'](Widget[A-Z]\w*)["']""", contents
        ):
            entries.append(
                Touch(
                    path,
                    1 + contents.count("\n", 0, component.start()),
                    "native component",
                    component[1],
                    "Native widget identity under a styled field.",
                )
            )
        for match in re.finditer(
            r"""(?:var\(\s*|(?<![\w-])(?=--[\w-]+\s*:)|["'](?=--[\w-]+["']))(--[a-zA-Z][\w-]*)""",
            contents,
        ):
            property_name = match[1]
            if not property_name.startswith(("--sc-", "--sugarcubes-")):
                entries.append(
                    Touch(
                        path,
                        1 + contents.count("\n", 0, match.start(1)),
                        "CSS custom property",
                        property_name,
                        "CSS custom property read or declared by this surface.",
                    )
                )
        for landmark in re.finditer(
            r"""\bdata-testid\s*\^?=\s*["']?(node-header-[\w-]*|node-title)(?=["'\s\]>])""",
            contents,
        ):
            name = (
                "node-header-"
                if landmark[1].startswith("node-header-")
                else landmark[1]
            )
            entries.append(
                Touch(
                    path,
                    1 + contents.count("\n", 0, landmark.start()),
                    "host node landmark",
                    name,
                    landmark[0],
                )
            )
    if path.endswith(".rs"):
        entries.extend(readiness_members(path, contents))
    for line, source in enumerate(contents.splitlines(), 1):
        if path.endswith(".rs"):
            for match in re.finditer(
                r'/(?:system_stats|object_info|userdata|upload|view|history|queue|prompt|sugarcubes/[^\s"?#]+)\b',
                source,
            ):
                entries.append(
                    Touch(
                        path,
                        line,
                        "native wire route",
                        match[0],
                        "Native editor client request to the Comfy server.",
                    )
                )
        else:
            for landmark in re.finditer(
                r"""\[aria-label\s*=\s*["']([^"']+)["']\s*\]""", source
            ):
                entries.append(
                    Touch(path, line, "ARIA landmark", landmark[1], source.strip())
                )
            for match in re.finditer(
                r"(?:[.#](?:comfy|lg-|p-|graph-canvas|actionbar-container)[\w-]*|--(?:comfy|p-)[\w-]+)",
                source,
            ):
                entries.append(
                    Touch(
                        path, line, "host selector or token", match[0], source.strip()
                    )
                )
    return entries


def discover() -> list[Touch]:
    """Scan authored sources, including newly created adapters in the worktree."""
    entries: list[Touch] = []
    paths = source_scope()
    script_paths = []
    for path in paths:
        if path.endswith(".py"):
            entries.extend(
                python_observations(path, (ROOT / path).read_text(encoding="utf-8-sig"))
            )
        elif path.endswith((".rs", ".css", ".html")):
            entries.extend(native_edges(path))
        elif Path(path).suffix in SCRIPT_SUFFIXES:
            script_paths.append(path)
        else:
            raise ValueError(
                f"No host dependency scanner inspected production source {path}"
            )
    output = subprocess.check_output(
        ["node", "--import", "tsx", "scripts/compatibility/frontend-inventory.ts"],
        input=json.dumps(script_paths),
        cwd=ROOT,
        encoding="utf-8",
    )
    entries.extend(Touch(**item) for item in json.loads(output))
    return sorted(set(entries))


def assertion_sources(paths: set[str]) -> dict[str, list[str]]:
    """Find local characterizations importing each production module without assuming behavioral coverage."""
    lookup: dict[str, set[str]] = defaultdict(set)
    modules = {
        path.removesuffix(".py").replace("/", "."): path
        for path in paths
        if path.endswith(".py")
    }
    tests = ROOT / "tests"
    for test in (*tests.rglob("*.test.ts"), *tests.rglob("test_*.py")):
        source = test.read_text(encoding="utf-8-sig")
        relative = test.relative_to(ROOT).as_posix()
        if test.suffix == ".py":
            for node in ast.walk(ast.parse(source)):
                if isinstance(node, ast.ImportFrom) and node.module in modules:
                    lookup[modules[node.module]].add(relative)
                elif isinstance(node, ast.Import):
                    for alias in node.names:
                        if alias.name in modules:
                            lookup[modules[alias.name]].add(relative)
        else:
            for specifier in re.findall(
                r"""(?:from\s*|import\(\s*)['"](\.[^'"]+)['"]""", source
            ):
                target = (test.parent / specifier).resolve().with_suffix(".ts")
                if target.is_relative_to(ROOT):
                    candidate = target.relative_to(ROOT).as_posix()
                    if candidate in paths:
                        lookup[candidate].add(relative)
    return {path: sorted(files) for path, files in lookup.items()}


def source_scope() -> list[str]:
    """Require an explicit inventory decision for every new first-party runtime source."""
    extensions = SCRIPT_SUFFIXES | {".py", ".rs", ".css", ".html", ".vue"}
    excluded = (
        "scripts/",
        "tests/",
        "tools/",
        "third_party/",
        "web/",
        "stubs/",
        "frontend/static/third_party/",
    )
    names = visible_repository_paths(ROOT)
    if names is None:
        # The staged gate exports the exact index without .git and attaches node_modules.
        exported: set[str] = set()
        generated = {"__pycache__", "build", "coverage", "node_modules", "target"}
        for directory, children, files in os.walk(ROOT):
            base = Path(directory).relative_to(ROOT)
            children[:] = [
                name
                for name in children
                if name not in generated
                and not name.startswith(".")
                and not ((base / name).as_posix() + "/").startswith(excluded)
                and not (Path(directory) / name).is_junction()
            ]
            exported.update((base / name).as_posix() for name in files)
        names = frozenset(exported)
    return sorted(
        name
        for name in names
        if Path(name).suffix in extensions
        and not name.startswith(excluded)
        and (ROOT / name).is_file()
    )


_FRONTEND_OBJECTS = (
    "https://docs.comfy.org/custom-nodes/js/javascript_objects_and_hijacking"
)
_DOCUMENTED_MEMBERS = {
    "ComfyApplication": frozenset(
        "canvas canvasEl graph runningNodeId ui graphToPrompt loadGraphData queuePrompt registerExtension".split()
    ),
    "ComfyNode": frozenset(
        "bgcolor comfyClass flags graph id input_type inputs mode order pos properties properties_info size title type widgets widgets_values addInput addInputs findInputSlot findInputSlotByType removeInput getInputNode getInputLink addWidget addCustomWidget addDOMWidget convertWidgetToInput connect connectByType connectByTypeOutput disconnectInput disconnectOutput onConnectionChange onConnectInput setDirtyCanvas onDrawBackground onDrawForeground getTitle collapse changeMode".split()
    ),
    "ComfyInput": frozenset(("name", "type", "link", "widget")),
    "ComfyWidget": frozenset(
        ("callback", "last_y", "name", "options", "type", "value")
    ),
    "ComfyLink": frozenset(
        ("origin_id", "origin_slot", "target_id", "target_slot", "type", "id")
    ),
}


def api_status(entry: Touch) -> str:
    """Distinguish documented callback names from internal data read inside those callbacks."""
    if (
        entry.kind in {"host module export", "module, endpoint or setting"}
        and entry.assumption.partition("#")[0] == "/scripts/ui.js"
    ):
        return "Legacy frontend module. The pinned frontend marks scripts/ui.js as deprecated."
    if entry.kind == "register host extension":
        return "Documented registration: https://docs.comfy.org/custom-nodes/js/javascript_hooks"
    if entry.kind == "registered extension hook" and entry.assumption.rsplit(".", 1)[
        -1
    ] in {
        "beforeRegisterNodeDef",
        "nodeCreated",
        "loadedGraphNode",
        "setup",
        "beforeConfigureGraph",
        "afterConfigureGraph",
        "registerCustomNodes",
    }:
        return "Documented callback: https://docs.comfy.org/custom-nodes/js/javascript_hooks"
    if entry.kind == "typed host member":
        receiver, _, member = entry.assumption.partition(".")
        if member in _DOCUMENTED_MEMBERS.get(receiver, frozenset()):
            return f"Documented frontend member name. Check the local operation and host behavior separately. {_FRONTEND_OBJECTS}"
    if entry.kind == "host prototype member":
        return f"Native prototype dependency. Comfy deprecates replacing prototype methods. {_FRONTEND_OBJECTS}"
    if entry.kind == "host selector or token":
        return "Frontend presentation implementation detail"
    if entry.kind in {
        "host member",
        "typed host member",
        "host adapter member",
        "dynamic attribute",
        "dynamic member",
    }:
        return "Native member or structural assumption. No documented stability guarantee recorded."
    if entry.kind in {
        "bundle discovery",
        "native component",
        "native component consumer",
        "host runtime function",
        "native function consumer",
    }:
        return "Private frontend bundle or renderer implementation"
    if entry.kind in {
        "native wire route",
        "host transport",
        "readiness member",
        "module, endpoint or setting",
    }:
        return "Host transport, module or setting. The consumed payload and timing require compatibility checks."
    if entry.kind.endswith("host import"):
        return "Imported ComfyUI implementation. Its local call sites define the required behavior."
    return (
        "Host implementation dependency without a verified public stability guarantee"
    )


def main() -> None:
    """Emit a searchable source ledger or compare it with the reviewed inventory snapshot."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--write-index", action="store_true")
    args = parser.parse_args()
    entries = discover()
    interactions = verify_ownership(SUPPORT / "host-ownership.toml", entries)
    assumptions: dict[str, list[str]] = defaultdict(list)
    for entry in entries:
        assumptions[entry.path].append(f"{entry.kind} {entry.assumption}")
    index = {path: sorted(set(values)) for path, values in sorted(assumptions.items())}
    path = SUPPORT / "host-dependencies.json"
    scope_path = SUPPORT / "source-scope.json"
    scope = source_scope()
    if args.write_index:
        path.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
        scope_path.write_text(json.dumps(scope, indent=2) + "\n", encoding="utf-8")
    reviewed_scope = set(json.loads(scope_path.read_text(encoding="utf-8")))
    changed_scope = reviewed_scope.symmetric_difference(scope)
    if changed_scope:
        raise SystemExit(
            "Runtime files entered or left the reviewed source scope:\n"
            + "\n".join(sorted(changed_scope))
        )
    previous: dict[str, list[str]] = json.loads(path.read_text(encoding="utf-8"))
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        policy = load_test_policy(ROOT / "TEST_POLICY.toml")
        owners = {p: [a.name for a in policy.areas if a.owns(p)] for p in assumptions}
        with (SUPPORT / "host-contracts.toml").open("rb") as source:
            contracts = tomllib.load(source)["contract"]
        local_tests = assertion_sources(set(assumptions))
        from tools.compatibility.characterization import write_characterizations

        write_characterizations(
            ROOT, args.output.with_name("local-characterizations.json"), local_tests
        )
        write_scope_review(
            args.output.with_name("ownership-review.json"), scope, entries, interactions
        )
        write_interface_report(
            args.output.with_name("host-interfaces.json"),
            policy,
            interactions,
            contracts,
        )
        args.output.write_text(
            json.dumps(
                [
                    {
                        **asdict(e),
                        "exclusive_owner": owned.owner if owned else None,
                        "reviewed_behavior": owned.behavior if owned else None,
                        "historical_fixtures": owned.fixtures if owned else (),
                        "area": owners[e.path],
                        "api_status": api_status(e),
                        "direct_local_test_imports": local_tests.get(e.path, []),
                        "contracts": [
                            c["id"] for c in contracts if e.path in c["owners"]
                        ],
                    }
                    for e in entries
                    for owned in (interaction_for_touch(e, interactions),)
                ],
                indent=2,
            ),
            encoding="utf-8",
        )
    drift = sorted(
        p for p in previous.keys() | index.keys() if previous.get(p) != index.get(p)
    )
    if drift:
        raise SystemExit(
            "Changed host dependencies require review:\n" + "\n".join(drift)
        )
    print(f"{len(entries)} host touch points indexed across {len(index)} source files")


if __name__ == "__main__":
    main()
