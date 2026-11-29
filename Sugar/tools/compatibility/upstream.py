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
"""Locate SugarCubes' upstream dependencies in a shipped ComfyUI core and frontend."""

from __future__ import annotations

import ast
import hashlib
import json
import re
import subprocess
from collections import defaultdict
from copy import copy
from pathlib import Path
from typing import TypedDict

from tools.compatibility.inventory import SUPPORT


def frontend_names(entry: str) -> set[str]:
    """Resolve literal native selectors, component names, chunk capabilities and host identifiers."""
    category, _, value = entry.partition(" ")
    if entry.startswith("host settings operation "):
        return {entry.removeprefix("host settings operation ")}
    if entry.startswith("host node class "):
        return {entry.rsplit(" ", 1)[-1], "registerNodeType"}
    if entry == "host widget identity name":
        return {"name", "addCustomWidget"}
    if entry == "host node widget list widgets":
        return {"widgets", "addCustomWidget"}
    if entry == "host UI registry settings":
        return {"settings", "ComfySettingsDialog"}
    if entry.startswith("host selector or token "):
        value = entry.removeprefix("host selector or token ")
        if value.startswith("["):
            match = re.fullmatch(r'\[data-testid=["\']([\w.-]+)["\']\]', value)
            return {match[1]} if match else set()
        return {value.lstrip(".#")}
    if entry.startswith(("host member ", "host adapter member ", "typed host member ")):
        match = re.search(r"(?:\.|\?\.)([A-Za-z_$][\w$]*)$", entry)
        return {match[1]} if match else set()
    if entry.startswith("host Vue mount landmark "):
        return {entry.removeprefix("host Vue mount landmark ").strip("[]")}
    if entry.startswith(
        (
            "dynamic member ",
            "native component ",
            "host private member ",
            "host node landmark ",
            "host node attachment ",
            "host node identity ",
            "host link endpoint ",
            "host graph hook ",
            "host editor canvas ",
        )
    ):
        return {entry.rsplit(" ", 1)[-1]}
    if entry.startswith("bundle discovery "):
        name = entry.removeprefix("bundle discovery ").strip("'\u0022")
        return {name} if name.isidentifier() else set()
    if category == "DOM":
        match = re.fullmatch(r'lookup ["\']([\w-]+)["\']', value)
        return {match[1]} if match else set()
    return set()


class FrontendDefinition(TypedDict):
    """Index reviewed dependencies at the original lines shipped in a frontend source map."""

    sha256: str
    anchors: str
    lines: dict[str, list[int]]


def source_symbols(
    directory: Path, wanted: set[str], anchors: set[str]
) -> tuple[dict[str, list[str]], dict[str, FrontendDefinition]]:
    """Find referring frontend sources in the exact installed release's source maps."""
    found: dict[str, set[str]] = defaultdict(set)
    definitions: dict[str, FrontendDefinition] = {}
    seen: set[tuple[str, int]] = set()
    mappings = sorted(directory.glob("**/*.js.map")) + sorted(
        directory.glob("**/*.css.map")
    )
    if not mappings:
        raise ValueError("The installed frontend has no source maps")
    for mapping in mappings:
        document = json.loads(mapping.read_bytes())
        for name, source in zip(
            document.get("sources", []), document.get("sourcesContent", [])
        ):
            if not source:
                continue
            if "node_modules/" in name:
                package_path = name.rsplit("node_modules/", 1)[-1]
                if not package_path.startswith(
                    (
                        "@comfyorg/",
                        "@vue/",
                        "vue/",
                        "pinia/",
                        "primevue/",
                        "@primevue/",
                        "reka-ui/",
                        "@primeuix/",
                    )
                ):
                    continue
                name = "node_modules/" + package_path
            key = (name, hash(source))
            if key in seen:
                continue
            seen.add(key)
            # The interpolation delimiter ends a literal prefix such as node-header-.
            text = source.replace("${", " {")
            terms = wanted.intersection(re.findall(r"[\w$-]+", text))
            for word in terms:
                found[word].add(name)
            matched = terms & anchors
            if matched:
                lines: dict[str, list[int]] = defaultdict(list)
                for number, line in enumerate(text.splitlines(), 1):
                    for symbol in matched.intersection(re.findall(r"[\w$-]+", line)):
                        lines[symbol].append(number)
                definitions[name] = {
                    "sha256": hashlib.sha256(source.encode()).hexdigest(),
                    "anchors": ", ".join(sorted(matched)),
                    "lines": dict(sorted(lines.items())),
                }
    return {key: sorted(paths) for key, paths in sorted(found.items())}, definitions


