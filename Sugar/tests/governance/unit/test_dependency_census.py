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
"""Prove the dependency census names each kind of omission on a disposable repository."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from tools.compatibility.census import build_report, compare_reports
from tools.compatibility.census_scope import (
    REVIEWS,
    Membership,
    declared_roles,
    gitlink_records,
    load_declarations,
)
from tools.compatibility.census_web import is_type_only_source

DECLARATIONS = """
[[role]]
name = "everything"
kind = "fixture"
review = "census"
paths = ["**"]
extensions = [".dic", ".gitattributes", ".js", ".json", ".png", ".rs", ".svg", ".toml", ".ts"]

[commands]
review = "census"
sources = ["Sugar/frontend/Commands.ts"]

[[worker]]
loader = "Sugar/frontend/Spell.ts"
script = "./SpellWorker.js"
source = "Sugar/frontend/SpellWorker.ts"
deployed = "Sugar/web/SpellWorker.js"
review = "shipped-form"

[[resource]]
deployed = "Sugar/web/dict/en.dic"
source = "Sugar/frontend/static/dict/en.dic"
consumer = "Sugar/frontend/Spell.ts"
literal = "./dict/en.dic"
first_use = "Sugar/frontend/SpellWorker.ts"
first_use_expression = "bytes(files.dic)"
review = "shipped-form"
"""

SUPPORT = "Sugar/tests/comfy_contract/support/"
REPOSITORY = {
    ".gitattributes": "* text=auto eol=lf\n",
    SUPPORT
    + "host-ownership.toml": (
        '[[interaction]]\nname = "toolbar"\nowner = "frontend/Owner.ts"\n'
        'dependencies = ["toolbar"]\nfixtures = []\n'
    ),
    SUPPORT + "host-dependencies.json": '{"frontend/Owner.ts": ["toolbar"]}\n',
    SUPPORT + "source-scope.json": '["frontend/Caller.ts", "frontend/Owner.ts"]\n',
    SUPPORT
    + "host-contracts.toml": (
        '[[contract]]\nid = "toolbar-contract"\nowners = ["frontend/Owner.ts"]\n'
        'evidence = { kind = "assertion" }\n'
        'registered_commands = ["SugarCubes.Run"]\n'
    ),
    "Sugar/frontend/Owner.ts": "export const owner = 1;\n",
    "Sugar/frontend/Caller.ts": "import { owner } from './Owner.js';\nexport const caller = owner;\n",
    "Sugar/frontend/Commands.ts": "register('SugarCubes.Run');\n",
    "Sugar/frontend/Types.ts": (
        "import type { Owner } from './Owner.js';\n"
        "export type Shape =\n  | { kind: 'a' }\n  | { kind: 'b' };\n"
        "export interface Holder {\n  owner: Owner;\n  run(): void;\n}\n"
    ),
    "Sugar/frontend/Spell.ts": (
        "const files = { dic: './dict/en.dic' };\n"
        "new Worker(new URL('./SpellWorker.js', import.meta.url));\n"
    ),
    "Sugar/frontend/SpellWorker.ts": "read(bytes(files.dic));\n",
    "Sugar/frontend/static/dict/en.dic": "word\n",
    "Sugar/web/Owner.js": "export const owner = 1;\n",
    "Sugar/web/Caller.js": (
        "import { owner } from './Owner.js';\nimport './chunk-AB12.js';\n"
        "export const caller = owner;\n"
    ),
    "Sugar/web/chunk-AB12.js": "export const shared = 1;\n",
    "Sugar/web/Commands.js": "register('SugarCubes.Run');\n",
    "Sugar/web/Types.js": "export {};\n",
    "Sugar/web/Spell.js": "new Worker(new URL('./SpellWorker.js', import.meta.url));\n",
    "Sugar/web/SpellWorker.js": "read(bytes(files.dic));\n",
    "Sugar/web/dict/en.dic": "word\n",
    "Substitute/crates/app/src/bridge.rs": 'const BRIDGE: &str = include_str!("bridge.js");\n',
    "Substitute/crates/app/src/bridge.js": "window.bridge = {};\n",
    "Substitute/governance/infrastructure/comfy_wire.toml": (
        '[[page_scripts]]\npath = "crates/app/src/bridge.js"\n'
        'embedder = "crates/app/src/bridge.rs"\nreaches = []\n'
    ),
}


def _git(root: Path, *arguments: str) -> None:
    """Run one Git command in the disposable repository."""
    subprocess.run(["git", *arguments], cwd=root, check=True, capture_output=True)


@pytest.fixture
def repository(tmp_path: Path) -> Path:
    """Stage a small repository whose census has no discrepancy."""
    root = tmp_path / "repository"
    for path, text in REPOSITORY.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_bytes(text.encode())
    _git(root, "init", "--quiet")
    _git(root, "config", "core.autocrlf", "false")
    _git(root, "add", ".")
    return root


@pytest.fixture
def declarations(tmp_path: Path) -> Path:
    """Write the reviewed declarations outside the measured repository."""
    path = tmp_path / "dependency-census.toml"
    path.write_text(DECLARATIONS, encoding="utf-8")
    return path


def _kinds(root: Path, declarations: Path) -> set[tuple[str, str]]:
    """Return each discrepancy as its kind and path."""
    diagnostics = build_report(root, declarations)["diagnostics"]
    assert isinstance(diagnostics, list)
    return {(str(d["kind"]), str(d["path"])) for d in diagnostics}


def _write(root: Path, path: str, text: str) -> None:
    """Change one file in the disposable worktree."""
    (root / path).parent.mkdir(parents=True, exist_ok=True)
    (root / path).write_bytes(text.encode())


def test_complete_repository_has_no_discrepancy_and_accepts_its_empty_module(
    repository: Path, declarations: Path
) -> None:
    """Accept a type-only module that compiles to ``export {}`` and report nothing else."""
    report = build_report(repository, declarations)

    assert report["diagnostics"] == []
    deployed = report["deployed"]
    assert isinstance(deployed, dict)
    assert deployed["files"]["Sugar/web/Types.js"]["empty"] == "type-only emission"
    assert deployed["files"]["Sugar/web/chunk-AB12.js"]["producer"] == "bundle chunk"


def test_rebuilding_an_unchanged_checkout_gives_the_same_report(
    repository: Path, declarations: Path
) -> None:
    """Measure identical inputs to identical output, so any later delta is a real change."""
    assert build_report(repository, declarations) == build_report(
        repository, declarations
    )


def test_missing_chunk_is_reported_at_its_import(
    repository: Path, declarations: Path
) -> None:
    """Name the importing line when a shared chunk is absent from Git."""
    (repository / "Sugar/web/chunk-AB12.js").unlink()

    assert ("missing deployed module", "Sugar/web/Caller.js:2") in _kinds(
        repository, declarations
    )


def test_unreferenced_chunk_is_reported_as_orphan(
    repository: Path, declarations: Path
) -> None:
    """Flag a shared chunk that no deployed module imports."""
    _write(repository, "Sugar/web/chunk-ZZ99.js", "export const lost = 1;\n")

    assert ("orphan bundle chunk", "Sugar/web/chunk-ZZ99.js") in _kinds(
        repository, declarations
    )


def test_unexpected_deployed_file_is_reported(
    repository: Path, declarations: Path
) -> None:
    """Flag a deployed file that no source, bundle or derivation produces."""
    _write(repository, "Sugar/web/Stray.js", "export const stray = 1;\n")

    assert ("unexpected deployed file", "Sugar/web/Stray.js") in _kinds(
        repository, declarations
    )


def test_empty_output_from_executable_source_is_reported(
    repository: Path, declarations: Path
) -> None:
    """Refuse an empty module whose source has executable statements."""
    _write(repository, "Sugar/frontend/Types.ts", "export const value = 1;\n")

    assert ("empty deployed module", "Sugar/web/Types.js") in _kinds(
        repository, declarations
    )


def test_new_file_kind_is_reported_against_its_role(
    repository: Path, declarations: Path
) -> None:
    """Make a new kind of input visible before anyone declares its producer and consumer."""
    _write(repository, "Sugar/frontend/model.wasm", "\0asm")

    assert ("unexpected file kind", "Sugar/frontend/model.wasm") in _kinds(
        repository, declarations
    )


def test_injected_scripts_are_matched_in_both_directions(
    repository: Path, declarations: Path
) -> None:
    """Report an embedded page script nobody declared and a declared one no longer embedded."""
    _write(
        repository,
        "Substitute/crates/app/src/bridge.rs",
        'const EXTRA: &str = include_str!("extra.js");\n',
    )
    _write(repository, "Substitute/crates/app/src/extra.js", "window.extra = 1;\n")
    _write(
        repository,
        "Substitute/crates/app/src/bridge/tests.rs",
        'const FIXTURE: &str = r#"include_str!("fixture.js")"#;\n',
    )

    kinds = _kinds(repository, declarations)

    assert (
        "undeclared injected script",
        "Substitute/crates/app/src/bridge.rs:1",
    ) in kinds
    assert ("missing injected script", "Substitute/crates/app/src/bridge.js") in kinds
    assert not any("tests.rs" in path for _, path in kinds)


def test_undeclared_worker_is_reported_at_its_construction(
    repository: Path, declarations: Path
) -> None:
    """Flag a dedicated worker started outside the declared worker loaders."""
    _write(repository, "Sugar/frontend/Other.ts", "\nnew Worker('./Other.js');\n")

    assert ("undeclared worker", "Sugar/frontend/Other.ts:2") in _kinds(
        repository, declarations
    )


def test_deleting_a_census_input_breaks_its_resource_chain(
    repository: Path, declarations: Path
) -> None:
    """Show that removing one deployed dictionary is a visible discrepancy."""
    (repository / "Sugar/web/dict/en.dic").unlink()

    assert ("broken resource chain", "Sugar/web/dict/en.dic") in _kinds(
        repository, declarations
    )


def test_removed_interaction_owner_is_reported(
    repository: Path, declarations: Path
) -> None:
    """Flag a registered interaction whose owning module left the repository."""
    (repository / "Sugar/frontend/Owner.ts").unlink()

    assert ("removed owner link", "Sugar/frontend/Owner.ts") in _kinds(
        repository, declarations
    )


def test_commands_and_contract_assignments_are_matched_in_both_directions(
    repository: Path, declarations: Path
) -> None:
    """Report a registered command without a contract and an assignment nobody registers."""
    _write(repository, "Sugar/frontend/Commands.ts", "register('SugarCubes.Other');\n")

    kinds = _kinds(repository, declarations)

    assert ("unassigned command", "Sugar/frontend/Commands.ts:1") in kinds
    assert ("assigned command not registered", "toolbar-contract") in kinds


def test_assets_carry_their_disposition_and_evidence(
    repository: Path, declarations: Path
) -> None:
    """Keep a declared runtime input apart from assets reached through computed names."""
    _write(repository, "Sugar/frontend/static/icons/save.svg", "<svg/>")
    _write(repository, "Sugar/frontend/static/orb/base.png", "png")
    _write(repository, "Sugar/web/icons/save.svg", "<svg/>")
    _write(repository, "Sugar/web/orb/base.png", "png")
    _write(
        repository,
        "Sugar/web/Spell.js",
        "new URL(`./icons/${name}.svg`, import.meta.url);\nconst orb = '../orb/base.png';\n",
    )

    report = build_report(repository, declarations)

    deployed = report["deployed"]
    assert isinstance(deployed, dict)
    files = deployed["files"]
    assert files["Sugar/web/dict/en.dic"]["use"] == "runtime resource"
    assert files["Sugar/web/icons/save.svg"]["leads"] == [
        "Sugar/web/Spell.js:1 computed URL"
    ]
    assert files["Sugar/web/orb/base.png"]["leads"] == [
        "Sugar/web/Spell.js:2 path literal"
    ]
    assert report["diagnostics"] == []


def test_asset_nothing_names_is_reported(repository: Path, declarations: Path) -> None:
    """Flag a deployed asset that no script requests, computes or names."""
    _write(repository, "Sugar/frontend/static/icons/lost.svg", "<svg/>")
    _write(repository, "Sugar/web/icons/lost.svg", "<svg/>")

    assert ("unreferenced deployed asset", "Sugar/web/icons/lost.svg") in _kinds(
        repository, declarations
    )


def test_computed_imports_are_matched_in_both_directions(
    repository: Path, declarations: Path
) -> None:
    """Report a runtime-computed import nobody reviewed and a reviewed one that vanished."""
    _write(
        repository,
        "Sugar/web/Caller.js",
        "import { owner } from './Owner.js';\nimport './chunk-AB12.js';\n"
        "export const load = (url) => import(url);\nloader.import(owner);\n"
        "class Service {\n  async import(workflow) {\n    return workflow;\n  }\n}\n",
    )
    declarations.write_text(
        DECLARATIONS
        + '\n[[computed_import]]\ndeployed = "Sugar/web/Owner.js"\nreview = "shipped-form"\n',
        encoding="utf-8",
    )

    report = build_report(repository, declarations)

    diagnostics = report["diagnostics"]
    assert isinstance(diagnostics, list)
    assert [(d["kind"], d["path"]) for d in diagnostics] == [
        ("missing computed import", "Sugar/web/Owner.js"),
        ("undeclared computed import", "Sugar/web/Caller.js:3"),
    ]


def test_undeclared_and_missing_gitlinks_are_reported() -> None:
    """Give every pinned submodule a declaration and every declaration a submodule."""
    membership = Membership({}, {}, {}, {"vendor/new": "a" * 40}, frozenset())

    _, problems = gitlink_records(
        membership,
        {"gitlink": [{"path": "vendor/old", "review": "substitute-governance"}]},
    )

    assert [(p.kind, p.path) for p in problems] == [
        ("undeclared gitlink", "vendor/new"),
        ("missing gitlink", "vendor/old"),
    ]


def test_comparison_explains_moves_encoding_and_content_changes(
    repository: Path, declarations: Path
) -> None:
    """Explain each difference both ways instead of counting paths."""
    before = build_report(repository, declarations)
    (repository / "Sugar/web/dict/en.dic").rename(
        repository / "Sugar/web/dict/en_US.dic"
    )
    _write(repository, "Sugar/frontend/Owner.ts", "export const owner = 1;\r\n")
    _write(repository, "Sugar/frontend/Commands.ts", "register('SugarCubes.Run'); \n")
    _write(repository, "Sugar/frontend/Added.ts", "export const added = 1;\n")
    (repository / "Sugar/web/Commands.js").unlink()

    comparison = compare_reports(before, build_report(repository, declarations))

    assert comparison["moved"] == {"Sugar/web/dict/en.dic": "Sugar/web/dict/en_US.dic"}
    assert comparison["encoding_only"] == ["Sugar/frontend/Owner.ts"]
    assert comparison["changed"] == ["Sugar/frontend/Commands.ts"]
    assert comparison["added"] == ["Sugar/frontend/Added.ts"]
    assert comparison["removed"] == ["Sugar/web/Commands.js"]
    assert comparison["duplicate_content"] == 3


@pytest.mark.parametrize(
    ("source", "type_only"),
    [
        ("import type { A } from './a.js';\nexport type B = A;\n", True),
        ("export interface A {\n  run(): void;\n}\ninterface B {\n  a: A;\n}\n", True),
        ("export type U =\n  | { a: '}' }\n  | { b: 1 };\n", True),
        ("declare const host: unknown;\nexport {};\n", True),
        ("export type A = 1;\nexport const b = 2;\n", False),
        ("export enum Mode {\n  A,\n}\n", False),
        ("import { a } from './a.js';\nexport type B = typeof a;\n", False),
    ],
)
def test_type_only_sources_are_told_from_executable_ones(
    source: str, type_only: bool
) -> None:
    """Accept only declarations TypeScript erases, so an empty module is never mistaken."""
    assert is_type_only_source(source) is type_only


def test_a_declaration_names_a_check_that_exists() -> None:
    """A role, submodule or table reviewed by nothing that runs is refused by name."""
    role = {"name": "docs", "kind": "fixture", "paths": ["**"], "extensions": [".md"]}
    with pytest.raises(ValueError, match="role docs names unknown review 'P6'"):
        declared_roles({"role": [{**role, "review": "P6"}]})
    assert declared_roles({"role": [{**role, "review": "census"}]})[0].review in REVIEWS
    with pytest.raises(ValueError, match="gitlink vendor/old names unknown review"):
        gitlink_records(
            Membership({}, {}, {}, {}, frozenset()),
            {"gitlink": [{"path": "vendor/old", "review": "later"}]},
        )


def test_every_committed_declaration_names_a_known_check() -> None:
    """The register itself holds no review label outside the known checks."""
    register = (
        Path(__file__).parents[2] / "comfy_contract/support/dependency-census.toml"
    )
    declarations = load_declarations(register)
    labels = {role.review for role in declared_roles(declarations)}
    for table in ("gitlink", "worker", "resource", "computed_import"):
        entries = declarations.get(table, [])
        assert isinstance(entries, list)
        labels.update(str(entry["review"]) for entry in entries)
    commands = declarations["commands"]
    assert isinstance(commands, dict)
    labels.add(str(commands["review"]))
    assert labels <= set(REVIEWS)
