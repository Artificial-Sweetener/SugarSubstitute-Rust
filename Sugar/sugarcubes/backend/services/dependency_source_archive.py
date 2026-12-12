#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
"""Install Registry-authoritative source archives transactionally."""

from __future__ import annotations

import os
import tempfile
import tomllib
import urllib.request
import zipfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path

from ..pack_install.archive import extract_registry_archive
from ..pack_install.entry_paths import EntryName, parse_entry
from ..pack_install.replacement import ReplacementPlan, TrackedReplacement
from ..pack_install.tracking import read_tracking
from .dependency_acquisition_diagnostics import dependency_acquisition_phase
from ..pack_install.repository_archive import extract_single_root_archive
from .dependency_registry_source import RegistrySource
from .dependency_python_requirements import DependencyPythonRequirementsInstaller
from .dependency_versions import classify_version

_DOWNLOAD_TIMEOUT_SECONDS = 120
_MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
ArchiveDownloader = Callable[[str, Path], None]


@dataclass(frozen=True, slots=True)
class SourceArchiveInstallResult:
    """Describe one verified Registry-source installation."""

    node_id: str
    version: str
    repository_url: str
    archive_url: str
    target_path: Path
    tracked_file_count: int


class TrustedSourceArchiveInstaller:
    """Install Registry-authoritative source without replacing unowned content."""

    def __init__(
        self,
        *,
        custom_nodes_root: Path,
        requirements_installer: DependencyPythonRequirementsInstaller,
        downloader: ArchiveDownloader | None = None,
    ) -> None:
        """Initialize trusted source installation boundaries."""

        self._custom_nodes_root = custom_nodes_root.resolve()
        self._requirements_installer = requirements_installer
        self._downloader = downloader or download_archive

    def install(
        self,
        *,
        extension: RegistrySource,
        version: str,
    ) -> SourceArchiveInstallResult:
        """Install verified source while retaining non-owned local data."""

        target_path = self._target_path(extension)
        old_tracked_files = read_tracking(target_path)
        if target_path.exists() and old_tracked_files is None:
            raise RuntimeError(
                f"Refusing to replace unowned custom-node folder: {target_path}"
            )
        if extension.package_url:
            archive_url, source_path, new_tracked_files, transaction = (
                self._validated_registry_package(extension=extension)
            )
        else:
            archive_url, source_path, transaction = self._validated_source(
                extension=extension,
                version=version,
            )
            new_tracked_files = tuple(
                parse_entry(path.as_posix())
                for path in tracked_source_files(source_path)
            )
        with transaction:
            with dependency_acquisition_phase(
                node_id=extension.node_id,
                operation="requirements_install",
                source="python",
            ):
                self._install_requirements(source_path, extension)
            with dependency_acquisition_phase(
                node_id=extension.node_id,
                operation="filesystem_apply",
                source="archive",
            ):
                _apply_source_transaction(
                    source_path=source_path,
                    target_path=target_path,
                    old_tracked_files=old_tracked_files or (),
                    new_tracked_files=new_tracked_files,
                    transaction_root=Path(transaction.name) / "transaction",
                    version=extension.package_version or version,
                )
        return SourceArchiveInstallResult(
            node_id=extension.node_id,
            version=extension.package_version or version,
            repository_url=extension.repository_url,
            archive_url=archive_url,
            target_path=target_path,
            tracked_file_count=sum(
                1 for entry in new_tracked_files if not entry.is_directory
            ),
        )

    def _validated_registry_package(
        self,
        *,
        extension: RegistrySource,
    ) -> tuple[
        str,
        Path,
        tuple[EntryName, ...],
        tempfile.TemporaryDirectory[str],
    ]:
        """Download and validate the exact package published by Comfy Registry."""

        transaction = tempfile.TemporaryDirectory(prefix="sugarcubes-registry-")
        transaction_root = Path(transaction.name)
        try:
            archive_path = transaction_root / "node.zip"
            source_path = transaction_root / "source"
            with dependency_acquisition_phase(
                node_id=extension.node_id,
                operation="archive_download",
                source="registry_artifact",
            ):
                self._downloader(extension.package_url, archive_path)
            with dependency_acquisition_phase(
                node_id=extension.node_id,
                operation="archive_extract",
                source="registry_artifact",
            ):
                tracked_files = extract_registry_archive(
                    archive_path, source_path
                ).entries
            with dependency_acquisition_phase(
                node_id=extension.node_id,
                operation="source_validate",
                source="registry_artifact",
            ):
                validate_source_identity(
                    source_path=source_path,
                    extension=extension,
                    version=extension.package_version,
                )
        except (OSError, RuntimeError, ValueError, zipfile.BadZipFile):
            transaction.cleanup()
            raise
        return extension.package_url, source_path, tracked_files, transaction

    def _validated_source(
        self,
        *,
        extension: RegistrySource,
        version: str,
    ) -> tuple[str, Path, tempfile.TemporaryDirectory[str]]:
        """Download candidates until one proves the requested source identity."""

        failures: list[Exception] = []
        for archive_url in extension.archive_urls(version):
            transaction = tempfile.TemporaryDirectory(prefix="sugarcubes-extension-")
            transaction_root = Path(transaction.name)
            try:
                archive_path = transaction_root / "source.zip"
                extracted_path = transaction_root / "source"
                with dependency_acquisition_phase(
                    node_id=extension.node_id,
                    operation="archive_download",
                    source="github_source",
                ):
                    self._downloader(archive_url, archive_path)
                with dependency_acquisition_phase(
                    node_id=extension.node_id,
                    operation="archive_extract",
                    source="github_source",
                ):
                    source_path = extract_single_root_archive(
                        archive_path=archive_path,
                        target_path=extracted_path,
                    )
                with dependency_acquisition_phase(
                    node_id=extension.node_id,
                    operation="source_validate",
                    source="github_source",
                ):
                    validate_source_identity(
                        source_path=source_path,
                        extension=extension,
                        version=version,
                    )
            except (OSError, RuntimeError, ValueError, zipfile.BadZipFile) as exc:
                failures.append(exc)
                transaction.cleanup()
                continue
            return archive_url, source_path, transaction
        if failures:
            raise RuntimeError(str(failures[-1])) from failures[-1]
        raise RuntimeError("Registry source exposes no usable archive.")

    def _target_path(self, extension: RegistrySource) -> Path:
        """Name a Registry-owned folder and reject names outside custom_nodes.

        A folder there that is a link is the folder it leads to.
        """

        target_path = Path(
            os.path.normpath(self._custom_nodes_root / extension.target_folder_name)
        )
        if not _is_relative_to(target_path, self._custom_nodes_root):
            raise RuntimeError("Registry source target escapes custom_nodes.")
        return target_path

    def _install_requirements(
        self,
        source_path: Path,
        extension: RegistrySource,
    ) -> None:
        """Install a conventional dependency declaration when the source has one."""

        requirements_path = source_path / extension.requirements_file
        if not requirements_path.is_file():
            return
        result = self._requirements_installer.install(requirements_path)
        if result.return_code != 0:
            detail = (result.stderr or result.stdout).strip()[-2000:]
            raise RuntimeError(
                f"Could not install {extension.project_name} requirements: {detail}"
            )


