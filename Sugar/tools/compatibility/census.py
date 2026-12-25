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
"""Census every Git-visible file, its role, producer and consumers, and report what is unaccounted.

The census is read-only: it writes only the report named by ``--output``. It is not part of a
quality gate or test selection. Compare two reports with ``--compare`` to explain every change
between them, including moves, encoding-only rewrites and duplicate content.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from collections import Counter, defaultdict
from collections.abc import Mapping
from dataclasses import asdict
from pathlib import Path

from tools.compatibility.census_contexts import (
    injected_scripts,
    resource_inputs,
    worker_contexts,
)
from tools.compatibility.census_operations import command_records, interaction_records
from tools.compatibility.census_scope import (
    REVIEWS,
    Diagnostic,
    Membership,
    assign_roles,
    declared_roles,
    gitlink_records,
    load_declarations,
    repository_membership,
)
from tools.compatibility.census_web import deployed_census

SUGAR = Path(__file__).resolve().parents[2]
DECLARATIONS = SUGAR / "tests" / "comfy_contract" / "support" / "dependency-census.toml"


def _inputs(
    root: Path, membership: Membership, declarations: Path
) -> dict[str, object]:
    """Identify exactly which checkout state and declarations this census measured."""

    def digest(mapping: Mapping[str, str]) -> str:
        hasher = hashlib.sha256()
        for path, value in sorted(mapping.items()):
            hasher.update(f"{path}\0{value}\n".encode())
        return hasher.hexdigest()

    # An unborn branch has no HEAD yet; its census still measures the index and worktree.
    head = subprocess.run(
        ["git", "-C", str(root), "rev-parse", "--verify", "--quiet", "HEAD"],
        encoding="utf-8",
        capture_output=True,
        check=False,
    ).stdout.strip()
    return {
        "head": head or None,
        "staged": digest(membership.staged),
        "worktree": digest(membership.blobs),
        "bytes": digest(membership.files),
        "declarations": hashlib.sha256(declarations.read_bytes()).hexdigest(),
        "files": len(membership.files),
        "untracked": sorted(membership.untracked),
        "unstaged": sorted(
            path
            for path, blob in membership.blobs.items()
            if path in membership.staged and membership.staged[path] != blob
        ),
        "gitlinks": dict(membership.gitlinks),
    }


def build_report(
    root: Path, declarations_path: Path = DECLARATIONS
) -> dict[str, object]:
    """Measure the checkout at ``root`` against the reviewed census declarations."""
    declarations = load_declarations(declarations_path)
    membership = repository_membership(root)
    roles, problems = assign_roles(membership.files, declared_roles(declarations))
    gitlinks, gitlink_problems = gitlink_records(membership, declarations)
    deployed, web_problems = deployed_census(root, membership, declarations)
    workers, worker_problems = worker_contexts(root, membership, declarations)
    injected, injected_problems = injected_scripts(root, membership)
    resources, resource_problems = resource_inputs(root, membership, declarations)
    commands, command_problems = command_records(root, membership, declarations)
    interactions, sources, owner_problems = interaction_records(
        root / "Sugar", membership
    )
    diagnostics: list[Diagnostic] = [
        *problems,
        *gitlink_problems,
        *web_problems,
        *worker_problems,
        *injected_problems,
        *resource_problems,
        *command_problems,
        *owner_problems,
    ]
    files = {
        path: {
            "role": role.name,
            "review": role.review,
            "sha256": membership.files[path],
            "blob": membership.blobs[path],
        }
        for path, role in roles.items()
    }
    uncovered = {
        path: files[path]["review"]
        for path, evidence in sources.items()
        if isinstance(evidence, dict) and evidence["uncovered"] and path in files
    }
    return {
        "inputs": _inputs(root, membership, declarations_path),
        "roles": dict(Counter(role.name for role in roles.values())),
        "gitlinks": gitlinks,
        "files": files,
        "deployed": deployed,
        "contexts": {"workers": workers, "injected": injected, "resources": resources},
        "operations": {
            "interactions": interactions,
            "commands": commands,
            "sources": sources,
            "uncovered": uncovered,
        },
        "diagnostics": [
            asdict(d) for d in sorted(diagnostics, key=lambda d: (d.kind, d.path))
        ],
    }


def compare_reports(
    before: Mapping[str, object], after: Mapping[str, object]
) -> dict[str, object]:
    """Explain every file difference between two census reports in both directions."""
    old = before["files"]
    new = after["files"]
    assert isinstance(old, dict) and isinstance(new, dict)
    removed = sorted(set(old) - set(new))
    added = sorted(set(new) - set(old))
    blob_paths: dict[str, list[str]] = defaultdict(list)
    for path in added:
        blob_paths[new[path]["blob"]].append(path)
    moved = {
        path: blob_paths[old[path]["blob"]].pop(0)
        for path in removed
        if blob_paths.get(old[path]["blob"])
    }
    common = sorted(set(old) & set(new))
    duplicates = Counter(record["blob"] for record in new.values())
    return {
        "added": [path for path in added if path not in moved.values()],
        "removed": [path for path in removed if path not in moved],
        "moved": moved,
        "changed": [p for p in common if old[p]["blob"] != new[p]["blob"]],
        "encoding_only": [
            p
            for p in common
            if old[p]["blob"] == new[p]["blob"] and old[p]["sha256"] != new[p]["sha256"]
        ],
        "role_changed": [p for p in common if old[p]["role"] != new[p]["role"]],
        "duplicate_content": sum(
            count - 1 for count in duplicates.values() if count > 1
        ),
    }


def main() -> int:
    """Write a census report, optionally compared with an earlier one, and flag discrepancies."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--root", type=Path, default=SUGAR.parent)
    parser.add_argument("--declarations", type=Path, default=DECLARATIONS)
    parser.add_argument("--compare", type=Path, help="An earlier census report")
    args = parser.parse_args()
    report = build_report(args.root.resolve(), args.declarations.resolve())
    if args.compare:
        report["comparison"] = compare_reports(
            json.loads(args.compare.read_text(encoding="utf-8")), report
        )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(report, indent=1, sort_keys=True) + "\n", encoding="utf-8"
    )
    diagnostics = report["diagnostics"]
    assert isinstance(diagnostics, list)
    for diagnostic in diagnostics:
        print(
            f"{diagnostic['path']}: {diagnostic['kind']} "
            f"(reviewed by {REVIEWS[diagnostic['review']]}): "
            f"{diagnostic['detail']}"
        )
    inputs = report["inputs"]
    assert isinstance(inputs, dict)
    print(
        f"{inputs['files']} files, {len(inputs['gitlinks'])} gitlinks, "
        f"{len(diagnostics)} discrepancies"
    )
    return 1 if diagnostics else 0


if __name__ == "__main__":
    raise SystemExit(main())
