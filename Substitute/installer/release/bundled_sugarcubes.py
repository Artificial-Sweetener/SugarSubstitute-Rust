# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Artificial Sweetener and contributors
"""Resolve the exact released pack the desktop tag and its update package must share."""

import re
import sys
import tomllib
from pathlib import Path


def bundled_version(manifest: Path, expected: str) -> str:
    with manifest.open("rb") as source:
        version = tomllib.load(source)["project"]["version"]
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", version):
        raise ValueError(f"Invalid SugarCubes release version {version!r}")
    # A desktop-only release takes its version from the existing pack manifest.
    if expected and version != expected:
        raise ValueError(f"Expected SugarCubes {expected}, but the checkout declares {version}")
    return version


if __name__ == "__main__":
    manifest, expected = sys.argv[1:]
    print(bundled_version(Path(manifest), expected))
