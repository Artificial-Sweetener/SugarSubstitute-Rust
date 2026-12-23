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
"""Prove a built archive is refused when it differs from the pack's declared shipped form.

A missing loader file, a missing deployed asset, a file Git does not distribute, changed bytes,
an unclassified file and an unreadable or empty web directory each fail on their own.
"""

from __future__ import annotations

import os
import subprocess
import tomllib
import zipfile
from pathlib import Path

import pytest

from tools.compatibility.shipped_form import (
    ShippedForm,
    archive_findings,
    declared_form,
    main,
    web_directory,
)

CENSUS = """\
[[role]]
name = "deployed-web"
kind = "deployed output"
review = "P6"
paths = ["Sugar/web/**"]
extensions = [".js", ".wasm"]

[[role]]
name = "python-pack"
kind = "runtime source"
review = "P9"
paths = ["Sugar/sugarcubes/**", "Sugar/__init__.py"]
extensions = [".py"]

[[role]]
name = "tests"
kind = "evidence"
review = "P3"
paths = ["Sugar/tests/**"]
extensions = [".toml"]

[[role]]
name = "package"
kind = "configuration"
review = "P1"
paths = ["Sugar/*"]
extensions = [".toml"]

[[worker]]
loader = "Sugar/frontend/Search.ts"
script = "./SearchWorker.js"
source = "Sugar/frontend/SearchWorker.ts"
deployed = "Sugar/web/SearchWorker.js"
review = "P6"

[[resource]]
deployed = "Sugar/web/spell.wasm"
source = "Sugar/frontend/static/spell.wasm"
review = "P6"

[[injected]]
script = "Substitute/bridge.js"
embedder = "Substitute/bridge.rs"
review = "P10"

[archive]
loader = ["__init__.py", "pyproject.toml"]
"""
PYPROJECT = '[project]\nname = "sugarcubes"\n\n[tool.comfy]\nincludes = []\n'
FILES = {
    "__init__.py": 'WEB_DIRECTORY = "web"\n',
    "pyproject.toml": PYPROJECT,
    "sugarcubes/nodes.py": "NODES = {}\n",
    "web/entry.js": "export {};\n",
    "web/SearchWorker.js": "export {};\n",
    "web/spell.wasm": "wasm",
    "tests/comfy_contract/support/dependency-census.toml": CENSUS,
}


def form() -> ShippedForm:
    return declared_form(tomllib.loads(CENSUS), "Sugar")


def digests(files: dict[str, str]) -> dict[str, str]:
    return {name: f"digest of {content}" for name, content in files.items()}


SHIPPED = {name: content for name, content in FILES.items() if "tests/" not in name}


def test_required_files_are_the_loader_files_and_every_deployed_declaration() -> None:
    assert form().required == {
        "__init__.py": "ComfyUI's loader or installer reads it by name",
        "pyproject.toml": "ComfyUI's loader or installer reads it by name",
        "web/SearchWorker.js": "a declared [[worker]] deploys it",
        "web/spell.wasm": "a declared [[resource]] deploys it",
    }


def test_archive_equal_to_the_distributed_pack_has_no_finding() -> None:
    assert archive_findings(digests(SHIPPED), digests(SHIPPED), form(), "web") == []


@pytest.mark.parametrize(
    ("missing", "reason"),
    [
        ("pyproject.toml", "ComfyUI's loader or installer reads it by name"),
        ("web/SearchWorker.js", "a declared [[worker]] deploys it"),
        ("web/spell.wasm", "a declared [[resource]] deploys it"),
    ],
)
def test_missing_required_file_fails_alone_with_its_reason(
    missing: str, reason: str
) -> None:
    built = {name: text for name, text in SHIPPED.items() if name != missing}
    assert archive_findings(digests(built), digests(SHIPPED), form(), "web") == [
        f"{missing}: the archive lacks this file; {reason}."
    ]


def test_required_file_absent_from_the_pack_too_is_still_reported() -> None:
    built = {name: text for name, text in SHIPPED.items() if name != "web/spell.wasm"}
    assert archive_findings(digests(built), digests(built), form(), "web") == [
        "web/spell.wasm: the archive lacks this file; a declared [[resource]] deploys it."
    ]


def test_tracked_file_the_archive_lacks_is_reported() -> None:
    built = {
        name: text for name, text in SHIPPED.items() if name != "sugarcubes/nodes.py"
    }
    assert archive_findings(digests(built), digests(SHIPPED), form(), "web") == [
        "sugarcubes/nodes.py: Git distributes this pack file and the archive lacks it."
    ]


def test_tracked_file_absent_from_the_checkout_is_reported() -> None:
    built = {
        name: text for name, text in SHIPPED.items() if name != "sugarcubes/nodes.py"
    }
    distributed: dict[str, str | None] = {
        **digests(SHIPPED),
        "sugarcubes/nodes.py": None,
    }
    assert archive_findings(digests(built), distributed, form(), "web") == [
        "sugarcubes/nodes.py: Git distributes this pack file and the archive lacks it."
    ]


