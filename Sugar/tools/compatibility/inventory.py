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
from collections import defaultdict
from dataclasses import asdict
from datetime import date
from pathlib import Path

from tools.architecture.scanner import visible_repository_paths
from tools.compatibility.contact_review import REVIEW_FILE, load_classes
from tools.compatibility.ownership_report import (
    write_interface_report,
    write_scope_review,
)
from tools.compatibility.boundary_review import review_boundary
from tools.compatibility.capabilities import owner_modules
from tools.compatibility.ownership import (
    interaction_for_touch,
    verify_ownership,
)
from tools.compatibility.protocol_forms import protocol_forms
from tools.compatibility.api_reference import api_status
from tools.compatibility.observation import Touch
from tools.compatibility.contract_manifest import load_contracts
from tools.compatibility.support_snapshot import write_snapshot
from tools.compatibility.python_inventory import python_observations
from tools.compatibility.browser_surfaces import (
    declared_scenarios,
    load_look_contracts,
    look_contracts,
    untagged_browser_scenarios,
    write_look_contracts,
)
from tools.compatibility.scenario_index import (
    browser_scenarios,
    listed_scenarios,
    load_browser_scenarios,
    load_scenario_files,
    scenario_files,
    write_browser_scenarios,
    write_scenario_files,
)
from tools.compatibility.stylesheet_selectors import stylesheet_selectors
from tools.testing.policy import load_test_policy

