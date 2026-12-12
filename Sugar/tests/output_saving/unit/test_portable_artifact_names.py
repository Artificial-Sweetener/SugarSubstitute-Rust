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
"""Apply the portable component corpus at upload, output and archive boundaries."""

import json
from datetime import datetime
from pathlib import Path

import pytest

from sugarcubes.backend.pack_install.entry_paths import parse_entry
from sugarcubes.backend.pack_install.errors import PackInstallError
from sugarcubes.output_saving.domain.artifact import ArtifactUnavailable
from sugarcubes.output_saving.domain.path_pattern import (
    OutputNamingContext,
    render_components,
)
from sugarcubes.output_saving.infrastructure.artifact_codec import artifact_file


def test_windows_device_corpus_at_archive_and_output_boundaries() -> None:
    """Encode folder names safely while refusing device-bearing descriptors and archives."""
    corpus = json.loads(
        Path("tests/cube_model/support/filename_vectors.json").read_text(
            encoding="utf-8"
        )
    )
    context = OutputNamingContext("workflow", "source", datetime(2026, 1, 1))
    for name in corpus["devices"] + corpus["safe"]:
        descriptor = {"type": "output", "subfolder": name, "filename": "image.png"}
        folder = render_components(f"{name}/image", context)[0]
        if name in corpus["devices"]:
            with pytest.raises(PackInstallError):
                parse_entry(f"{name}/image.png")
            with pytest.raises(ArtifactUnavailable):
                artifact_file(descriptor, session=False)
            assert folder == f"_{name}"
        else:
            assert parse_entry(f"{name}/image.png").path == f"{name}/image.png"
            assert artifact_file(descriptor, session=False).subfolder == name
            assert folder == name
