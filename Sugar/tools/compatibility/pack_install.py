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
"""Install the SugarCubes product and the suite that drives it into a disposable host.

The host runs the product exactly as Git would distribute it from the chosen checkout, and the
installation fingerprints record which product and which suite a run actually used.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys
from pathlib import Path

SUGAR = Path(__file__).resolve().parents[2]


def git(root: Path, *arguments: str) -> str:
    """Read the source identity or Git's list of distributable source files."""
    return subprocess.check_output(
        ["git", "-C", str(root), *arguments], encoding="utf-8"
    )


def checkout_files(
    source: Path, *, working: bool, paths: tuple[str, ...] = (".",)
) -> list[str]:
    """Enumerate the exact files of a checkout using Git's ignore rules."""
    options = ["--others", "--exclude-standard"] if working else []
    files = git(source, "ls-files", "--cached", *options, "-z", "--", *paths)
    return sorted(
        name for name in set(files.split("\x00")) if name and (source / name).is_file()
    )


def file_stamp(name: str, content: bytes) -> bytes:
    """Include both the relative name and contents in an installation or suite fingerprint."""
    return name.encode() + b"\0" + hashlib.sha256(content).digest()


def install_pack(
    source: Path, target: Path, suite: Path, suite_target: Path | None = None
) -> dict[str, str]:
    """Install the selected product verbatim and identify the harness that actually drives it."""
    product_hash = hashlib.sha256()
    packaged_suite = hashlib.sha256()
    suite_dirs = ("tests", "scripts", "tools")
    for name in checkout_files(source, working=True):
        content = (source / name).read_bytes()
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)
        digest = (
            packaged_suite if name.partition("/")[0] in suite_dirs else product_hash
        )
        digest.update(file_stamp(name, content))
    harness_product, actual_suite = product_hash, packaged_suite
    if source != suite:
        # A scenario can import an assertion helper from the frontend, and the runner reads root configuration.
        harness_product, actual_suite = hashlib.sha256(), hashlib.sha256()
        for name in checkout_files(suite, working=True):
            digest = (
                actual_suite
                if name.partition("/")[0] in suite_dirs
                else harness_product
            )
            content = (suite / name).read_bytes()
            if suite_target is not None:
                destination = suite_target / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(content)
            digest.update(file_stamp(name, content))
    return {
        "product": product_hash.hexdigest(),
        "suite": actual_suite.hexdigest(),
        "packaged_suite": packaged_suite.hexdigest(),
        "harness_product": harness_product.hexdigest(),
    }


def installed_suite(scratch: Path, pack_source: Path) -> Path:
    """The unchanged test checkout driving this host, including fixtures imported by browser workers."""
    if pack_source == SUGAR:
        return scratch / "profile" / "custom_nodes" / "SugarCubes"
    return scratch / "harness"


def share_node_dependencies(suite: Path) -> None:
    """Resolve Node dependencies from the existing installation without copying them into artifacts."""
    dependencies = SUGAR / "node_modules"
    link = suite / "node_modules"
    if sys.platform == "win32":
        import _winapi

        _winapi.CreateJunction(str(dependencies), str(link))
    else:
        link.symlink_to(dependencies, target_is_directory=True)
