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
"""Overlapping cache owners must finish with one complete replaceable record."""

import os
from pathlib import Path
from unittest.mock import patch

import pytest

from sugarcubes.backend.services.cube_version_artifact_cache import (
    CubeVersionArtifactCache,
)
from sugarcubes.backend.services.dependency_requirement_cache import (
    DependencyRequirementCache,
    DependencyRequirementSet,
)
from sugarcubes.model_library.infrastructure.provider_catalog_cache import (
    ProviderCatalogCache,
    ProviderCatalogSnapshot,
)


@pytest.mark.parametrize("cache", ["version", "dependencies", "provider"])
def test_reentrant_publication_uses_distinct_siblings(
    tmp_path: Path, cache: str
) -> None:
    """Interleave two writes to the same entry at the replace operation."""

    versions = CubeVersionArtifactCache(tmp_path)
    requirements = DependencyRequirementCache(tmp_path)
    provider = ProviderCatalogCache(tmp_path / "catalog.json")
    replace = os.replace
    stages: list[Path] = []

    def save(value: str) -> None:
        """Use the cache's normal public writer."""

        if cache == "version":
            versions.write_artifact("entry", {"id": value})
        elif cache == "dependencies":
            requirements.store(
                source_signature="same", result=DependencyRequirementSet([], (), value)
            )
        else:
            provider.save(ProviderCatalogSnapshot({"id": value}, 100, None, None))

    def interleave(source: Path, target: Path) -> None:
        """Publish the second writer while the first sibling is closed and ready."""

        stages.append(source)
        if len(stages) == 1:
            save("second")
        replace(source, target)

    with (
        patch("os.replace", side_effect=interleave),
        patch("os.fsync", side_effect=AssertionError),
    ):
        save("first")
    assert len(set(stages)) == 2
    assert all(not stage.exists() for stage in stages)
    if cache == "version":
        assert versions.read_artifact("entry") == {"id": "first"}
    elif cache == "dependencies":
        assert requirements.load("same") == DependencyRequirementSet([], (), "first")
    else:
        assert provider.read() == ProviderCatalogSnapshot(
            {"id": "first"}, 100, None, None
        )
