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
"""Maintain disposable, revision-bound search rows alongside installed model identities."""

from __future__ import annotations

from collections.abc import Sequence
import hashlib
import logging
import sqlite3

from .catalog_database import ModelCatalogDatabase

_LOGGER = logging.getLogger(__name__)

# The browser holds the same three values, pinned to these by the shared search vectors in
# tests/model_library/support/model_search_vectors.json.
LARGE_LIBRARY_ROWS = 4096
SHORTLIST_TERM_MIN = 3  # A trigram index holds nothing shorter.
SHORTLIST_TERM_MAX = 256


def _fields(item: dict[str, object]) -> str:
    """Project the picker labels, aliases, paths and trained words in display order."""

    def values(key: str) -> list[str]:
        data = item.get(key)
        return [str(v) for v in data] if isinstance(data, list) else []

    traits = item.get("traits")
    family = traits.get("familyName") if isinstance(traits, dict) else None
    return " ".join(
        [
            str(item.get("title", "")),
            str(item.get("version", "")),
            str(item["value"]),
            *values("aliases"),
            str(item.get("relativePath", "")),
            str(item.get("folder", "")),
            str(item.get("baseModel", "")),
            str(family or ""),
            *values("trainedWords"),
            *values("tags"),
        ]
    ).replace("\\", "/")


class CatalogSearch:
    """The catalog is authoritative. An absent or stale accelerator always permits local search."""

    def __init__(
        self, database: ModelCatalogDatabase, threshold: int = LARGE_LIBRARY_ROWS
    ) -> None:
        """Keep small catalogs on the compact local scan."""
        self._db = database
        self._threshold = threshold

    def publish(
        self,
        models: Sequence[dict[str, object]],
        revision: int,
        previous: int | None,
        removed: Sequence[str] = (),
    ) -> None:
        """Reuse normalized rows and publish changes only for the revision that supplied them."""
        try:
            records = {str(item["id"]): _fields(item) for item in models}
            with self._db.connect() as c:
                c.execute("BEGIN IMMEDIATE")
                if self._db.revision(c) != revision:
                    return
                c.execute(
                    "CREATE TABLE IF NOT EXISTS model_search_v1(id TEXT PRIMARY KEY, fingerprint BLOB NOT NULL, body TEXT NOT NULL)"
                )
                c.execute(
                    "CREATE TABLE IF NOT EXISTS model_search_state_v1(singleton INTEGER PRIMARY KEY, revision INTEGER, indexed INTEGER)"
                )
                state = c.execute(
                    "SELECT revision,indexed FROM model_search_state_v1 WHERE singleton=1"
                ).fetchone()
                if previous is not None and (
                    not state or state[0] not in (previous, revision)
                ):
                    return
                if (
                    previous is None
                    and state
                    and state[1]
                    and not c.execute(
                        "SELECT 1 FROM sqlite_master WHERE name='model_terms_v1'"
                    ).fetchone()
                ):
                    for action in ("INSERT", "DELETE", "UPDATE"):
                        c.execute(f"DROP TRIGGER IF EXISTS model_terms_{action}_v1")
                texts = self._sync(c, records, None if previous is None else removed)
                indexed = self._update_index(c, revision, state)
            for item in models:
                item["searchText"] = texts[str(item["id"])]
                if indexed:
                    item["searchIndexed"] = True
        except (sqlite3.Error, OSError, UnicodeError):
            _LOGGER.warning(
                "Search cache unavailable; using local model fields", exc_info=True
            )

    def _sync(
        self,
        c: sqlite3.Connection,
        records: dict[str, str],
        removed: Sequence[str] | None,
    ) -> dict[str, str]:
        """Compare only named rows on a delta; a full read reconciles changes made by older hosts."""
        if removed is None:
            known = {
                r[0]: (r[1], r[2])
                for r in c.execute("SELECT id,fingerprint,body FROM model_search_v1")
            }
            removed = tuple(known.keys() - records.keys())
        else:
            known = {}
            for identity in records:
                row = c.execute(
                    "SELECT fingerprint,body FROM model_search_v1 WHERE id=?",
                    (identity,),
                ).fetchone()
                if row:
                    known[identity] = (row[0], row[1])
        c.executemany("DELETE FROM model_search_v1 WHERE id=?", ((v,) for v in removed))
        texts = {}
        for identity, raw in records.items():
            fingerprint = hashlib.blake2s(raw.encode(), digest_size=16).digest()
            held = known.get(identity)
            if held and held[0] == fingerprint:
                texts[identity] = held[1]
                continue
            body = raw.lower()
            c.execute(
                "INSERT INTO model_search_v1 VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET fingerprint=excluded.fingerprint,body=excluded.body",
                (identity, fingerprint, body),
            )
            texts[identity] = body
        return texts

    def _update_index(
        self, c: sqlite3.Connection, revision: int, state: sqlite3.Row | None
    ) -> bool:
        """Install a trigram index only once the library warrants it. Triggers follow changed rows."""
        indexed: bool = (
            c.execute("SELECT count(*) FROM model_search_v1").fetchone()[0]
            >= self._threshold
        )
        if state and state[1] and not indexed:
            for action in ("INSERT", "DELETE", "UPDATE"):
                c.execute(f"DROP TRIGGER IF EXISTS model_terms_{action}_v1")
            c.execute("DROP TABLE IF EXISTS model_terms_v1")
        if indexed and (
            not state
            or not state[1]
            or not c.execute(
                "SELECT 1 FROM sqlite_master WHERE name='model_terms_v1'"
            ).fetchone()
        ):
            c.execute(
                """CREATE VIRTUAL TABLE IF NOT EXISTS model_terms_v1 USING fts5(body,content='model_search_v1',tokenize='trigram case_sensitive 1')"""
            )
            for action in ("INSERT", "DELETE", "UPDATE"):
                remove = (
                    "INSERT INTO model_terms_v1(model_terms_v1,rowid,body) VALUES('delete',old.rowid,old.body);"
                    if action != "INSERT"
                    else ""
                )
                add = (
                    "INSERT INTO model_terms_v1(rowid,body) VALUES(new.rowid,new.body);"
                    if action != "DELETE"
                    else ""
                )
                c.execute(
                    f"CREATE TRIGGER IF NOT EXISTS model_terms_{action}_v1 AFTER {action} ON model_search_v1 BEGIN {remove}{add} END"
                )
            c.execute("INSERT INTO model_terms_v1(model_terms_v1) VALUES('rebuild')")
        if not state or state[0] != revision or state[1] != indexed:
            c.execute(
                "INSERT OR REPLACE INTO model_search_state_v1 VALUES(1,?,?)",
                (revision, indexed),
            )
        return indexed

    def candidates(self, revision: int, term: str) -> list[str] | None:
        """Read a literal substring shortlist only if both generations match."""
        if not SHORTLIST_TERM_MIN <= len(term) <= SHORTLIST_TERM_MAX or "\0" in term:
            return None
        try:
            with self._db.connect() as c:
                c.execute("BEGIN")
                if (
                    self._db.revision(c) != revision
                    or not c.execute(
                        "SELECT 1 FROM model_search_state_v1 WHERE singleton=1 AND revision=? AND indexed=1",
                        (revision,),
                    ).fetchone()
                ):
                    return None
                literal = '"' + term.replace('"', '""') + '"'
                return [
                    row[0]
                    for row in c.execute(
                        "SELECT id FROM model_search_v1 WHERE rowid IN (SELECT rowid FROM model_terms_v1 WHERE model_terms_v1 MATCH ?)",
                        (literal,),
                    )
                ]
        except (sqlite3.Error, OSError, UnicodeError):
            return None