def prompt_server_bindings(tree: ast.Module) -> dict[str, tuple[int, str]]:
    """Identify the exported class and the live singleton writes independently of other methods."""
    server = next(
        (
            node
            for node in tree.body
            if isinstance(node, ast.ClassDef) and node.name == "PromptServer"
        ),
        None,
    )
    if server is None:
        return {}
    declaration = copy(server)
    declaration.body = [ast.Pass()]
    header = ast.unparse(declaration).removesuffix("\n    pass")
    bindings = {"PromptServer": (server.lineno, header)}
    writes = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Assign, ast.AnnAssign)):
            continue
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        if any(
            isinstance(target, ast.Attribute)
            and isinstance(target.value, ast.Name)
            and target.value.id == "PromptServer"
            and target.attr == "instance"
            or isinstance(target, ast.Name)
            and target.id == "instance"
            and node in server.body
            for target in targets
        ):
            writes.append((node.lineno, ast.unparse(node)))
    if writes:
        writes.sort()
        bindings["PromptServer.instance"] = (
            writes[0][0],
            "\n".join(shape for _, shape in writes),
        )
    return bindings


def folder_registry_bindings(
    tree: ast.Module, names: set[str]
) -> dict[str, list[tuple[int, str]]]:
    """Locate module-level registry assignments and retain the branches that choose their values."""
    bindings: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for statement in tree.body:
        pending: list[ast.AST] = [statement]
        written: dict[str, set[int]] = defaultdict(set)
        while pending:
            node = pending.pop()
            if isinstance(
                node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)
            ):
                continue
            if isinstance(node, (ast.Name, ast.Subscript)) and isinstance(
                node.ctx, ast.Store
            ):
                target: ast.AST = node
                while isinstance(target, ast.Subscript):
                    target = target.value
                if isinstance(target, ast.Name) and target.id in names:
                    written[target.id].add(node.lineno)
            pending.extend(ast.iter_child_nodes(node))
        if written:
            shape = ast.dump(statement)
            for name, lines in written.items():
                bindings[name].extend((line, shape) for line in sorted(lines))
    return bindings