def download_archive(archive_url: str, target_path: Path) -> None:
    """Download a validated Registry repository URL with timeout and size bounds."""

    request = urllib.request.Request(
        archive_url,
        headers={"User-Agent": "SugarCubes"},
    )
    downloaded = 0
    with (
        urllib.request.urlopen(  # noqa: S310 - validated Registry provenance.
            request,
            timeout=_DOWNLOAD_TIMEOUT_SECONDS,
        ) as response,
        target_path.open("wb") as output,
    ):
        while chunk := response.read(1024 * 1024):
            downloaded += len(chunk)
            if downloaded > _MAX_ARCHIVE_BYTES:
                raise RuntimeError("Registry source archive exceeds the size limit.")
            output.write(chunk)


def validate_source_identity(
    *,
    source_path: Path,
    extension: RegistrySource,
    version: str,
) -> None:
    """Prove archive project, version, repository, and sentinels match policy."""

    if not (source_path / "__init__.py").is_file():
        raise RuntimeError(f"{extension.project_name} source has no __init__.py.")
    project, repository_url = _project_identity(source_path / "pyproject.toml")
    name = project.get("name")
    observed_version = project.get("version")
    if (
        not isinstance(name, str)
        or name.casefold() != extension.project_name.casefold()
        or _normalized_repository(repository_url)
        != _normalized_repository(extension.repository_url)
    ):
        raise RuntimeError(
            f"Source identity does not match {extension.node_id}@{version}."
        )
    if classify_version(version) == "semver" and observed_version != version:
        raise RuntimeError(
            f"Source identity does not match {extension.node_id}@{version}."
        )


