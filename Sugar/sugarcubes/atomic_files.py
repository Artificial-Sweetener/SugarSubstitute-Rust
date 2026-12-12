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
"""Publish complete files in their own directory, after optional format validation."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import BinaryIO
from io import TextIOWrapper
import json
import logging
import os
from pathlib import Path
import tempfile

_logger = logging.getLogger(__name__)


def publish_json(
    path: Path,
    payload: object,
    *,
    sort_keys: bool = False,
    ensure_ascii: bool = True,
    validate: Callable[[Path], object] | None = None,
    overwrite: bool = True,
) -> None:
    """Stream UTF-8 JSON to disk, then verify any format-specific constraints."""

    path.parent.mkdir(parents=True, exist_ok=True)
    with _staged_file(path, validate=validate, overwrite=overwrite) as stream:
        text = TextIOWrapper(stream, encoding="utf-8", newline="\n")
        try:
            json.dump(
                payload, text, ensure_ascii=ensure_ascii, indent=2, sort_keys=sort_keys
            )
            text.write("\n")
        finally:
            text.detach()


def publish_bytes(path: Path, content: bytes) -> None:
    """Replace an authorized file with bytes supplied by the format owner."""

    with _staged_file(path) as stream:
        stream.write(content)


def publish_cache_bytes(path: Path, content: bytes) -> None:
    """Publish a reconstructible cache entry without waiting on durable storage."""

    path.parent.mkdir(parents=True, exist_ok=True)
    with _staged_file(path, durable=False) as stream:
        stream.write(content)


@contextmanager
def _staged_file(
    path: Path,
    *,
    validate: Callable[[Path], object] | None = None,
    overwrite: bool = True,
    durable: bool = True,
) -> Iterator[BinaryIO]:
    """Close the sibling before validation and atomic replacement."""

    fd, name = tempfile.mkstemp(prefix=".sugar-", suffix=".tmp", dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "wb") as stream:
            yield stream
            stream.flush()
            if durable:
                os.fsync(stream.fileno())
        if validate is not None:
            validate(temporary)
        if overwrite:
            os.replace(temporary, path)
        elif os.name == "nt":
            os.rename(temporary, path)
        else:
            # POSIX rename can replace an entry created during validation.
            os.link(temporary, path)
    finally:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            _logger.warning("Could not remove staged file %s", temporary, exc_info=True)