def test_file_git_does_not_distribute_is_reported() -> None:
    built = {**SHIPPED, "sugarcubes/secret.py": "TOKEN = 1\n"}
    assert archive_findings(digests(built), digests(SHIPPED), form(), "web") == [
        "sugarcubes/secret.py: the archive holds this file, which is neither tracked in "
        "the pack folder nor under a declared include."
    ]


def test_changed_bytes_are_reported() -> None:
    built = {**SHIPPED, "sugarcubes/nodes.py": "NODES = None\n"}
    assert archive_findings(digests(built), digests(SHIPPED), form(), "web") == [
        "sugarcubes/nodes.py: the archive's bytes differ from the pack's file."
    ]


def test_file_outside_every_role_is_reported() -> None:
    built = {**SHIPPED, "integrations/newhost/plugin.py": "PLUGIN = 1\n"}
    assert archive_findings(digests(built), digests(built), form(), "web") == [
        "integrations/newhost/plugin.py: unassigned path. No census role covers this "
        "file. Declare its role and review phase."
    ]


def test_file_kind_its_role_does_not_hold_is_reported() -> None:
    built = {**SHIPPED, "sugarcubes/native.pyd": "binary"}
    findings = archive_findings(digests(built), digests(built), form(), "web")
    assert len(findings) == 1
    assert findings[0].startswith(
        "sugarcubes/native.pyd: unexpected file kind. Role python-pack does not hold "
        "'.pyd' files."
    )


def test_web_directory_that_is_not_a_string_is_reported() -> None:
    assert archive_findings(digests(SHIPPED), digests(SHIPPED), form(), None) == [
        "__init__.py: WEB_DIRECTORY is not assigned a string, so the directory ComfyUI "
        "serves cannot be read without importing the pack."
    ]


def test_web_directory_without_a_script_is_reported() -> None:
    assert archive_findings(digests(SHIPPED), digests(SHIPPED), form(), "site") == [
        "__init__.py: WEB_DIRECTORY names 'site' and the archive holds no script "
        "under it."
    ]


def test_web_directory_is_read_from_syntax() -> None:
    assert web_directory('NAME = "x"\nWEB_DIRECTORY = "./web/"\n') == "./web"
    assert web_directory("WEB_DIRECTORY = folder()\n") is None
    assert web_directory('raise RuntimeError("never imported")\n') is None


@pytest.mark.parametrize(
    "table",
    ["", "[archive]\nloader = []\n", '[archive]\nloader = ["a"]\nextra = 1\n'],
)
def test_declarations_without_a_usable_archive_table_are_refused(table: str) -> None:
    declarations = tomllib.loads(CENSUS.split("[archive]")[0] + table)
    with pytest.raises(ValueError, match=r"dependency-census\.toml: \[archive\]"):
        declared_form(declarations, "Sugar")


def git(folder: Path, *arguments: str) -> None:
    identity = {
        "GIT_AUTHOR_NAME": "Shipped Form Test",
        "GIT_AUTHOR_EMAIL": "shipped-form@example.invalid",
        "GIT_COMMITTER_NAME": "Shipped Form Test",
        "GIT_COMMITTER_EMAIL": "shipped-form@example.invalid",
    }
    subprocess.run(
        ["git", *arguments],
        cwd=folder,
        check=True,
        capture_output=True,
        env={**os.environ, **identity},
    )


def build(pack: Path, archive: Path, leave_out: str = "") -> None:
    with zipfile.ZipFile(archive, "w") as opened:
        for name in FILES:
            if name != leave_out:
                opened.write(pack / name, name)


def test_command_passes_a_true_archive_and_names_what_a_short_one_lacks(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    pack = tmp_path / "monorepo" / "Sugar"
    for name, content in FILES.items():
        target = pack / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content.encode())
    (pack.parent / ".gitignore").write_text("scratch.txt\n", encoding="utf-8")
    (pack / "scratch.txt").write_text("untracked\n", encoding="utf-8")
    git(pack.parent, "init", "--quiet")
    git(pack.parent, "add", "--all")
    git(pack.parent, "commit", "--quiet", "-m", "fixture")

    whole = tmp_path / "whole.zip"
    build(pack, whole)
    assert main(["--archive", str(whole), "--pack", str(pack)]) == 0
    assert capsys.readouterr().out == "7 archive files, 4 required, 0 differences\n"

    short = tmp_path / "short.zip"
    build(pack, short, leave_out="web/spell.wasm")
    assert main(["--archive", str(short), "--pack", str(pack)]) == 1
    assert capsys.readouterr().out == (
        "web/spell.wasm: the archive lacks this file; a declared [[resource]] deploys "
        "it.\n6 archive files, 4 required, 1 differences\n"
    )
