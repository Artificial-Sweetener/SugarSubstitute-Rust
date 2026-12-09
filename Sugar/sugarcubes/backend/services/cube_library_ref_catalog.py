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
"""Resolve the exact current and committed refs of a library cube."""

from __future__ import annotations

import json
from typing import Any, Mapping, Protocol

from ..responses import BackendError
from .cube_file_io import (
    compute_cube_content_hash,
    compute_cube_content_hash_bytes,
    format_timestamp,
    read_cube_payload,
)
from .cube_git_context import CubeGitContext, resolve_cube_git_context
from .cube_library_source_resolver import CubeLibrarySourceResolver
from .cube_metadata import (
    normalize_metadata_string,
)
from .tracked_repo_service import TrackedRepoService

CURRENT_REVISION_REF = "WORKTREE"


class CubeLibraryRefOwner(Protocol):
    """Describe the library operations required to resolve cube refs."""

    tracked_repo_service: TrackedRepoService
    sources: CubeLibrarySourceResolver


class CubeLibraryRefCatalog:
    """List and select the exact artifact refs one cube has in its working tree and history."""

    def __init__(self, library: CubeLibraryRefOwner) -> None:
        """Bind ref resolution to the library's repositories and sources."""

        self._library = library

    def refs(self, context: CubeGitContext) -> list[dict[str, Any]]:
        """Return the current ref followed by committed refs, newest first."""

        return [self.current_ref(context), *self.committed_refs(context)]

    def resolve_context(self, cube_id: str) -> CubeGitContext:
        """Resolve a cube ref context and verify the current file exists."""

        normalized = normalize_metadata_string(cube_id)
        if not normalized:
            raise BackendError("Cube id is required", status=400)
        context = resolve_cube_git_context(
            self._library.tracked_repo_service, normalized
        )
        if not context.cube_path.exists() or not context.cube_path.is_file():
            raise BackendError(f"Cube '{normalized}' not found", status=404)
        return context

    def current_ref(self, context: CubeGitContext) -> dict[str, Any]:
        """Build the exact ref for the current working-tree cube artifact."""

        payload, error = read_cube_payload(context.cube_path)
        if error or not payload:
            raise BackendError(error or "Cube could not be read", status=409)
        stat_info = context.cube_path.stat()
        return self.ref_payload(
            context,
            revision_ref=CURRENT_REVISION_REF,
            payload=payload,
            content_hash=compute_cube_content_hash(context.cube_path),
            current=True,
            committed=False,
            label="Current",
            timestamp=format_timestamp(stat_info.st_mtime),
        )

    def committed_refs(self, context: CubeGitContext) -> list[dict[str, Any]]:
        """Return exact refs for committed cube artifacts in git history."""

        if not (context.repo_root / ".git").exists():
            return []
        try:
            history = self._library.tracked_repo_service.history_for_path(
                repo_root=context.repo_root,
                repo_relative_path=context.repo_relative_path,
            )
        except RuntimeError as exc:
            message = str(exc)
            if (
                "does not have any commits yet" in message
                or "unknown revision" in message
            ):
                return []
            raise BackendError("Failed to list cube refs", status=500) from exc

        refs: list[dict[str, Any]] = []
        for commit in history:
            revision_ref = commit.commit_id
            payload_text = self.show_cube(context, revision_ref)
            payload = self.read_revision_payload(payload_text)
            refs.append(
                self.ref_payload(
                    context,
                    revision_ref=revision_ref,
                    payload=payload,
                    content_hash=compute_cube_content_hash_bytes(
                        payload_text.encode("utf-8")
                    ),
                    current=False,
                    committed=True,
                    label=revision_ref[:7],
                    timestamp=commit.committed_at,
                    subject=commit.message.splitlines()[0],
                )
            )
        return refs

    def ref_payload(
        self,
        context: CubeGitContext,
        *,
        revision_ref: str,
        payload: Mapping[str, Any],
        content_hash: str,
        current: bool,
        committed: bool,
        label: str,
        timestamp: str,
        subject: str = "",
    ) -> dict[str, Any]:
        """Build one backend-facing exact cube ref payload."""

        return {
            "cubeId": normalize_metadata_string(payload.get("cube_id"))
            or context.cube_id,
            "version": normalize_metadata_string(payload.get("version")),
            "contentHash": content_hash,
            "revisionRef": revision_ref,
            "label": label,
            "current": current,
            "committed": committed,
            "timestamp": timestamp,
            "source": self.source_metadata(context),
            "subject": subject,
        }

    def select_ref(
        self,
        context: CubeGitContext,
        *,
        revision_ref: str,
        content_hash: str,
        version: str,
    ) -> dict[str, Any]:
        """Select one exact cube ref or fail closed with typed details."""

        refs = self.refs(context)
        matches = refs
        exact_selector_present = bool(revision_ref or content_hash)
        if revision_ref:
            matches = [ref for ref in matches if ref.get("revisionRef") == revision_ref]
            if not matches:
                raise BackendError(
                    "Cube revision ref was not found.",
                    status=404,
                    details={"cube_id": context.cube_id, "revision_ref": revision_ref},
                )
        if content_hash:
            matches = [ref for ref in matches if ref.get("contentHash") == content_hash]
            if not matches:
                if revision_ref:
                    raise BackendError(
                        "Cube revision ref and content hash do not identify the same artifact.",
                        status=409,
                        details={
                            "cube_id": context.cube_id,
                            "revision_ref": revision_ref,
                            "content_hash": content_hash,
                        },
                    )
                raise BackendError(
                    "Cube content hash was not found.",
                    status=404,
                    details={"cube_id": context.cube_id, "content_hash": content_hash},
                )
        if version:
            matches = [ref for ref in matches if ref.get("version") == version]
            if not matches:
                if exact_selector_present:
                    raise BackendError(
                        "Cube exact selector and version guard do not identify the same artifact.",
                        status=409,
                        details={
                            "cube_id": context.cube_id,
                            "revision_ref": revision_ref,
                            "content_hash": content_hash,
                            "version": version,
                        },
                    )
                raise BackendError(
                    "Cube version was not found.",
                    status=404,
                    details={"cube_id": context.cube_id, "version": version},
                )
            if not exact_selector_present:
                return matches[0]
        if not revision_ref and not content_hash and not version:
            return refs[0]
        if len(matches) == 1:
            return matches[0]
        raise BackendError(
            "Cube version selector is ambiguous.",
            status=409,
            details={
                "cube_id": context.cube_id,
                "version": version,
                "matches": matches,
            },
        )

    def read_revision_payload(self, payload_text: str) -> Mapping[str, Any]:
        """Parse one git-show cube payload."""

        try:
            payload = json.loads(payload_text)
        except json.JSONDecodeError as exc:
            raise BackendError(
                "Revision payload is not valid JSON", status=500
            ) from exc
        if not isinstance(payload, Mapping):
            raise BackendError("Revision payload is not a JSON object", status=500)
        return payload

    def show_cube(self, context: CubeGitContext, revision_ref: str) -> str:
        """Read one cube artifact from git history."""

        try:
            return self._library.tracked_repo_service.read_file_at_revision(
                repo_root=context.repo_root,
                revision=revision_ref,
                repo_relative_path=context.repo_relative_path,
            )
        except RuntimeError as exc:
            raise BackendError("Failed to load cube revision", status=500) from exc

    def source_metadata(self, context: CubeGitContext) -> dict[str, Any]:
        """Build source metadata directly from resolved cube ownership context."""

        if context.source_kind == "github":
            tracked = self._library.tracked_repo_service.get_repo(
                context.owner, context.repo
            )
            return {
                "kind": "github",
                "repoRef": f"{context.owner}/{context.repo}",
                "owner": context.owner,
                "repo": context.repo,
                "branch": tracked.branch,
                "path": context.repo_relative_path,
                "localHeadSha": self._library.sources.local_head_sha(tracked),
                "remoteHeadSha": tracked.remote_head_sha,
                "dirty": self._library.sources.is_repo_path_dirty(
                    context.repo_root, context.repo_relative_path
                ),
            }
        return self._library.sources.local_source_metadata(
            namespace=context.namespace,
            source_path=context.repo_relative_path,
            repo_root=context.repo_root,
            repo_relative_path=context.repo_relative_path,
        )
