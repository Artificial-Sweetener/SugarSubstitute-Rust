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
"""Keep native capability locations available after centralizing runtime directory and CLI access."""

from __future__ import annotations

from pathlib import Path

from tools.compatibility.upstream import python_definitions


def test_named_host_capabilities_retain_their_native_repair_locations(
    tmp_path: Path,
) -> None:
    """Changing the flag behavior or removing a getter remains visible to upstream discovery."""
    folders = tmp_path / "folder_paths.py"
    folders.write_text("def get_output_directory(): return 'out'\n", encoding="utf-8")
    cli = tmp_path / "comfy" / "cli_args.py"
    cli.parent.mkdir()
    cli.write_text(
        'parser.add_argument("--disable-metadata", action="store_true")\n',
        encoding="utf-8",
    )
    owner = "sugarcubes/comfy/media_directories.py"
    flag_owner = "sugarcubes/comfy/image_metadata.py"
    entries = {
        owner: ["host directory getter get_output_directory"],
        flag_owner: ["host CLI setting disable_metadata"],
    }
    old, locations = python_definitions(tmp_path, entries)
    assert locations["folder_paths.get_output_directory"]["sugarSources"] == [owner]
    setting = "comfy.cli_args.disable_metadata"
    assert locations[setting]["sugarSources"] == [flag_owner]
    folders.write_text("", encoding="utf-8")
    cli.write_text(
        'parser.add_argument("--disable-metadata", action="store_false")\n',
        encoding="utf-8",
    )
    new, _ = python_definitions(tmp_path, entries)
    assert "folder_paths.get_output_directory" not in new
    assert old[setting] != new[setting]


def test_upstream_node_registry_change_names_the_owner_and_definition(
    tmp_path: Path,
) -> None:
    """Keep registry removals and native declaration shape changes visible in the report."""
    source = tmp_path / "nodes.py"
    source.write_text(
        "NODE_CLASS_MAPPINGS: dict = {}\nNODE_DISPLAY_NAME_MAPPINGS = {}\n",
        encoding="utf-8",
    )
    owner = "sugarcubes/comfy/node_registry.py"
    entries = {
        owner: [
            "host node registry NODE_CLASS_MAPPINGS",
            "host node registry NODE_DISPLAY_NAME_MAPPINGS",
        ]
    }
    before, locations = python_definitions(tmp_path, entries)
    target = "nodes.NODE_CLASS_MAPPINGS"
    assert locations[target]["sugarSources"] == [owner]
    assert locations[target]["line"] == 1
    assert locations[target]["file"] == "nodes.py"
    source.write_text("NODE_CLASS_MAPPINGS = []\n", encoding="utf-8")
    after, _ = python_definitions(tmp_path, entries)
    assert after[target] != before[target]
    assert "nodes.NODE_DISPLAY_NAME_MAPPINGS" in before.keys() - after.keys()
