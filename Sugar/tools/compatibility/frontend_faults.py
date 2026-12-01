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
"""Reproduce controlled host-side failures in a separate copy of a built Comfy frontend."""

import argparse
import json
import shutil
import tempfile
from pathlib import Path


def materialize(source: Path, output: Path, profile: Path) -> None:
    """Require each native edit to match once before publishing the isolated copy."""
    source, output = source.resolve(), output.resolve()
    if not (source / "index.html").is_file():
        raise ValueError("Expected a built frontend with index.html")
    if output.exists() or output.is_relative_to(source):
        raise ValueError("Choose a new destination outside the original frontend")
    definition = json.loads(profile.read_bytes())
    edits: dict[Path, str] = {}
    for change in definition["changes"]:
        asset = (source / change["asset"]).resolve()
        if not asset.is_relative_to(source):
            raise ValueError(f"Asset outside the source frontend: {asset}")
        if asset not in edits:
            edits[asset] = asset.read_text(encoding="utf-8")
        original = change["before"]
        if not original or edits[asset].count(original) != 1:
            raise ValueError(
                f"Expected one matching host operation in {asset.name} for frontend {definition['frontend']}"
            )
        edits[asset] = edits[asset].replace(original, change["after"])
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as staging:
        copy = Path(staging) / "frontend"
        shutil.copytree(source, copy)
        for name, fixture in definition.get("files", {}).items():
            destination = (copy / name).resolve()
            source_file = (profile.parent / fixture).resolve()
            if not destination.is_relative_to(copy) or destination.exists():
                raise ValueError(
                    f"Expected a new asset within the isolated frontend: {name}"
                )
            if not source_file.is_relative_to(profile.parent.resolve()):
                raise ValueError(
                    f"Fixture outside the fault profile directory: {fixture}"
                )
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source_file, destination)
        for asset, content in edits.items():
            (copy / asset.relative_to(source)).write_text(content, encoding="utf-8")
        copy.rename(output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--profile", type=Path, required=True)
    args = parser.parse_args()
    materialize(args.source, args.output, args.profile)


if __name__ == "__main__":
    main()