def python_definitions(
    core: Path, entries: dict[str, list[str]]
) -> tuple[dict[str, str], dict[str, dict[str, object]]]:
    """Locate consumed Python callables, their signatures, implementations and SugarCubes owners."""
    requested: dict[str, set[str]] = defaultdict(set)
    consumers: dict[str, set[str]] = defaultdict(set)
    cli_flags: set[str] = set()
    interfaces = {
        "PromptServerLike": "server",
        "PromptQueueLike": "execution",
        "ComfyExecutionModuleLike": "execution",
        "StartupFolderRegistry": "folder_paths",
        "FolderPaths": "folder_paths",
        "PreviewImageRegistry": "folder_paths",
    }
    for path, values in entries.items():
        if not path.endswith(".py"):
            continue
        imports: set[str] = set()
        attributes: set[str] = set()
        for value in values:
            if value.startswith(
                ("host directory getter ", "host model-root registry ")
            ):
                name = value.rsplit(" ", 1)[-1]
                requested["folder_paths"].add(name)
                consumers[f"folder_paths.{name}"].add(path)
            elif value.startswith("host server binding "):
                name = value.removeprefix("host server binding ")
                qualified = "PromptServer.instance" if name == "instance" else name
                requested["server"].add(qualified)
                consumers[f"server.{qualified}"].add(path)
            elif value.startswith("host node registry "):
                name = value.removeprefix("host node registry ")
                requested["nodes"].add(name)
                consumers[f"nodes.{name}"].add(path)
            elif value.startswith("host CLI setting "):
                name = value.removeprefix("host CLI setting ")
                cli_flags.add(name)
                requested["comfy.cli_args"].add(name)
                consumers[f"comfy.cli_args.{name}"].add(path)
            elif value.startswith("host import target "):
                target = value.removeprefix("host import target ")
                module, _, imported_name = target.rpartition(".")
                if module:
                    requested[module].add(imported_name)
                    consumers[target].add(path)
                requested.setdefault(target, set())
            elif value.startswith("dynamic host import "):
                imports.add(value.removeprefix("dynamic host import "))
            elif value.startswith("host import "):
                name = value.removeprefix("host import ")
                if name.startswith("from "):
                    declaration = ast.parse(name).body[0]
                    if isinstance(declaration, ast.ImportFrom) and declaration.module:
                        imports.add(declaration.module)
                        for alias in declaration.names:
                            requested[declaration.module].add(alias.name)
                            consumers[f"{declaration.module}.{alias.name}"].add(path)
                            imports.add(f"{declaration.module}.{alias.name}")
                else:
                    imports.add(name)
            elif value.startswith("host member "):
                attributes.add(value.removeprefix("host member ").split(".")[-1])
            elif value.startswith("dynamic attribute "):
                call = re.match(
                    r"""(?:getattr|hasattr|setattr)\([^,]+, ['"]([\w]+)['"]""",
                    value.removeprefix("dynamic attribute "),
                )
                if call:
                    attributes.add(call[1])
            elif value.startswith("host protocol "):
                member = re.match(r"host protocol (\w+)\.(\w+)", value)
                if member and member[1] in interfaces:
                    requested[interfaces[member[1]]].add(member[2])
                    consumers[f"{interfaces[member[1]]}.{member[2]}"].add(path)
        for module in imports:
            requested[module].update(attributes)
            for attribute in attributes:
                consumers[f"{module}.{attribute}"].add(path)
    signatures: dict[str, str] = {}
    definitions: dict[str, dict[str, object]] = {}
    for module, attributes in sorted(requested.items()):
        source = core.joinpath(*module.split(".")).with_suffix(".py")
        if not source.is_file():
            source = source.with_suffix("") / "__init__.py"
        if not source.is_file():
            continue
        signatures[module] = "module"
        tree = ast.parse(source.read_text(encoding="utf-8-sig"))

        def record(
            qualified: str, node: ast.FunctionDef | ast.AsyncFunctionDef
        ) -> None:
            """Ignore source locations and formatting when comparing executable implementations."""
            signatures[qualified] = ast.unparse(node.args)
            definitions[qualified] = {
                "file": source.relative_to(core).as_posix(),
                "line": node.lineno,
                "sha256": hashlib.sha256(ast.dump(node).encode()).hexdigest(),
                "sugarSources": sorted(consumers[f"{module}.{node.name}"]),
            }

        if module == "folder_paths":
            for name, writes in folder_registry_bindings(tree, attributes).items():
                qualified = f"{module}.{name}"
                signatures[qualified] = "module state"
                definitions[qualified] = {
                    "file": source.relative_to(core).as_posix(),
                    "line": writes[0][0],
                    "lines": [line for line, _ in writes],
                    "sha256": hashlib.sha256(
                        "\n".join(shape for _, shape in writes).encode()
                    ).hexdigest(),
                    "sugarSources": sorted(consumers[qualified]),
                }
        if module == "server":
            for name, (line, shape) in prompt_server_bindings(tree).items():
                if name in attributes:
                    qualified = f"server.{name}"
                    signatures[qualified] = shape
                    definitions[qualified] = {
                        "file": source.relative_to(core).as_posix(),
                        "line": line,
                        "sha256": hashlib.sha256(shape.encode()).hexdigest(),
                        "sugarSources": sorted(consumers[qualified]),
                    }
        if module == "comfy.cli_args":
            for cli_node in ast.walk(tree):
                if (
                    not isinstance(cli_node, ast.Call)
                    or not isinstance(cli_node.func, ast.Attribute)
                    or cli_node.func.attr != "add_argument"
                ):
                    continue
                flags = [
                    arg.value
                    for arg in cli_node.args
                    if isinstance(arg, ast.Constant)
                    and isinstance(arg.value, str)
                    and arg.value.startswith("--")
                ]
                settings = {
                    kw.arg: ast.unparse(kw.value)
                    for kw in cli_node.keywords
                    if kw.arg and kw.arg != "help"
                }
                dest = next(
                    (
                        kw.value.value
                        for kw in cli_node.keywords
                        if kw.arg == "dest"
                        and isinstance(kw.value, ast.Constant)
                        and isinstance(kw.value.value, str)
                    ),
                    None,
                )
                name = dest or (flags[0][2:].replace("-", "_") if flags else "")
                if name not in cli_flags:
                    continue
                qualified = f"{module}.{name}"
                signature = json.dumps(
                    {"options": flags, "settings": settings}, sort_keys=True
                )
                signatures[qualified] = signature
                definitions[qualified] = {
                    "file": source.relative_to(core).as_posix(),
                    "line": cli_node.lineno,
                    "sha256": hashlib.sha256(signature.encode()).hexdigest(),
                    "sugarSources": sorted(consumers[qualified]),
                }

        if module == "nodes":
            for assignment in tree.body:
                if isinstance(assignment, ast.Assign):
                    targets = assignment.targets
                elif (
                    isinstance(assignment, ast.AnnAssign)
                    and assignment.value is not None
                ):
                    targets = [assignment.target]
                else:
                    continue
                for declared in targets:
                    if (
                        isinstance(declared, ast.Name)
                        and declared.id
                        in {"NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"}
                        and declared.id in attributes
                    ):
                        qualified = f"{module}.{declared.id}"
                        signatures[qualified] = type(assignment.value).__name__
                        definitions[qualified] = {
                            "file": source.relative_to(core).as_posix(),
                            "line": assignment.lineno,
                            "sha256": hashlib.sha256(
                                ast.dump(assignment).encode()
                            ).hexdigest(),
                            "sugarSources": sorted(consumers[qualified]),
                        }

        for function in tree.body:
            if isinstance(function, ast.ClassDef) and function.name in {
                "PromptServer",
                "PromptQueue",
            }:
                for method in function.body:
                    if (
                        isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef))
                        and method.name in attributes
                    ):
                        record(f"{module}.{function.name}.{method.name}", method)
            if (
                isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef))
                and function.name in attributes
            ):
                record(f"{module}.{function.name}", function)
    return signatures, definitions


