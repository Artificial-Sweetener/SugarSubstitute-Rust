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
"""Check a built registry archive against the files the pack declares it ships.

Run ``python -m tools.compatibility.shipped_form --archive <zip>`` from the component. The release
runs it on the archive it has just built, so an archive that lacks a file ComfyUI loads, differs
from what Git distributes, or carries a file no census role classifies stops the release before
its commit and before anything is published. The pack is read as bytes and syntax only; nothing
in it is imported.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import subprocess
import tomllib
import zipfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from tools.compatibility.census_scope import (
    Role,
    assign_roles,
    declared_roles,
    load_declarations,
)

SUGAR = Path(__file__).resolve().parents[2]
# The component folder as the census roles name it, whatever folder the pack is installed under.
COMPONENT = "Sugar"
DECLARATIONS = SUGAR / "tests" / "comfy_contract" / "support" / "dependency-census.toml"
# Census tables whose entries name a file the build deploys into the pack.
DEPLOYED_TABLES = ("worker", "resource", "derived", "computed_import")
WEB_DIRECTORY = "WEB_DIRECTORY"


@dataclass(frozen=True)
class ShippedForm:
    """The files a built archive must hold, each with the reason, and the roles that classify it."""

    component: str
    required: Mapping[str, str]
    roles: tuple[Role, ...]


def declared_form(declarations: Mapping[str, object], component: str) -> ShippedForm:
    """Read the archive's required files from the census declarations.

    Raises:
        ValueError: The ``[archive]`` table is missing, empty or holds a field this check
            does not read.
    """
    archive = declarations.get("archive")
    if not isinstance(archive, dict) or set(archive) != {"loader"}:
        raise ValueError(
            "dependency-census.toml: [archive] must hold exactly the loader file list"
        )
    loader = archive["loader"]
    if not isinstance(loader, list) or not loader:
        raise ValueError("dependency-census.toml: [archive] loader names no file")
    required = {
        str(name): "ComfyUI's loader or installer reads it by name" for name in loader
    }
    prefix = f"{component}/"
    for table in DEPLOYED_TABLES:
        entries = declarations.get(table, [])
        for entry in entries if isinstance(entries, list) else []:
            deployed = str(entry.get("deployed", "")) if isinstance(entry, dict) else ""
            if deployed.startswith(prefix):
                required.setdefault(
                    deployed.removeprefix(prefix), f"a declared [[{table}]] deploys it"
                )
    return ShippedForm(component, required, declared_roles(declarations))


def web_directory(entry_source: str) -> str | None:
    """Read the directory the pack tells ComfyUI to serve, from the entry module's syntax."""
    for statement in ast.parse(entry_source).body:
        if (
            isinstance(statement, ast.Assign)
            and any(
                isinstance(target, ast.Name) and target.id == WEB_DIRECTORY
                for target in statement.targets
            )
            and isinstance(statement.value, ast.Constant)
            and isinstance(statement.value.value, str)
        ):
            return statement.value.value.strip("/")
    return None


def archive_findings(
    members: Mapping[str, str],
    distributed: Mapping[str, str | None],
    form: ShippedForm,
    served: str | None,
) -> list[str]:
    """Compare an archive's files with the required, distributed and classified files.

    Args:
        members: Digest of each file in the archive, by its path from the archive root.
        distributed: Digest of each file Git distributes from the pack folder, or None for a
            tracked file that is absent from the checkout.
        form: The declared required files and census roles.
        served: The directory the pack's entry module names for ComfyUI to serve, or None when
            the entry module does not name one as a string.
    """
    findings = [
        f"{name}: the archive lacks this file; {why}."
        for name, why in sorted(form.required.items())
        if name not in members
    ]
    findings.extend(
        f"{name}: Git distributes this pack file and the archive lacks it."
        for name in sorted(set(distributed) - set(members) - set(form.required))
    )
    findings.extend(
        f"{name}: the archive holds this file, which is neither tracked in the pack "
        "folder nor under a declared include."
        for name in sorted(set(members) - set(distributed))
    )
    findings.extend(
        f"{name}: the archive's bytes differ from the pack's file."
        for name in sorted(set(members) & set(distributed))
        if members[name] != distributed[name]
    )
    prefix = f"{form.component}/"
    _, unclassified = assign_roles((prefix + name for name in members), form.roles)
    findings.extend(
        f"{problem.path.removeprefix(prefix)}: {problem.kind}. {problem.detail}"
        for problem in unclassified
    )
    if "__init__.py" not in members:
        return findings
    if served is None:
        findings.append(
            f"__init__.py: {WEB_DIRECTORY} is not assigned a string, so the directory "
            "ComfyUI serves cannot be read without importing the pack."
        )
    elif not any(
        name.startswith(f"{served}/") and name.endswith(".js") for name in members
    ):
        findings.append(
            f"__init__.py: {WEB_DIRECTORY} names {served!r} and the archive holds no "
            "script under it."
        )
    return findings


def _digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def archive_members(archive: Path) -> tuple[dict[str, str], str | None]:
    """Digest every file of an archive and read the directory its entry module serves."""
    with zipfile.ZipFile(archive) as opened:
        members = {
            info.filename: _digest(opened.read(info))
            for info in opened.infolist()
            if not info.is_dir()
        }
        served = (
            web_directory(opened.read("__init__.py").decode("utf-8"))
            if "__init__.py" in members
            else None
        )
    return members, served


def distributed_files(pack: Path) -> dict[str, str | None]:
    """Digest the files Git tracks in the pack folder and those under its declared includes."""
    listed = subprocess.check_output(
        ["git", "-C", str(pack), "-c", "core.quotePath=false", "ls-files", "-z"],
        encoding="utf-8",
    )
    names = {name for name in listed.split("\0") if name}
    project = tomllib.loads((pack / "pyproject.toml").read_text(encoding="utf-8"))
    for include in project.get("tool", {}).get("comfy", {}).get("includes", []):
        target = pack / str(include).lstrip("/")
        included = [target] if target.is_file() else target.rglob("*")
        names.update(
            path.relative_to(pack).as_posix() for path in included if path.is_file()
        )
    return {
        name: _digest((pack / name).read_bytes()) if (pack / name).is_file() else None
        for name in names
    }


def main(arguments: Sequence[str] | None = None) -> int:
    """Report every difference between a built archive and the pack's declared shipped form."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--pack", type=Path, default=SUGAR)
    options = parser.parse_args(arguments)
    pack = options.pack.resolve()
    form = declared_form(
        load_declarations(pack / DECLARATIONS.relative_to(SUGAR)), COMPONENT
    )
    members, served = archive_members(options.archive)
    findings = archive_findings(members, distributed_files(pack), form, served)
    for finding in findings:
        print(finding)
    print(
        f"{len(members)} archive files, {len(form.required)} required, "
        f"{len(findings)} differences"
    )
    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main())
