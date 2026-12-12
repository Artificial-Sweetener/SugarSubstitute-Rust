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
"""Prove architecture evidence stays independent, cached, and tied to exact file observations."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
import json
import os
import sqlite3
import struct
import pytest

from sugarcubes.model_library.application.architecture_service import (
    ModelArchitectureService,
)
from sugarcubes.model_library.domain.architecture import ModelArchitecture
from sugarcubes.model_library.domain.models import ModelEvidence, ModelMetadata
from sugarcubes.model_library.infrastructure.architecture_store import (
    SqliteModelArchitectures,
)
from sugarcubes.model_library.infrastructure.catalog_store import (
    SqliteModelCatalogRepository,
)
from sugarcubes.model_library.infrastructure.model_architecture_reader import (
    ApprovedModelArchitecture,
)
from sugarcubes.model_library.infrastructure.comfy_architecture_detector import (
    ComfyArchitectureDetector,
)
from sugarcubes.model_library.infrastructure.relationship_catalog import (
    model_relationships,
)
from tests.model_library.support.model_roots import FixtureFileRoots


@pytest.mark.parametrize("interim_schema", (False, True))
def test_catalog_can_be_written_after_rollback(
    tmp_path: Path, interim_schema: bool
) -> None:
    """Preserve observations while allowing the pre-change positional statements."""
    repo = SqliteModelCatalogRepository(tmp_path)
    evidence = ModelEvidence(
        "loras",
        "private.safetensors",
        "root",
        "private.safetensors",
        120,
        200,
        "drive:file",
        ("linked/private.safetensors",),
    )
    architecture = ModelArchitecture(
        "Anima", "Anima", "lora_tensor_shapes", "Anima", "a" * 64, "kohya", "2.9B"
    )
    repo.reconcile((evidence,), None)
    store = SqliteModelArchitectures(repo.database)
    assert store.save(evidence, "new-signature", architecture)
    database = repo.asset_root.parent / "catalog.sqlite3"
    with sqlite3.connect(database) as legacy:
        if interim_schema:
            legacy.execute(
                "ALTER TABLE model_files ADD COLUMN file_key TEXT NOT NULL DEFAULT ''"
            )
            legacy.execute(
                "ALTER TABLE model_files ADD COLUMN choice_aliases TEXT NOT NULL DEFAULT '[]'"
            )
            legacy.execute(
                "UPDATE model_files SET file_key=?,choice_aliases=?",
                (evidence.file_key, json.dumps(evidence.aliases)),
            )
            for name in ("source", "family", "training_hash", "layout", "variant"):
                legacy.execute(
                    f"ALTER TABLE model_architectures ADD COLUMN {name} TEXT NOT NULL DEFAULT ''"
                )
                legacy.execute(
                    f"UPDATE model_architectures SET {name}=?",
                    (getattr(architecture, name),),
                )
            legacy.execute(
                "CREATE INDEX model_training_hash ON model_architectures(training_hash)"
            )
            legacy.execute("DELETE FROM model_file_observations")
            legacy.execute("DELETE FROM model_architecture_details")

    reopened = SqliteModelCatalogRepository(tmp_path)
    saved = reopened.find_entry(evidence.location_id)
    assert saved is not None
    assert saved.evidence == evidence
    assert saved.architecture == architecture

    with sqlite3.connect(database) as legacy:
        identity = evidence.location_id
        legacy.execute(
            "INSERT OR REPLACE INTO model_files VALUES (?,?,?,?,?,?,?,?)",
            (
                identity,
                evidence.kind,
                evidence.value,
                evidence.root_id,
                evidence.relative_path,
                130,
                210,
                None,
            ),
        )
        legacy.execute(
            "INSERT OR REPLACE INTO model_architectures VALUES (?,?,?,?,?,?)",
            (identity, 130, 210, "old-signature", "SDXL", "SDXL"),
        )
        assert legacy.execute("PRAGMA integrity_check").fetchone() == ("ok",)

    changed = reopened.find_entry(evidence.location_id)
    assert changed is not None
    assert changed.evidence.file_key == ""
    assert changed.evidence.aliases == ()
    assert changed.architecture == ModelArchitecture("SDXL", "SDXL")
    assert not SqliteModelArchitectures(reopened.database).save(
        evidence, "obsolete", architecture
    )


class ObservedArchitectureReader:
    """Observe file inspections separately from indexed metadata reads."""

    signature = "comfy-test-v1"
    lora_signature = "lora-header-test-v1"

    def __init__(self) -> None:
        """Start with no weight inspections."""
        self.calls = 0
        self.result: ModelArchitecture | None = ModelArchitecture("SDXL", "SDXL")

    def inspect(self, evidence: ModelEvidence) -> ModelArchitecture | None:
        """Return the injected host detector result for one observation."""
        self.calls += 1
        return self.result


@pytest.mark.parametrize("kind", ["checkpoints", "diffusion_models", "unet", "loras"])
@pytest.mark.parametrize(
    "extension", ["safetensors", "sft", "ckpt", "pt", "pt2", "bin", "pth", "pkl"]
)
def test_all_core_model_containers_reach_architecture_inspection(
    tmp_path: Path, kind: str, extension: str
) -> None:
    """Avoid silently excluding core Comfy model formats or the legacy UNet folder alias."""
    repository = SqliteModelCatalogRepository(tmp_path)
    repository.reconcile(
        (
            ModelEvidence(
                kind, f"model.{extension}", "root", f"model.{extension}", 100, 1
            ),
        ),
        None,
    )
    reader = ObservedArchitectureReader()
    assert (
        ModelArchitectureService(
            repository, SqliteModelArchitectures(repository.database), reader
        ).refresh(None)
        == 1
    )
    assert reader.calls == 1


def test_components_and_optional_custom_nodes_are_not_core_model_inspections(
    tmp_path: Path,
) -> None:
    """Keep core architecture inspection independent of optional GGUF custom nodes."""
    repository = SqliteModelCatalogRepository(tmp_path)
    repository.reconcile(
        tuple(
            ModelEvidence(
                kind, "model.safetensors", "root", "model.safetensors", 100, 1
            )
            for kind in ("clip", "vae", "unet_gguf")
        ),
        None,
    )
    reader = ObservedArchitectureReader()
    assert (
        ModelArchitectureService(
            repository, SqliteModelArchitectures(repository.database), reader
        ).refresh(None)
        == 0
    )
    assert reader.calls == 0


def test_architecture_survives_provider_edits_and_reuses_persisted_cache(
    tmp_path: Path,
) -> None:
    """Retain tensor evidence independently of labels and skip repeated header IO."""
    repository = SqliteModelCatalogRepository(tmp_path)
    evidence = ModelEvidence(
        "checkpoints", "model.safetensors", "root", "model.safetensors", 100, 1
    )
    repository.reconcile((evidence,), None)
    reader = ObservedArchitectureReader()
    service = ModelArchitectureService(
        repository, SqliteModelArchitectures(repository.database), reader
    )
    assert service.refresh(None) == 1
    assert service.refresh(None) == 0
    assert reader.calls == 1
    repository.save_fingerprint(evidence, "a" * 64)
    repository.save_user_metadata(
        "a" * 64, ModelMetadata("Illustrious", base_model="Illustrious")
    )
    entry = repository.find_entry(evidence.location_id)
    assert entry is not None
    assert entry.to_payload()["architecture"] == {
        "base": "SDXL",
        "comfyClass": "SDXL",
        "source": "comfy_tensor_shapes",
    }
    assert entry.to_payload()["baseModel"] == "Illustrious"
    reopened = SqliteModelCatalogRepository(tmp_path)
    assert (
        ModelArchitectureService(
            reopened, SqliteModelArchitectures(reopened.database), reader
        ).refresh(None)
        == 0
    )
    assert reader.calls == 1


def test_changed_file_and_detector_invalidate_known_and_unknown_results(
    tmp_path: Path,
) -> None:
    """Reject stale publications and repeat classification after file or detector changes."""
    repository = SqliteModelCatalogRepository(tmp_path)
    old = ModelEvidence(
        "diffusion_models", "model.safetensors", "root", "model.safetensors", 100, 1
    )
    repository.reconcile((old,), None)
    store = SqliteModelArchitectures(repository.database)
    reader = ObservedArchitectureReader()
    service = ModelArchitectureService(repository, store, reader)
    service.refresh(None)
    changed = replace(old, modified_ns=2)
    repository.reconcile((changed,), None)
    entry = repository.find_entry(old.location_id)
    assert entry is not None and entry.architecture is None
    assert not store.save(old, reader.signature, reader.result)
    reader.result = None
    service.refresh(None)
    service.refresh(None)
    assert reader.calls == 2
    reader.signature = "comfy-test-v2"
    reader.result = ModelArchitecture("SDXL", "SDXLRefiner")
    service.refresh(None)
    assert reader.calls == 3
    repository.reconcile((), None)
    assert not store.save(changed, reader.signature, reader.result)


def test_private_lora_uses_tensors_and_reclassifies_same_stamp_replacement(
    tmp_path: Path,
) -> None:
    """Read only approved headers and never carry stale lineage across physical replacement."""
    roots = FixtureFileRoots(tmp_path)
    path = tmp_path / "card.safetensors"
    replacement = tmp_path / "stage.partial"

    def write_header(
        target: Path, key: str, shape: list[int], metadata: dict[str, str]
    ) -> None:
        header = (
            json.dumps(
                {
                    "__metadata__": metadata,
                    key: {"dtype": "F16", "shape": shape, "data_offsets": [0, 0]},
                }
            )
            .encode()
            .ljust(512)
        )
        target.write_bytes(struct.pack("<Q", len(header)) + header)

    write_header(
        path,
        "transformer.single_transformer_blocks.0.proj.lora_A.weight",
        [16, 3072],
        {"ss_base_model_version": "sd_1.5"},
    )
    repository = SqliteModelCatalogRepository(tmp_path)
    reader = ApprovedModelArchitecture(roots, ComfyArchitectureDetector())
    store = SqliteModelArchitectures(repository.database)
    service = ModelArchitectureService(repository, store, reader)
    previous = roots.list_files()[0]
    repository.reconcile((previous,), None)
    assert service.refresh(None) == 1
    assert service.refresh(None) == 0
    entry = repository.list_entries()[0]
    assert entry.metadata is None and entry.architecture is not None
    assert (entry.architecture.base, entry.architecture.source) == (
        "FLUX",
        "lora_tensor_shapes",
    )

    training_hash = "a" * 64
    write_header(
        replacement,
        "lora_unet_down_blocks_2_attention_attn2_to_k.lora_down.weight",
        [4, 2048],
        {
            "ss_base_model_version": "sdxl_base_v1-0",
            "ss_new_sd_model_hash": training_hash,
        },
    )
    os.utime(replacement, ns=(previous.modified_ns, previous.modified_ns))
    replacement.replace(path)
    updated = roots.list_files()[0]
    assert (
        updated.size_bytes == previous.size_bytes
        and updated.modified_ns == previous.modified_ns
    )
    assert updated.file_key != previous.file_key
    repository.reconcile((updated,), None)
    assert not store.save(previous, reader.lora_signature, entry.architecture)
    assert service.refresh(None) == 1
    current = repository.list_entries()[0].architecture
    assert (
        current is not None
        and current.base == "SDXL"
        and current.training_hash == training_hash
    )
    relationships = model_relationships()
    assert relationships.traits(None, current, "loras")["family"] == ""
    assert (
        relationships.traits(None, current, "loras", training_base="Illustrious")[
            "familySource"
        ]
        == "training_checkpoint_hash"
    )
    mislabeled = relationships.traits(
        ModelMetadata("Wrong label", base_model="Flux.1 D"), current, "loras"
    )
    assert mislabeled["architecture"] == "SDXL" and mislabeled["family"] == ""


@pytest.mark.parametrize(
    ("spec", "blocks", "training", "variant", "needed"),
    [
        ("anima-preview/lora", range(28), "", "anima-preview-28", True),
        ("anima/lora", range(28), "", "anima-release-28", True),
        ("", range(28), "", "anima-28", True),
        ("anima/lora", range(40), "Anima-2.9B", "anima-release-40", False),
        ("anima/lora", range(1, 29), "", "anima-release", None),
        ("anima-preview/lora", range(4), "", "anima-preview", None),
        ("anima/lora", range(28), "Anima-2.9B", "anima-2.9b-conflict", None),
    ],
)
def test_offline_anima_conversion_evidence(
    tmp_path: Path,
    spec: str,
    blocks: range,
    training: str,
    variant: str,
    needed: bool | None,
) -> None:
    """Round-trip private headers through classification, the durable catalog and its wire projection."""
    roots = FixtureFileRoots(tmp_path)
    header = json.dumps(
        {
            "__metadata__": {
                "modelspec.architecture": spec,
                "ss_sd_model_name": training,
            },
            **{
                f"diffusion_model.blocks.{index}.cross_attn.k_proj.lora_A.weight": {
                    "dtype": "F16",
                    "shape": [4, 1024],
                    "data_offsets": [0, 0],
                }
                for index in blocks
            },
        }
    ).encode()
    (tmp_path / "misleading-2.9B.safetensors").write_bytes(
        struct.pack("<Q", len(header)) + header
    )
    repo = SqliteModelCatalogRepository(tmp_path)
    evidence = roots.list_files()[0]
    repo.reconcile((evidence,), None)
    store = SqliteModelArchitectures(repo.database)
    assert store.save(evidence, "lora-header-v1", None)
    service = ModelArchitectureService(
        repo, store, ApprovedModelArchitecture(roots, ComfyArchitectureDetector())
    )
    assert service.refresh(None) == 1
    assert service.refresh(None) == 0
    entry = repo.list_entries()[0]
    assert entry.metadata is None and entry.architecture is not None
    assert entry.architecture.variant == variant
    assert entry.architecture.conversion_needed is needed
    payload = entry.to_payload()["architecture"]
    assert isinstance(payload, dict)
    assert payload.get("conversionNeeded") is needed
    assert payload.get("conversionTarget") == (
        "anima-2.9b" if needed is not None else None
    )
