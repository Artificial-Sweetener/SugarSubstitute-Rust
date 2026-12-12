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
"""Decode registry version records and decide archive eligibility by installation purpose."""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import Enum, auto


class RegistryPurpose(Enum):
    """SugarCubes accepts scanner flags for its own releases only."""

    SELF_UPDATE = auto()
    DEPENDENCY = auto()


@dataclass(frozen=True, slots=True)
class RegistryVersion:
    """Carry untrusted metadata to the caller's identity, version and CDN checks."""

    node_id: str
    version: str
    status: str
    download_url: str

    def offered_for(self, purpose: RegistryPurpose) -> bool:
        """Keep exact pack statuses and the dependency client's case-insensitive Active."""
        if purpose is RegistryPurpose.SELF_UPDATE:
            return self.status in {
                "NodeVersionStatusActive",
                "NodeVersionStatusFlagged",
            }
        return self.status.strip().casefold() == "nodeversionstatusactive"


def decode_registry_version(payload: object) -> RegistryVersion:
    """Never coerce non-text metadata into an identity, status or URL."""
    if not isinstance(payload, Mapping):
        raise ValueError("A Registry version record is not an object.")

    def field(key: str) -> str:
        """Leave absent or malformed fields unavailable for admission."""
        value = payload.get(key)
        return value if isinstance(value, str) else ""

    return RegistryVersion(
        field("node_id"), field("version"), field("status"), field("downloadUrl")
    )
