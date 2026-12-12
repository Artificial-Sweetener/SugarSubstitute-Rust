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
"""Prove ComfyUI's prestartup run installs a chosen update before the pack loads."""

from __future__ import annotations

import json
import os
import runpy
import subprocess
import sys
import tomllib
import types
from pathlib import Path

import pytest

from sugarcubes.backend.pack_install.startup import (
    StartupOutcomeKind,
    read_outcome,
    updates_root,
)
from tests.pack_install.support.install_vectors import make_directory_link
from tests.pack_install.support.pack_fixture import install_registry_pack, stage_release

_REPOSITORY = Path(__file__).resolve().parents[3]
_PRIVATE_MODULE = "_sugarcubes_startup_pack_install"


def _startup_sources() -> dict[str, str]:
    """Return the real files the prestartup step runs, keyed by pack path."""

    roots = [
        _REPOSITORY / "sugarcubes" / "backend" / "pack_install",
        _REPOSITORY / "sugarcubes_model_roots",
    ]
    files = {
        "sugarcubes/windows_names.py": (
            _REPOSITORY / "sugarcubes/windows_names.py"
        ).read_text(encoding="utf-8"),
        "prestartup_script.py": (_REPOSITORY / "prestartup_script.py").read_text(
            encoding="utf-8"
        ),
        "load_model_roots.py": (_REPOSITORY / "load_model_roots.py").read_text(
            encoding="utf-8"
        ),
    }
    for root in roots:
        for source in sorted(root.glob("*.py")):
            files[source.relative_to(_REPOSITORY).as_posix()] = source.read_text(
                encoding="utf-8"
            )
    return files


def _release(version: str) -> dict[str, str]:
    return {
        "pyproject.toml": f'[project]\nname = "SugarCubes"\nversion = "{version}"\n',
        "__init__.py": f"VERSION = '{version}'\n",
        **_startup_sources(),
    }


def _fake_folder_paths(comfy_root: Path) -> types.ModuleType:
    models = str(comfy_root / "models")
    module = types.ModuleType("folder_paths")
    attributes: dict[str, object] = {
        "base_path": str(comfy_root),
        "models_dir": models,
        "folder_names_and_paths": {
            "checkpoints": ([os.path.join(models, "checkpoints")], {".safetensors"}),
        },
        "filename_list_cache": {},
        "cache_helper": types.SimpleNamespace(clear=lambda: None),
    }
    for name, value in attributes.items():
        setattr(module, name, value)
    return module


def _run_prestartup(
    script: Path, comfy_root: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(sys.modules, "folder_paths", _fake_folder_paths(comfy_root))
    runpy.run_path(str(script), run_name="SugarCubes_prestartup")


def test_prestartup_installs_the_chosen_update_and_forgets_its_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The update lands before import, and none of the old code stays loaded."""

    pack = install_registry_pack(tmp_path, _release("1.0.0"))
    store = stage_release(tmp_path, pack, _release("1.1.0"), "1.1.0")
    release = store.load()
    assert release is not None
    store.schedule(release)
    _run_prestartup(pack / "prestartup_script.py", tmp_path, monkeypatch)
    assert (pack / "__init__.py").read_text(encoding="utf-8") == "VERSION = '1.1.0'\n"
    outcome = read_outcome(updates_root(pack))
    assert outcome is not None and outcome.kind is StartupOutcomeKind.INSTALLED
    assert not [name for name in sys.modules if name.startswith(_PRIVATE_MODULE)]


def test_prestartup_updates_a_linked_pack_folder_where_it_lives(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Reached through a junction, the pack is updated in the folder the junction leads to."""

    real_root = tmp_path / "source"
    real_pack = install_registry_pack(real_root, _release("1.0.0"))
    store = stage_release(real_root, real_pack, _release("1.1.0"), "1.1.0")
    release = store.load()
    assert release is not None
    store.schedule(release)
    linked = tmp_path / "comfy" / "custom_nodes" / "SugarCubes"
    linked.parent.mkdir(parents=True)
    make_directory_link(linked, real_pack)
    _run_prestartup(linked / "prestartup_script.py", tmp_path / "comfy", monkeypatch)
    assert (real_pack / "__init__.py").read_text(
        encoding="utf-8"
    ) == "VERSION = '1.1.0'\n"
    assert linked.is_junction() or linked.is_symlink()
    outcome = read_outcome(updates_root(real_pack))
    assert outcome is not None and outcome.kind is StartupOutcomeKind.INSTALLED


def test_prestartup_uses_the_cached_v1_api_after_installing_the_update(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A previously loaded v1 API receives the live registry after the on-disk pack changes."""
    pack = install_registry_pack(tmp_path, _release("1.0.0"))
    store = stage_release(tmp_path, pack, _release("1.1.0"), "1.1.0")
    release = store.load()
    assert release is not None
    store.schedule(release)
    registry = _fake_folder_paths(tmp_path)
    observed: list[tuple[object, str]] = []

    def apply_root(value: object) -> None:
        observed.append((value, (pack / "__init__.py").read_text(encoding="utf-8")))

    cached = types.ModuleType("sugarcubes_model_roots")
    monkeypatch.setattr(cached, "MODEL_ROOT_API_VERSION", 1, raising=False)
    monkeypatch.setattr(
        cached, "apply_configured_model_root", apply_root, raising=False
    )
    monkeypatch.setitem(sys.modules, cached.__name__, cached)
    monkeypatch.setitem(sys.modules, "folder_paths", registry)

    runpy.run_path(str(pack / "prestartup_script.py"), run_name="SugarCubes_prestartup")

    assert sys.modules[cached.__name__] is cached
    assert observed == [(registry, "VERSION = '1.1.0'\n")]


def test_cold_pack_bootstrap_file_loads_match_the_fixture_selection_graph(
    tmp_path: Path,
) -> None:
    """Observe private package and public API loading from an installed pack in a fresh interpreter."""
    pack = install_registry_pack(tmp_path, _release("1.0.0"))
    program = """
import importlib.util, json, runpy, sys
from pathlib import Path
from types import ModuleType
pack, profile = map(Path, sys.argv[1:])
events = {}
original = importlib.util.spec_from_file_location
def observe(name, location, *args, **kwargs):
    caller = Path(sys._getframe(1).f_code.co_filename)
    if caller.is_relative_to(pack):
        events.setdefault(caller.relative_to(pack).as_posix(), []).append(Path(location).relative_to(pack).as_posix())
    return original(name, location, *args, **kwargs)
importlib.util.spec_from_file_location = observe
folders = ModuleType('folder_paths')
folders.base_path, folders.models_dir = str(profile), str(profile / 'models')
folders.folder_names_and_paths = {}
sys.modules['folder_paths'] = folders
runpy.run_path(str(pack / 'prestartup_script.py'))
print(json.dumps(events))
"""
    observed = subprocess.check_output(
        [sys.executable, "-I", "-c", program, str(pack), str(tmp_path)],
        cwd=tmp_path,
        text=True,
    )
    policy = _REPOSITORY / "tests/comfy_contract/support/host-ownership.toml"
    expected = tomllib.loads(policy.read_text(encoding="utf-8"))[
        "prestartup_file_loads"
    ]
    assert json.loads(observed) == expected
