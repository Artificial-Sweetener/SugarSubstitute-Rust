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
"""Exercise publication through the library, exporter, metadata and managed repository."""

from __future__ import annotations

from dataclasses import replace
import json
import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch
import pytest

from sugarcubes.backend.responses import BackendError
from sugarcubes.backend.services.cube_artifact_repository import CubeArtifactRepository
from sugarcubes.backend.services.cube_save_target_planner import CubeSaveTargetPlanner
from sugarcubes.backend.services.tracked_repo_manifest import TrackedRepoManifest
from sugarcubes.exporter.io import write_cube_to_path
from sugarcubes.exporter.serializer import ExportedCube
from sugarcubes.importer import CubeImportError, load_cube
from tests.backend_api.support.typing_support import BackendServicesFactory
from tests.execution.support.execution_fixtures import cube_document

_ID = "local/example-user/imports/source.cube"


def _artifact(version: str) -> dict[str, object]:
    """Keep a marker from a prior version to exercise publication's identity projection."""

    document = cube_document("Source", nodes={}, inputs={}, outputs={})
    document.update(
        cube_id=_ID, version=version, metadata={"default_alias": "imports/source"}
    )
    implementation = document["implementation"]
    assert isinstance(implementation, dict)
    implementation["layout"] = {
        "groups": [
            {
                "sugarcubes": {
                    "cube_id": _ID,
                    "cube_version": "0.9.0",
                    "cube_definition_key": _ID + "@0.9.0",
                }
            }
        ]
    }
    return document


_REPLACE = os.replace


@pytest.mark.parametrize("writer", ["repository", "export", "metadata", "import"])
@pytest.mark.parametrize("when", ["before", "after"])
def test_interrupted_cube_publication(
    tmp_path: Path,
    backend_services_factory: BackendServicesFactory,
    writer: str,
    when: str,
) -> None:
    """Reopen an entire old or new Cube, with no partial version or orphan, then retry."""

    services = backend_services_factory(tmp_path, load_cube_artifact=load_cube)
    repository = CubeArtifactRepository(services.tracked_repos)
    context = repository.context(_ID)
    target = context.cube_path
    old = _artifact("1.0.0")
    new = _artifact("2.0.0")
    original = json.dumps(new)
    repository.write(context, old)
    source = tmp_path / "external.cube"
    source.write_text(json.dumps(new))

    def publish() -> None:
        """Enter the public operation, retaining its overwrite and validation rules."""
        if writer == "repository":
            repository.write(context, new)
        elif writer == "export":
            write_cube_to_path(ExportedCube("Source", new, []), target, overwrite=True)
        elif writer == "metadata":
            services.metadata.update_metadata(
                cube_id=_ID,
                description_set=False,
                description="",
                version_set=True,
                version="2.0.0",
                metadata_payload={},
            )
        else:
            services.library.import_cube_file(
                source_value=str(source), target_cube_id=_ID, overwrite=True
            )

    def interrupt(staged: Path, destination: Path) -> None:
        """Inject an I/O failure at the selected side of publication."""
        if destination != target:
            _REPLACE(staged, destination)
            return
        assert staged.parent == target.parent
        assert json.loads(staged.read_text())["version"] == "2.0.0"
        if when == "after":
            _REPLACE(staged, destination)
        raise OSError("interrupted")

    def check(version: str) -> None:
        """Check the persisted document through both readers."""
        load_cube(target)
        _, saved = repository.read(_ID)
        assert (saved["version"], saved["cube_id"]) == (version, _ID)
        group = saved["implementation"]["layout"]["groups"][0]["sugarcubes"]
        assert group["cube_definition_key"] == f"{_ID}@{version}"
        assert not list(target.parent.glob("*.tmp"))

    with (
        patch("os.replace", side_effect=interrupt),
        pytest.raises((BackendError, OSError)),
    ):
        publish()
    assert json.dumps(new) == original
    check("2.0.0" if when == "after" else "1.0.0")
    for _ in range(2):
        publish()
        check("2.0.0")


