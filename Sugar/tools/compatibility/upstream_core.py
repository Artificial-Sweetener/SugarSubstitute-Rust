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
"""Locate native Python dependencies in a particular ComfyUI checkout."""

from __future__ import annotations

import ast
import hashlib
import json
import re
from collections import defaultdict
from copy import copy
from pathlib import Path

from .upstream_routes import native_request_definitions


def prompt_server_bindings(
    tree: ast.Module,
) -> dict[str, tuple[int, str]]:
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


def constructor_resource_bindings(
    owner: str, constructor: ast.FunctionDef, requested: set[str]
) -> dict[str, tuple[int, str]]:
    """Keep each startup field's assignment, selecting branch, and local registry construction."""
    parameters = [*constructor.args.posonlyargs, *constructor.args.args]
    if not parameters:
        return {}
    receiver = parameters[0].arg
    locals_by_name: dict[str, list[str]] = defaultdict(list)
    resources: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for statement in constructor.body:
        shape = ast.unparse(statement)
        pending: list[ast.AST] = [statement]
        while pending:
            node = pending.pop()
            if isinstance(
                node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
            ):
                continue
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                targets = (
                    node.targets if isinstance(node, ast.Assign) else [node.target]
                )
                for target in targets:
                    if isinstance(target, ast.Name):
                        locals_by_name[target.id].append(shape)
                    if not (
                        isinstance(target, ast.Attribute)
                        and isinstance(target.value, ast.Name)
                        and target.value.id == receiver
                    ):
                        continue
                    key = f"{owner}.{target.attr}"
                    if key in requested:
                        origins = (
                            locals_by_name[node.value.id]
                            if isinstance(node.value, ast.Name)
                            else []
                        )
                        resources[key].append(
                            (node.lineno, "\n".join(dict.fromkeys([*origins, shape])))
                        )
            pending.extend(reversed(list(ast.iter_child_nodes(node))))
    return {
        key: (writes[0][0], "\n".join(value for _, value in writes))
        for key, writes in resources.items()
    }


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
    registry = (
        Path(__file__).resolve().parents[2]
        / "tests/comfy_contract/support/backend-protocol-receivers.json"
    )
    interfaces = {
        name: (provider["core_module"], provider["core_class"])
        for provider in json.loads(registry.read_bytes())["providers"].values()
        if provider["core_module"]
        for name in provider["protocols"]
    }
    readiness = "GET /system_stats"
    job_handlers = {
        "GET /api/jobs",
        "GET /api/jobs/{job_id}",
        "POST /api/jobs/cancel",
        "POST /api/jobs/{job_id}/cancel",
    }
    for path, values in entries.items():
        if any(
            value
            in {
                "native wire route /system_stats",
                "module, endpoint or setting /system_stats",
            }
            or value.startswith("readiness member ")
            for value in values
        ):
            requested["server"].add(readiness)
            consumers[readiness].add(path)
        if any(
            value.startswith(
                ("host queue response collection ", "native queue entry slot ")
            )
            for value in values
        ):
            for member in (
                "PromptQueue.put",
                "PromptQueue.get_current_queue",
                "PromptQueue.get_current_queue_volatile",
            ):
                requested["execution"].add(member)
                consumers[f"execution.{member}"].add(path)
        if "host job route /jobs" in values:
            requested["server"].update(job_handlers)
            for handler_key in job_handlers:
                consumers[handler_key].add(path)
        media_routes = {
            value.rsplit(" ", 1)[-1]
            for value in values
            if value.startswith(("host file view route ", "host media handler route "))
        }
        if media_routes:
            requested["server"].add("GET /view")
            consumers["GET /view"].add(path)
        if (
            "/api/view" in media_routes
            or "host mask upload interception /api/upload/mask" in values
            or "host input image upload route /api/upload/image" in values
        ):
            requested["server"].add("PromptServer.add_routes")
            consumers["server.PromptServer.add_routes"].add(path)
        if not path.endswith(".py"):
            continue
        imports: set[str] = set()
        attributes: set[str] = set()
        for value in values:
            if value.startswith("host optional queue snapshot "):
                member = "PromptQueue." + value.removeprefix(
                    "host optional queue snapshot "
                )
                requested["execution"].add(member)
                consumers[f"execution.{member}"].add(path)
            elif value.startswith("host waiting queue member "):
                field = value.removeprefix("host waiting queue member ")
                if field == "server.queue_updated":
                    requested["server"].add("PromptServer.queue_updated")
                    consumers["server.PromptServer.queue_updated"].add(path)
                else:
                    # The same heap must be written by put and consumed by get in priority order.
                    members = (
                        {"queue", "put", "get"}
                        if field == "queue"
                        else {field.split(".")[0]}
                    )
                    for member in members:
                        qualified = f"PromptQueue.{member}"
                        requested["execution"].add(qualified)
                        consumers[f"execution.{qualified}"].add(path)
            elif value.startswith(
                ("host directory getter ", "host model-root registry ")
            ):
                name = value.rsplit(" ", 1)[-1]
                requested["folder_paths"].add(name)
                consumers[f"folder_paths.{name}"].add(path)
            elif value.startswith(
                (
                    "host server resource ",
                    "host server startup hook ",
                    "host server message sender ",
                )
            ):
                field = "PromptServer." + value.rsplit(" ", 1)[-1]
                requested["server"].add(field)
                consumers[f"server.{field}"].add(path)
            elif value.startswith("host user file operation "):
                operation = value.rsplit(" ", 1)[-1]
                requested["app.user_manager"].add(operation)
                consumers[f"app.user_manager.{operation}"].add(path)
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
            elif value.startswith(("host module call ", "host module dynamic call ")):
                target = value.partition("(")[0].rsplit(" ", 1)[-1]
                module, _, name = target.rpartition(".")
                requested[module].add(name)
                consumers[target].add(path)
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
                protocol = re.match(r"host protocol (\w+)\.(\w+)", value)
                if protocol and protocol[1] in interfaces:
                    module, cls = interfaces[protocol[1]]
                    field = f"{cls}.{protocol[2]}" if cls else protocol[2]
                    requested[module].add(field)
                    consumers[f"{module}.{field}"].add(path)
        for module in imports:
            requested[module].update(attributes)
            for attribute in attributes:
                consumers[f"{module}.{attribute}"].add(path)
    schema_readers = {
        path
        for path, values in entries.items()
        if "host node schema GET_NODE_INFO_V1" in values
    }
    if schema_readers:
        for file in (core / "comfy_api").rglob("*.py"):
            if not re.search(
                r"\bdef\s+GET_NODE_INFO_V1\s*\(", file.read_text(encoding="utf-8-sig")
            ):
                continue
            module = ".".join(
                file.relative_to(core).with_suffix("").parts
            ).removesuffix(".__init__")
            requested[module].add("GET_NODE_INFO_V1")
            consumers[f"{module}.GET_NODE_INFO_V1"].update(schema_readers)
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
                "sugarSources": sorted(
                    consumers[qualified] | consumers[f"{module}.{node.name}"]
                ),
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
            server_routes = attributes.intersection(
                {readiness, "GET /view", *job_handlers}
            )
            if server_routes:
                for handler in ast.walk(tree):
                    if not isinstance(handler, (ast.AsyncFunctionDef, ast.FunctionDef)):
                        continue
                    for decorator in handler.decorator_list:
                        if (
                            isinstance(decorator, ast.Call)
                            and isinstance(decorator.func, ast.Attribute)
                            and decorator.func.attr in {"get", "post"}
                            and decorator.args
                            and isinstance(decorator.args[0], ast.Constant)
                            and isinstance(decorator.args[0].value, str)
                            and (
                                route := decorator.func.attr.upper()
                                + " "
                                + decorator.args[0].value
                            )
                            in server_routes
                        ):
                            record(route, handler)
                            definitions[route]["line"] = decorator.lineno
                            definitions[route]["sugarSources"] = sorted(
                                consumers[route]
                            )
        if module in {"server", "execution"}:
            owner = "PromptServer" if module == "server" else "PromptQueue"
            bindings = prompt_server_bindings(tree) if module == "server" else {}
            for declaration in tree.body:
                if isinstance(declaration, ast.ClassDef) and declaration.name == owner:
                    for method in declaration.body:
                        if (
                            isinstance(method, ast.FunctionDef)
                            and method.name == "__init__"
                        ):
                            bindings.update(
                                constructor_resource_bindings(owner, method, attributes)
                            )
            for name, (line, shape) in bindings.items():
                if name in attributes:
                    qualified = f"{module}.{name}"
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
            if isinstance(function, ast.ClassDef):
                for method in function.body:
                    if (
                        isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef))
                        and (
                            method.name in attributes
                            or f"{function.name}.{method.name}" in attributes
                        )
                        and (
                            f"{function.name}.{method.name}" in attributes
                            or function.name
                            in {"PromptServer", "PromptQueue", "UserManager"}
                            or (
                                module.startswith("comfy_api.")
                                and method.name == "GET_NODE_INFO_V1"
                            )
                        )
                    ):
                        record(f"{module}.{function.name}.{method.name}", method)
            if (
                isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef))
                and function.name in attributes
            ):
                record(f"{module}.{function.name}", function)
    route_signatures, route_definitions = native_request_definitions(core, entries)
    for key, evidence in route_definitions.items():
        if key in definitions:
            callers = evidence["sugarSources"]
            if isinstance(callers, list):
                evidence["sugarSources"] = sorted(consumers[key].union(callers))
        definitions[key] = evidence
        signatures[key] = route_signatures[key]
    return signatures, definitions
