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
"""Prove provider cache actions through the real runtime and durable stores."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
import hashlib
from pathlib import Path

import pytest

from sugarcubes.model_library.application.credential_service import (
    CredentialStorageStatus,
)
from sugarcubes.model_library.infrastructure.enrichment_cache import (
    SqliteModelEnrichmentCache,
)
from sugarcubes.model_library.domain.provider_models import ProviderModelVersion
from sugarcubes.model_library.infrastructure.runtime import ModelLibraryRuntime
from tests.model_library.support.enrichment import ObservedProvider
from tests.model_library.support.model_roots import FixtureFileRoots
from tests.model_library.support.thumbnail_freshness import (
    PreparedFixturePreviews,
    fixture_provider_version,
)
from tests.support.no_progress import await_outcome


@pytest.mark.parametrize("found", (False, True))
@pytest.mark.parametrize("action", ("clear_thumbnails", "clear_metadata", "refresh"))
def test_cache_actions_preserve_file_evidence_and_reference_decision_states(
    tmp_path: Path, found: bool, action: str
) -> None:
    """Keep clearing distinct from refreshing, including durable confirmed misses."""
    (tmp_path / "fixture.safetensors").write_bytes(b"small cache fixture")
    provider = ObservedProvider(fixture_provider_version() if found else None)
    runtime = ModelLibraryRuntime(
        FixtureFileRoots(tmp_path), enrichment_provider=provider
    )
    previews = PreparedFixturePreviews(runtime.assets)
    runtime = ModelLibraryRuntime(
        FixtureFileRoots(tmp_path),
        enrichment_provider=provider,
        enrichment_previews=previews,
    )
    runtime.catalog.refresh()
    initial = runtime.repository.list_entries()[0]
    cache = SqliteModelEnrichmentCache(
        runtime.repository.asset_root.parent / "enrichment-cache.sqlite3"
    )

    async def exercise() -> None:
        """Observe the maintenance job without starting scans or model execution."""
        enriched = await runtime.refresh_metadata(initial.evidence.location_id)
        await runtime.jobs.wait(enriched.job_id)
        assert enriched.status == "completed"
        before = await runtime.civitai_cache.summary()
        assert before.provider_record_count == int(found)
        revision = runtime.repository.revision()
        # Hold the queued refresh until the committed maintenance snapshot is observed.
        async with runtime.automatic_enrichment.pause():
            job = runtime.cache_actions.start(action)
            await await_outcome(runtime.jobs.wait(job.job_id))
            assert job.status == "completed", job.error
            assert runtime.repository.revision() > revision
            entry = runtime.repository.list_entries()[0]
            assert entry.evidence == initial.evidence
            assert entry.sha256 is not None
            record = cache.read(entry.evidence)
            after = await runtime.civitai_cache.summary()
            assert provider.hashes == [entry.sha256]
            assert runtime.automatic_enrichment.status()["queued"] == int(
                action == "refresh"
            )
        if action == "clear_metadata":
            assert record is None and entry.metadata is None
            assert after.provider_record_count == 0
        else:
            assert record is not None
            assert after.provider_record_count == int(found)
        if action == "clear_thumbnails":
            assert record is not None
            assert record.metadata is None or record.metadata.thumbnails == ()
            assert after.thumbnail_source_count == 0
            assert after.thumbnail_variant_count == 0
            assert after.thumbnail_bytes == 0
            assert entry.metadata is None or entry.metadata.thumbnails == ()
        if action == "refresh":

            async def refreshed() -> None:
                """Observe the requested refresh even though the prior durable decision is still fresh."""
                while len(provider.hashes) < 2:
                    await asyncio.sleep(0)
                active = runtime.jobs.active(
                    f"metadata-refresh:{entry.evidence.location_id}"
                )
                if active is not None:
                    await runtime.jobs.wait(active.job_id)

            await await_outcome(refreshed())
            assert provider.hashes == [entry.sha256, entry.sha256]
        await runtime.automatic_enrichment.close()
        await runtime.jobs.close()

    asyncio.run(exercise())


@pytest.mark.parametrize("trigger", ("cache_action", "credential", "lookup_enabled"))
def test_catch_up_recovers_only_a_completed_miss_and_reads_usage_during_ingest(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    trigger: str,
) -> None:
    """Keep a positive record and allow committed summary reads during a blocked lookup."""
    monkeypatch.delenv("CIVITAI_API_KEY", raising=False)
    for name in ("found", "missing"):
        (tmp_path / (name + ".safetensors")).write_bytes(name.encode())
    found = hashlib.sha256(b"found").hexdigest()
    missed = hashlib.sha256(b"missing").hexdigest()

    async def exercise() -> None:
        started = asyncio.Event()
        released = asyncio.Event()

        class Provider(ObservedProvider):
            async def lookup(
                self,
                sha256: str,
                kind: str,
                weights_hash: Callable[[], Awaitable[str | None]],
                *,
                ask_again: bool = False,
            ) -> tuple[ProviderModelVersion, ...]:
                self.hashes.append(sha256)
                if sha256 == found:
                    return (fixture_provider_version(preview=False),)
                if self.hashes.count(missed) == 1:
                    return ()
                started.set()
                await released.wait()
                return (fixture_provider_version(preview=False),)

        class Credentials:
            key: str | None = None

            def status(self) -> CredentialStorageStatus:
                """Support ephemeral test credentials."""
                return CredentialStorageStatus(True, "fixture")

            def load_api_key(self) -> str | None:
                """Return the current synthetic credential."""
                return self.key

            def save_api_key(self, api_key: str) -> None:
                """Change the synthetic credential without contacting a provider."""
                self.key = api_key

            def clear_api_key(self) -> None:
                """Remove the synthetic credential."""
                self.key = None

        provider = Provider()
        runtime = ModelLibraryRuntime(
            FixtureFileRoots(tmp_path),
            enrichment_provider=provider,
            credential_store=Credentials(),
        )
        try:
            runtime.catalog.refresh()
            identities = {
                entry.evidence.file_title: entry.evidence.location_id
                for entry in runtime.repository.list_entries()
            }
            for identity in identities.values():
                await runtime.jobs.wait(
                    (await runtime.refresh_metadata(identity)).job_id
                )
            assert provider.hashes.count(found) == provider.hashes.count(missed) == 1
            if trigger == "cache_action":
                retry = runtime.cache_actions.start("retry_misses")
                await await_outcome(runtime.jobs.wait(retry.job_id))
                assert retry.status == "completed"
            elif trigger == "credential":
                runtime.automatic_enrichment.start()
                await runtime.credentials.save("synthetic-key")
                await runtime.credentials.save("  synthetic-key  ")
            else:
                runtime.automatic_enrichment.start()
                runtime.preferences.configure({"metadata_lookup_enabled": False})
                runtime.preferences.configure({"metadata_lookup_enabled": True})
                runtime.preferences.configure({"metadata_lookup_enabled": True})
            await await_outcome(started.wait())
            assert (
                await await_outcome(runtime.civitai_cache.summary())
            ).provider_record_count == 1
            assert (
                provider.hashes.count(found) == 1 and provider.hashes.count(missed) == 2
            )
            released.set()
            active = runtime.jobs.active("metadata-refresh:" + identities["missing"])
            if active is not None:
                await await_outcome(runtime.jobs.wait(active.job_id))
            assert all(
                not runtime.owed_work.can_retry_miss(entry, "civitai")
                for entry in runtime.repository.list_entries()
            )
            assert (await runtime.civitai_cache.summary()).provider_record_count == 2
        finally:
            released.set()
            await runtime.automatic_enrichment.close()
            await runtime.jobs.close()

    asyncio.run(exercise())