def test_invalid_import_preserves_previous_artifact(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """An invalid external file never replaces or removes an authored Cube."""
    services = backend_services_factory(tmp_path, load_cube_artifact=load_cube)
    repository = CubeArtifactRepository(services.tracked_repos)
    context = repository.context(_ID)
    repository.write(context, _artifact("1.0.0"))
    before = context.cube_path.read_bytes()
    source = tmp_path / "invalid.cube"
    for bad in ("{", '{"version":"2.0.0","implementation":false}'):
        source.write_text(bad)
        with pytest.raises(CubeImportError):
            services.library.import_cube_file(
                source_value=str(source), target_cube_id=_ID, overwrite=True
            )
        assert context.cube_path.read_bytes() == before
        assert services.library.resolve_cube_by_id(_ID) == context.cube_path
    with pytest.raises(BackendError) as failure:
        services.library.import_cube_file(
            source_value=str(source), target_cube_id=_ID, overwrite=False
        )
    assert failure.value.status == 409
    with pytest.raises(FileExistsError):
        write_cube_to_path(ExportedCube("Source", {}, []), context.cube_path)
    assert context.cube_path.read_bytes() == before


@pytest.mark.parametrize("when", ["flush", "before", "after"])
def test_manifest_reopen(
    tmp_path: Path, backend_services_factory: BackendServicesFactory, when: str
) -> None:
    """A failed sync or replacement leaves a complete library and a retryable manifest."""
    services = backend_services_factory(tmp_path)
    store = TrackedRepoManifest(services.identity.extension_root)
    old = store.load()
    new = [
        *old,
        replace(
            old[0],
            owner="Another",
            repo="Example",
            default_base_repo=False,
            local_checkout_path=str(store.checkout_path("Another", "Example")),
        ),
    ]

    def interrupt(staged: Path, destination: Path) -> None:
        """Interrupt the rename at the requested point."""
        if when == "after":
            _REPLACE(staged, destination)
        raise OSError("interrupted")

    fault = (
        patch("os.fsync", side_effect=OSError("flush"))
        if when == "flush"
        else patch("os.replace", side_effect=interrupt)
    )
    with fault, pytest.raises(OSError):
        store.write(new)
    reopened = TrackedRepoManifest(services.identity.extension_root)
    assert [r.owner for r in reopened.load()] == [
        r.owner for r in (new if when == "after" else old)
    ]
    assert not list(store.path.parent.glob("*.tmp"))
    assert isinstance(services.library.list_cubes(), dict)
    reopened.write(new)
    assert len(store.load()) == 2
    store.path.write_text("{")
    with pytest.raises(BackendError):
        store.load()
    assert store.path.read_text() == "{"
    store.path.write_text("{}")
    assert store.load() == old


def _link(link: Path, target: Path) -> None:
    """Create a directory alias supported by a non-administrator Windows checkout."""
    if sys.platform == "win32":
        subprocess.run(
            ["cmd.exe", "/c", "mklink", "/J", str(link), str(target)],
            check=True,
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    else:
        link.symlink_to(target, target_is_directory=True)


def test_library_paths_follow_contained_aliases_only(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """Follow an in-source alias and reject both sibling-prefix and other-source escapes."""
    services = backend_services_factory(tmp_path)
    repository = CubeArtifactRepository(services.tracked_repos)
    planner = CubeSaveTargetPlanner(services.library)
    root = repository.context(_ID).cube_path.parent.parent
    inside = root / "real"
    inside.mkdir(parents=True)
    exported = ExportedCube("Source", _artifact("1.0.0"), [])
    for name, folder in [
        ("inside", inside),
        ("prefix", root.with_name(root.name + "-other")),
        ("external", tmp_path / "outside"),
    ]:
        folder.mkdir(exist_ok=True)
        _link(root / name, folder)
        identity = _ID.replace("imports", name)
        target = folder / "source.cube"
        target.write_text(json.dumps(_artifact("1.0.0")))
        before = target.read_bytes()

        def paths(cube_id: str) -> list[Path]:
            """Resolve the same name through all read/write planners."""
            return [
                repository.context(cube_id).cube_path,
                services.library.resolve_cube_by_id(cube_id),
                services.library.resolve_cube_target_path(cube_id),
                planner.build_author_save_target(
                    cube_id=cube_id, exported=exported
                ).target_path,
            ]

        if name == "inside":
            assert paths(identity) == [target] * 4
            moved = identity.replace("source.cube", "moved.cube")
            assert (
                planner.build_author_save_target(
                    cube_id=moved, exported=exported
                ).target_path
                == folder / "moved.cube"
            )
            target.rename(folder / "moved.cube")
            assert paths(moved) == [folder / "moved.cube"] * 4
            continue
        for resolve in (
            repository.context,
            services.library.resolve_cube_by_id,
            services.library.resolve_cube_target_path,
        ):
            with pytest.raises(BackendError, match="managed source"):
                resolve(identity)
        with pytest.raises(BackendError, match="managed source"):
            planner.build_author_save_target(cube_id=identity, exported=exported)
        with pytest.raises(BackendError, match="managed source"):
            services.library.import_cube_file(
                source_value=str(target), target_cube_id=identity, overwrite=True
            )
        assert target.read_bytes() == before


def test_page_filenames_survive_export_and_library_import(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """Compare the actual export and managed source names with the shared preview vectors."""
    from sugarcubes.cube_model import (
        suggest_canonical_cube_path,
        CubeIdentityError,
        normalize_target_model,
        normalize_cube_route,
    )
    from sugarcubes.exporter.io import write_cube

    vectors = json.loads(
        Path("tests/cube_model/support/filename_vectors.json").read_text(
            encoding="utf8"
        )
    )
    services = backend_services_factory(tmp_path, load_cube_artifact=load_cube)
    for name, expected in vectors["labels"]:
        if expected is None:
            with pytest.raises(CubeIdentityError):
                suggest_canonical_cube_path(name)
            continue
        leaf = suggest_canonical_cube_path(name)
        assert leaf == expected
        document = _artifact("1.0.0")
        identity = f"local/example-user/imports/{leaf}"
        document["cube_id"] = identity
        document["metadata"] = {"default_alias": "imports/" + leaf[:-5]}
        implementation = document["implementation"]
        assert isinstance(implementation, dict)
        implementation["layout"] = {}
        saved = write_cube(ExportedCube(name, document, []), tmp_path)
        assert saved["filename"] == expected
        services.library.import_cube_file(
            source_value=saved["path"], target_cube_id=identity, overwrite=False
        )
        assert services.library.resolve_cube_by_id(identity).name == expected
    for name in vectors["devices"]:
        for project in (
            suggest_canonical_cube_path,
            normalize_target_model,
            normalize_cube_route,
        ):
            with pytest.raises(CubeIdentityError):
                project(name)
    for name in vectors["safe"]:
        assert suggest_canonical_cube_path(name) == name + ".cube"


def test_import_retargets_route_and_identity_together(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """Validate a real artifact after a move to another source and differently named folder."""
    services = backend_services_factory(tmp_path, load_cube_artifact=load_cube)
    source = tmp_path / "external.cube"
    source.write_text(json.dumps(_artifact("1.0.0")))
    target = "local/personal/Anima/Ink heart.cube"
    services.library.import_cube_file(
        source_value=str(source), target_cube_id=target, overwrite=False
    )
    path = services.library.resolve_cube_by_id(target)
    load_cube(path)
    saved = json.loads(path.read_text())
    assert saved["metadata"]["default_alias"] == "Anima/Ink heart"
    assert (
        saved["implementation"]["layout"]["groups"][0]["sugarcubes"][
            "cube_definition_key"
        ]
        == f"{target}@1.0.0"
    )
    assert json.loads(source.read_text())["cube_id"] == _ID


def test_interrupted_state_publication(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """Retain the previous flavors, policy, journal, settings and captured index on sync errors."""
    from sugarcubes.output_saving.infrastructure.preference_repository import (
        FileOutputSavingPreferences,
    )
    from sugarcubes.output_saving.domain.preferences import OutputSavingPreferences
    from sugarcubes.library import CapturedCubeRepository
    from sugarcubes.workflow import read_canonical_workflow
    from tests.workflow.support.workflow_fixtures import cube_workflow

    services = backend_services_factory(tmp_path)
    preferences = FileOutputSavingPreferences(tmp_path / "settings.json")
    captures = CapturedCubeRepository(tmp_path / "captured")
    definition = read_canonical_workflow(cube_workflow()).definitions[0]

    def journal(version: str) -> None:
        """Record a recoverable move under the source identity."""
        services.redirects.begin_promotion(
            source_cube_id=_ID,
            target_cube_id="Example/Pack/Demo.cube",
            source_relative_path="imports/source.cube",
            version=version,
        )

    journal("1.0.0")
    policy = services.identity
    policy.set_policy(claimed_github_owner="Example")
    flavors = services.local_flavors
    prior = flavors.write_cube_state(_ID, {})
    preferences.save(OutputSavingPreferences())
    paths = [
        policy.policy_path(),
        services.redirects.pending_store_path(),
        flavors.path_for_cube_id(_ID),
        tmp_path / "settings.json",
    ]
    before = [path.read_bytes() for path in paths]
    with patch("os.fsync", side_effect=OSError("sync failed")):
        with pytest.raises(OSError):
            policy.set_policy(claimed_github_owner="Another")
        with pytest.raises(BackendError):
            journal("2.0.0")
        with pytest.raises(BackendError):
            flavors.write_cube_state(_ID, {})
        with pytest.raises(OSError):
            preferences.save(OutputSavingPreferences())
        with pytest.raises(OSError):
            captures.capture(definition)
    assert [path.read_bytes() for path in paths] == before
    assert policy.get_policy().claimed_github_owner == "Example"
    policy.set_policy(claimed_github_owner="Another")
    assert policy.get_policy().claimed_github_owner == "Another"
    assert flavors.read_cube_state(_ID) == prior
    assert preferences.load() == OutputSavingPreferences()
    assert not captures.list_artifacts()
    journal("2.0.0")
    pending = services.redirects.get_pending(_ID)
    assert pending and pending["version"] == "2.0.0"
    flavors.write_cube_state(_ID, {})
    preferences.save(OutputSavingPreferences())
    real_sync = os.fsync
    calls = 0

    def fail_index(fd: int) -> None:
        """Fail after the object is durable but before its index entry is visible."""
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError("index")
        real_sync(fd)

    with (
        patch("os.fsync", side_effect=fail_index),
        pytest.raises(OSError, match="index"),
    ):
        captures.capture(definition)
    assert not captures.list_artifacts()
    assert not captures.capture(definition).created
    assert len(captures.list_artifacts()) == 1
    assert not list(tmp_path.rglob(".sugar-*.tmp"))


def test_import_respects_another_author_publishing_during_validation(
    tmp_path: Path, backend_services_factory: BackendServicesFactory
) -> None:
    """A simultaneous creation still conflicts after the initial existence check."""

    def validate(staged: Path) -> object:
        """Publish a competing valid Cube between validation and the final rename."""
        validated = load_cube(staged)
        repository.write(context, _artifact("1.0.0"), overwrite=False)
        return validated

    services = backend_services_factory(tmp_path, load_cube_artifact=validate)
    repository = CubeArtifactRepository(services.tracked_repos)
    context = repository.context(_ID)
    source = tmp_path / "competing.cube"
    source.write_text(json.dumps(_artifact("2.0.0")))
    with pytest.raises(BackendError) as failure:
        services.library.import_cube_file(
            source_value=str(source), target_cube_id=_ID, overwrite=False
        )
    assert failure.value.status == 409
    load_cube(context.cube_path)
    assert repository.read(_ID)[1]["version"] == "1.0.0"
    assert not list(context.cube_path.parent.glob("*.tmp"))