def record_dependencies(checkout: Path, python: Path, output: Path) -> None:
    """Retain upstream definitions alongside runtime evidence for source-level diagnosis."""
    entries = json.loads(
        (SUPPORT / "host-dependencies.json").read_text(encoding="utf-8")
    )
    names = {
        name
        for path, values in entries.items()
        if path.endswith((".ts", ".tsx"))
        for entry in values
        for name in frontend_names(entry)
    }
    package = subprocess.check_output(
        [
            str(python),
            "-c",
            "import importlib.util as u; print(u.find_spec('comfyui_frontend_package').submodule_search_locations[0])",
        ],
        text=True,
    ).strip()
    consumers: dict[str, set[str]] = defaultdict(set)
    anchors: set[str] = set()
    for path, values in entries.items():
        if not path.endswith((".ts", ".tsx")):
            continue
        for entry in values:
            for symbol in frontend_names(entry):
                consumers[symbol].add(path)
                if (
                    (
                        entry.startswith(
                            (
                                "host private member ",
                                "host Vue mount landmark ",
                                "host node landmark ",
                                "native component ",
                                "bundle discovery ",
                                "host selector or token ",
                            )
                        )
                        and len(symbol) >= 6
                    )
                    or entry
                    in {
                        "host link endpoint origin_id",
                        "host link endpoint target_id",
                    }
                    or (
                        entry
                        in {
                            "host node widget list widgets",
                            "host widget identity name",
                        }
                        and symbol == "addCustomWidget"
                    )
                    or (
                        entry.startswith("host node class ")
                        and symbol == "registerNodeType"
                    )
                    or entry.startswith("host settings operation ")
                    or (
                        entry == "host UI registry settings"
                        and symbol == "ComfySettingsDialog"
                    )
                ):
                    anchors.add(symbol)
    symbols, definitions = source_symbols(Path(package) / "static", names, anchors)
    signatures, core_definitions = python_definitions(checkout, entries)
    result = {
        "frontend": symbols,
        "definitions": definitions,
        "consumers": {key: sorted(paths) for key, paths in consumers.items()},
        "core": signatures,
        "coreDefinitions": core_definitions,
    }
    (output / "upstream.json").write_text(
        json.dumps(result, indent=2), encoding="utf-8"
    )
