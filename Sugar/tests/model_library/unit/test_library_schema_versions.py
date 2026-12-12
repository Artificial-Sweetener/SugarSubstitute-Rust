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
"""Exercise each held library database at its initialization and forward-compatibility boundary."""

from pathlib import Path
import sqlite3

import pytest

from sugarcubes.model_library.infrastructure.catalog_database import (
    ModelCatalogDatabase,
)
from sugarcubes.model_library.infrastructure.enrichment_cache import (
    SqliteModelEnrichmentCache,
)
from sugarcubes.model_library.infrastructure.library_sqlite import (
    close_library_databases,
)
from sugarcubes.model_library.infrastructure.thumbnail_sources import (
    SqliteThumbnailSources,
)


@pytest.mark.parametrize("kind", ["catalog", "enrichment", "thumbnails"])
@pytest.mark.parametrize("version", [0, 1, 2])
def test_database_admission_precedes_writes(
    tmp_path: Path, kind: str, version: int
) -> None:
    """Reopen supported stores twice and preserve the exact bytes of a future database."""
    path = (
        (tmp_path / ".sugarcubes" / "model-library" / "v1" / "catalog.sqlite3")
        if kind == "catalog"
        else tmp_path / (kind + ".sqlite3")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    database = sqlite3.connect(path)
    with database:
        database.execute("CREATE TABLE witness (v INTEGER)")
        database.execute("INSERT INTO witness VALUES(17)")
        database.execute(f"PRAGMA user_version={version}")
    database.close()
    before = path.read_bytes()

    def initialize() -> None:
        """Open the public store, including its own schema initialization."""
        if kind == "catalog":
            ModelCatalogDatabase(tmp_path)
        elif kind == "enrichment":
            SqliteModelEnrichmentCache(path)
        else:
            SqliteThumbnailSources(path, lambda _: None, lambda _: None)

    for _ in range(2):
        try:
            if version == 2:
                with pytest.raises(ValueError, match="Unsupported"):
                    initialize()
            else:
                initialize()
        finally:
            close_library_databases(tmp_path)
        if version == 2:
            assert path.read_bytes() == before
        else:
            check = sqlite3.connect(path)
            try:
                assert check.execute("SELECT v FROM witness").fetchone() == (17,)
                assert check.execute("PRAGMA user_version").fetchone() == (1,)
            finally:
                check.close()


def test_unversioned_store_cannot_claim_a_versioned_file(tmp_path: Path) -> None:
    """Reject a different format before changing journals or taking the registry slot."""
    from sugarcubes.model_library.infrastructure.model_usage_store import (
        SqliteModelUsageRepository,
    )

    path = tmp_path / "source.sqlite3"
    db = sqlite3.connect(path)
    db.execute("PRAGMA user_version=1")
    db.close()
    before = path.read_bytes()
    with pytest.raises(ValueError, match="Unsupported"):
        SqliteModelUsageRepository(path)
    assert path.read_bytes() == before
    try:
        SqliteModelEnrichmentCache(path)
        with pytest.raises(ValueError, match="Conflicting"):
            SqliteModelUsageRepository(path)
    finally:
        close_library_databases(tmp_path)
