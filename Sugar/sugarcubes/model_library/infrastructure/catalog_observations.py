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
"""Extend catalog observations while preserving the original positional writer schemas."""

from __future__ import annotations

import sqlite3

OBSERVED_MODEL_FILES = """
    SELECT f.*, COALESCE(o.file_key, '') AS file_key,
        COALESCE(o.choice_aliases, '[]') AS choice_aliases
    FROM model_files f
    LEFT JOIN model_file_observations o ON o.id=f.id AND o.size_bytes=f.size_bytes
        AND o.modified_ns=f.modified_ns
"""


def migrate_catalog_observations(connection: sqlite3.Connection) -> None:
    """Preserve extra evidence from the interim build and restore legacy writer shapes."""
    statements = (
        """CREATE TABLE IF NOT EXISTS model_file_observations (
            id TEXT PRIMARY KEY, size_bytes INTEGER NOT NULL, modified_ns INTEGER NOT NULL,
            file_key TEXT NOT NULL, choice_aliases TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS model_architecture_details (
            id TEXT PRIMARY KEY, signature TEXT NOT NULL, source TEXT NOT NULL,
            family TEXT NOT NULL, training_hash TEXT NOT NULL, layout TEXT NOT NULL,
            variant TEXT NOT NULL
        )""",
        """CREATE TRIGGER IF NOT EXISTS model_file_observations_cleanup
            AFTER DELETE ON model_files BEGIN
                DELETE FROM model_file_observations WHERE id=OLD.id;
            END""",
        """CREATE TRIGGER IF NOT EXISTS model_architecture_details_cleanup
            AFTER DELETE ON model_architectures BEGIN
                DELETE FROM model_architecture_details WHERE id=OLD.id;
            END""",
        "CREATE INDEX IF NOT EXISTS model_architecture_training ON model_architecture_details(training_hash)",
    )
    for statement in statements:
        connection.execute(statement)

    file_fields = ("file_key", "choice_aliases")
    file_columns = _columns(connection, "model_files")
    if file_columns.intersection(file_fields):
        file_key = "file_key" if "file_key" in file_columns else "''"
        aliases = "choice_aliases" if "choice_aliases" in file_columns else "'[]'"
        connection.execute(
            "INSERT OR REPLACE INTO model_file_observations "
            f"SELECT id,size_bytes,modified_ns,{file_key},{aliases} FROM model_files"
        )
        _drop_columns(connection, "model_files", file_fields, file_columns)

    detail_fields = ("source", "family", "training_hash", "layout", "variant")
    architecture_columns = _columns(connection, "model_architectures")
    if architecture_columns.intersection(detail_fields):
        expressions = ",".join(
            field if field in architecture_columns else "''" for field in detail_fields
        )
        connection.execute(
            "INSERT OR REPLACE INTO model_architecture_details "
            f"SELECT id,signature,{expressions} FROM model_architectures"
        )
        connection.execute("DROP INDEX IF EXISTS model_training_hash")
        _drop_columns(
            connection, "model_architectures", detail_fields, architecture_columns
        )


def _columns(connection: sqlite3.Connection, table: str) -> set[str]:
    return {str(row[1]) for row in connection.execute(f"PRAGMA table_info({table})")}


def _drop_columns(
    connection: sqlite3.Connection,
    table: str,
    fields: tuple[str, ...],
    columns: set[str],
) -> None:
    for field in fields:
        if field in columns:
            connection.execute(f"ALTER TABLE {table} DROP COLUMN {field}")