def tracked_source_files(source_path: Path) -> tuple[Path, ...]:
    """Return release files Comfy ownership metadata should govern."""

    ignored_directories = {
        ".git",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
        "__pycache__",
        "artifacts",
        "node_modules",
        "tests",
    }
    return tuple(
        relative_path
        for file_path in sorted(source_path.rglob("*"))
        if file_path.is_file()
        for relative_path in (file_path.relative_to(source_path),)
        if relative_path.name != ".tracking"
        and not any(part in ignored_directories for part in relative_path.parts[:-1])
    )


def _project_identity(
    pyproject_path: Path,
) -> tuple[Mapping[str, object], str]:
    """Read validated project and repository values from release metadata."""

    try:
        payload = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as exc:
        raise RuntimeError("Registry source pyproject metadata is unreadable.") from exc
    project_value = payload.get("project")
    if not isinstance(project_value, Mapping):
        raise RuntimeError("Registry source pyproject has no project table.")
    urls_value = project_value.get("urls")
    repository_url = (
        urls_value.get("Repository") if isinstance(urls_value, Mapping) else ""
    )
    return project_value, repository_url if isinstance(repository_url, str) else ""


def _apply_source_transaction(
    *,
    source_path: Path,
    target_path: Path,
    old_tracked_files: tuple[EntryName, ...],
    new_tracked_files: tuple[EntryName, ...],
    transaction_root: Path,
    version: str,
) -> None:
    """Replace owned files through the install-format owner, rolling back on failure.

    A dependency starts as soon as it is installed, so the replacement is settled at
    once instead of waiting for the node pack's own first start.
    """

    target_preexisted = target_path.exists()
    replacement = TrackedReplacement(transaction_root)
    try:
        replacement.apply(
            ReplacementPlan(
                target=target_path,
                source=source_path,
                old_entries=old_tracked_files,
                new_entries=new_tracked_files,
                from_version="installed",
                to_version=version or "source",
            )
        )
    except (OSError, RuntimeError):
        if (
            not target_preexisted
            and target_path.is_dir()
            and not any(target_path.iterdir())
        ):
            target_path.rmdir()
        raise
    replacement.confirm()


def _normalized_repository(value: str) -> str:
    """Normalize trusted repository URLs for exact identity comparison."""

    return value.strip().rstrip("/").removesuffix(".git").casefold()


def _is_relative_to(path: Path, parent: Path) -> bool:
    """Return whether one resolved path is contained by another."""

    try:
        path.relative_to(parent)
    except ValueError:
        return False
    return True


__all__ = [
    "SourceArchiveInstallResult",
    "TrustedSourceArchiveInstaller",
    "download_archive",
    "tracked_source_files",
    "validate_source_identity",
]