ROOT = Path(__file__).resolve().parents[2]
SUPPORT = ROOT / "tests" / "comfy_contract" / "support"
PRODUCT_CSS_PREFIXES: tuple[str, ...] = tuple(
    json.loads((SUPPORT / "product-css-prefixes.json").read_bytes())
)
NATIVE_CONTROL_PATTERNS = {
    kind: re.compile(pattern, re.ASCII)
    for kind, pattern in json.loads(
        (SUPPORT / "native-control-patterns.json").read_bytes()
    ).items()
}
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
        for kind, pattern in NATIVE_CONTROL_PATTERNS.items():
            for part in pattern.finditer(contents):
                entries.append(
                    Touch(
                        path,
                        contents.count("\n", 0, part.start()) + 1,
                        kind,
                        part[0],
                        "Native UI structure consumed by SugarCubes.",
                        column=part.start() - contents.rfind("\n", 0, part.start()),
                    )
                )
        for landmark in re.finditer(
            r"""(?<![\w-])(graph-canvas-(?:container|panel))(?![\w-])|#(graph-canvas)(?![\w-])|(?<![\w-])id\s*=\s*["'](graph-canvas)["']""",
            contents,
        ):
            entries.append(
                Touch(
                    path,
                    contents.count("\n", 0, landmark.start()) + 1,
                    "host graph container landmark",
                    landmark[landmark.lastindex or 0],
                    "Native graph canvas or container in authored markup or stylesheet.",
                )
            )
        for card in re.finditer(
            r"(?<![\w-])(?:data-node-id|data-widgets-grid-node-id|lg-node-header)(?![\w-])",
            contents,
        ):
            entries.append(
                Touch(
                    path,
                    contents.count("\n", 0, card.start()) + 1,
                    "host node landmark",
                    card[0],
                    "Native card identity or header in markup or stylesheet.",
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
            kind = (
                "product CSS custom property"
                if property_name.startswith(PRODUCT_CSS_PREFIXES)
                else "CSS custom property"
            )
            if path.startswith(
                "integrations/photoshop/static/"
            ) and property_name.startswith("--uxp-host-"):
                kind = "Photoshop panel CSS property"
            entries.append(
                Touch(
                    path,
                    1 + contents.count("\n", 0, match.start(1)),
                    kind,
                    property_name,
                    "CSS custom property read or declared by this surface.",
                )
            )
        for landmark in re.finditer(
            r"""\bdata-testid\s*\^?=\s*["']?(node-header-[\w-]*|node-body-[\w-]*|node-inner-wrapper|widget-layout-field-label|node-collapse-button|advanced-inputs-button|subgraph-enter-button|node-title)(?=["'\s\]>])""",
            contents,
        ):
            name = (
                "node-header-"
                if landmark[1].startswith("node-header-")
                else (
                    "node-body-"
                    if landmark[1].startswith("node-body-")
                    else landmark[1]
                )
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
    if path.endswith(".css"):
        entries.extend(stylesheet_selectors(path, contents))
    if path.endswith(".rs"):
        entries.extend(readiness_members(path, contents))
    for line, source in enumerate(contents.splitlines(), 1):
        if path.endswith(".rs"):
            for match in re.finditer(
                r'/(?:system_stats|object_info|userdata|upload|view|history|queue|prompt|sugarcubes(?:/[^\s"?#]+)?)\b',
                source,
            ):
                entries.append(
                    Touch(
                        path,
                        line,
                        (
                            "extension wire route"
                            if match[0].startswith("/sugarcubes")
                            else "native wire route"
                        ),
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
                r"(?:[.#](?:comfy|lg-|p-|litegraph|litecontextmenu|graph-canvas|actionbar-container)[\w-]*|--(?:comfy|p-)[\w-]+|\[data-(?:testid|node-id|pc-name|p-)[^\]\n]*\])",
                source,
            ):
                if not re.match(
                    r"""^\[data-testid\s*[~|^$*]?=\s*["']?(?:sugarcubes-|sc-)""",
                    match[0],
                ):
                    entries.append(
                        Touch(
                            path,
                            line,
                            "host selector or token",
                            match[0],
                            source.strip(),
                            column=match.start() + 1,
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
        env={
            **os.environ,
            "SUGARCUBES_OWNER_MODULES": json.dumps(owner_modules(SUPPORT)),
        },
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


def main() -> None:
    """Emit a searchable source ledger or compare it with the reviewed inventory snapshot."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--write-index", action="store_true")
    args = parser.parse_args()
    entries = discover()
    policy_file = SUPPORT / "host-ownership.toml"
    interactions = verify_ownership(policy_file, entries)
    findings = review_boundary(
        ROOT,
        SUPPORT,
        entries,
        interactions,
        write_index=args.write_index,
        today=date.today(),
    )
    if findings:
        raise SystemExit(
            "Raw Comfy access outside its owner:\n"
            + "\n".join(f"  {finding}" for finding in findings)
        )
    forms_path = SUPPORT / "backend-call-forms.json"
    forms = protocol_forms(ROOT, entries, SUPPORT / "backend-protocol-receivers.json")
    assumptions: dict[str, list[str]] = defaultdict(list)
    for entry in entries:
        assumptions[entry.path].append(f"{entry.kind} {entry.assumption}")
    index = {path: sorted(set(values)) for path, values in sorted(assumptions.items())}
    path = SUPPORT / "host-dependencies.json"
    scope_path = SUPPORT / "source-scope.json"
    scope = source_scope()
    listed = listed_scenarios(ROOT)
    contracts = load_contracts(SUPPORT)
    scenarios = scenario_files(contracts, listed)
    firefox = browser_scenarios(listed)
    declarations = declared_scenarios(ROOT)
    looks = look_contracts(contracts, listed, declarations)
    if untagged := untagged_browser_scenarios(declarations):
        raise SystemExit(
            "Tag these installed-host scenarios { tag: '@browser' } so Firefox runs them:\n"
            + "\n".join(untagged)
        )
    if args.write_index:
        write_scenario_files(scenarios, SUPPORT)
        write_browser_scenarios(firefox, SUPPORT)
        write_look_contracts(looks, SUPPORT)
        write_snapshot(forms_path, forms)
        write_snapshot(path, index)
        write_snapshot(scope_path, scope)
    if forms != json.loads(forms_path.read_bytes()):
        raise SystemExit(
            "Review the changed native Python call forms and refresh the host inventory."
        )
    if scenarios != load_scenario_files(SUPPORT):
        raise SystemExit(
            "Installed-host scenarios moved between spec files or contracts. Refresh the host inventory."
        )
    if set(firefox) != load_browser_scenarios(SUPPORT):
        raise SystemExit(
            "The scenarios tagged to run in Firefox changed. Refresh the host inventory."
        )
    if set(looks) != load_look_contracts(SUPPORT):
        raise SystemExit(
            "The contracts that check the look changed. Refresh the host inventory."
        )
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
        local_tests = assertion_sources(set(assumptions))
        from tools.compatibility.characterization import write_characterizations

        write_characterizations(
            ROOT, args.output.with_name("local-characterizations.json"), local_tests
        )
        css_names = sorted(
            {e.assumption for e in entries if e.kind == "CSS custom property"}
        )
        bundled = subprocess.check_output(
            [
                "node",
                "--import",
                "tsx",
                "scripts/compatibility/bundled-theme-properties.ts",
            ],
            input=json.dumps(css_names),
            cwd=ROOT,
            encoding="utf-8",
        )
        write_scope_review(
            args.output.with_name("ownership-review.json"),
            scope,
            entries,
            interactions,
            load_classes((SUPPORT / REVIEW_FILE).read_text(encoding="utf-8")),
            bundled_theme_properties=json.loads(bundled),
        )
        write_interface_report(
            args.output.with_name("host-interfaces.json"),
            policy,
            interactions,
            contracts,
            entries,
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
    print(
        f"{len(entries)} source observations indexed across {len(index)} source files"
    )


if __name__ == "__main__":
    main()
