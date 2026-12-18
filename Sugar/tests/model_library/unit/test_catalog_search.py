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
"""Exercise derived search data using the production schema and real SQLite."""

import json
from pathlib import Path

from sugarcubes.model_library.infrastructure.catalog_database import (
    ModelCatalogDatabase,
)
from sugarcubes.model_library.infrastructure.catalog_search import CatalogSearch

# The browser's search is held to the same vectors by model_search_rules.test.ts.
VECTORS = json.loads(
    Path("tests/model_library/support/model_search_vectors.json").read_text(
        encoding="utf8"
    )
)


def model(name: str) -> dict[str, object]:
    """One catalog card with path aliases and provider fields."""
    return {
        "id": name,
        "kind": "loras",
        "value": name,
        "title": "Ink",
        "trainedWords": ["Sumi"],
        "aliases": ["Art\\Brush"],
        "tags": ["Night"],
        "traits": {"familyName": "Anima"},
    }


def test_additive_index_rebuild_and_revision_guard(tmp_path: Path) -> None:
    """Keep the old schema readable, skip stale answers and track edits and deletion."""
    db = ModelCatalogDatabase(tmp_path)
    search = CatalogSearch(db, threshold=1)
    row = model("a")
    search.publish([row], 0, None)
    assert "art/brush" in str(row["searchText"])
    assert search.candidates(0, "sumi") == ["a"]
    assert search.candidates(0, "anima") == ["a"]
    assert search.candidates(0, "su") is None
    assert search.candidates(1, "sumi") is None
    with db.connect() as c:
        assert c.execute("PRAGMA user_version").fetchone()[0] == 1
        db.advance_revision(c, ["a"])
    search.publish([{**row, "trainedWords": ["cloud"]}], 1, 0)
    assert search.candidates(1, "cloud") == ["a"]
    assert search.candidates(1, "sumi") == []
    assert search.candidates(0, "cloud") is None
    with db.connect() as c:
        db.advance_revision(c, ["a"])
    search.publish([], 2, None)
    assert search.candidates(2, "cloud") is None
    with db.connect() as c:
        assert not c.execute("SELECT 1 FROM model_search_v1").fetchall()
        c.execute("DROP TABLE model_search_v1")
    search.publish([model("a")], 2, None)
    assert search.candidates(2, "night") == ["a"]


def test_search_failure_keeps_models_usable(tmp_path: Path) -> None:
    """A broken optional cache never prevents opening or reading the catalog."""
    db = ModelCatalogDatabase(tmp_path)
    with db.connect() as c:
        c.execute("CREATE TABLE model_search_v1 (bad TEXT)")
    row = model("abc")
    CatalogSearch(db).publish([row], 0, None)
    assert row == model("abc")
    assert ModelCatalogDatabase(tmp_path).asset_root.parent.is_dir()


def test_search_index_repairs_without_touching_catalog(tmp_path: Path) -> None:
    """A missing optional index and two consumers of the same delta remain safe."""
    db = ModelCatalogDatabase(tmp_path)
    search = CatalogSearch(db, threshold=1)
    search.publish([model("a")], 0, None)
    with db.connect() as c:
        c.execute("DROP TABLE model_terms_v1")
    search.publish([model("a"), model("b")], 0, None)
    assert sorted(search.candidates(0, "night") or []) == ["a", "b"]
    with db.connect() as c:
        db.advance_revision(c, ["b"])
    for _ in range(2):
        row = model("b")
        search.publish([row], 1, 0)
        assert row["searchIndexed"] is True
    assert search.candidates(1, 'ni"ght') == []


def test_search_text_is_the_shared_projection(tmp_path: Path) -> None:
    """Publish the text the browser projects for a row the server never indexed."""
    search = CatalogSearch(ModelCatalogDatabase(tmp_path))
    rows = [dict(case["item"]) for case in VECTORS["searchText"]]
    search.publish(rows, 0, None)
    assert [row["searchText"] for row in rows] == [
        case["text"] for case in VECTORS["searchText"]
    ]


def test_index_starts_at_the_shared_large_library_size(tmp_path: Path) -> None:
    """Index a library from the size at which the browser starts asking for shortlists."""
    large = VECTORS["largeLibraryRows"]
    db = ModelCatalogDatabase(tmp_path)
    search = CatalogSearch(db)
    rows = [model(f"m{index}") for index in range(large - 1)]
    search.publish(rows, 0, None)
    assert "searchIndexed" not in rows[0]
    assert search.candidates(0, "sumi") is None
    rows = [*rows, model("last")]
    search.publish(rows, 0, None)
    assert all(row["searchIndexed"] is True for row in rows)
    assert len(search.candidates(0, "sumi") or []) == large


def test_shortlist_answers_only_within_the_shared_term_lengths(tmp_path: Path) -> None:
    """Answer for exactly the term lengths the browser asks about."""
    bounds = VECTORS["shortlistTermLength"]
    search = CatalogSearch(ModelCatalogDatabase(tmp_path), threshold=1)
    search.publish([model("a")], 0, None)
    assert search.candidates(0, "x" * (bounds["min"] - 1)) is None
    assert search.candidates(0, "x" * bounds["min"]) == []
    assert search.candidates(0, "x" * bounds["max"]) == []
    assert search.candidates(0, "x" * (bounds["max"] + 1)) is None
