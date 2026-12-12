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
"""Classify approved LoRA headers without loading weights or trusting a training label alone."""

from __future__ import annotations

import re

from ..domain.architecture import ModelArchitecture
from .architecture_tensors import ArchitectureInputs

LORA_CLASSIFIER_SIGNATURE = "lora-header-v2"
LORA_HEADER_METADATA = frozenset(
    {
        "modelspec.architecture",
        "ss_base_model_version",
        "ss_sd_model_name",
        "ss_new_sd_model_hash",
        "ss_sd_model_hash",
    }
)

_ARCHITECTURE_TAGS = (
    (("flux2", "flux-klein", "flux_klein", "flux-2"), "FLUX.2"),
    (("flux1", "flux-1", "flux.1"), "FLUX"),
    (("sdxl", "stable-diffusion-xl", "illustrious", "noobai", "pony"), "SDXL"),
    (("sd_1.5", "sd1", "stable-diffusion-v1"), "SD1.5"),
    (("sd_2", "sd2", "stable-diffusion-v2"), "SD2"),
    (("sd3", "stable-diffusion-v3"), "SD3"),
    (("anima",), "Anima"),
    (("krea2", "krea-2"), "Krea2"),
    (("qwen-image", "qwen_image"), "QwenImage"),
)

_FAMILY_TAGS = ("Illustrious", "NoobAI", "Pony", "PlaygroundV2", "SDXLDistilled")
_FAMILY_BY_ARCHITECTURE = {"Anima": "Anima", "SD1.5": "SD1", "SD2": "SD2"}


def classify_lora(inputs: ArchitectureInputs) -> ModelArchitecture | None:
    """Prefer discriminating tensor structure, with declared text as weaker lineage evidence."""
    base_label = inputs.metadata.get("ss_base_model_version", "").casefold().strip()
    spec_label = inputs.metadata.get("modelspec.architecture", "").casefold().strip()
    declared = _label_architecture(base_label) or _label_architecture(spec_label)
    found, layout = _tensor_architecture(inputs, declared)
    base = found or declared
    if not base:
        return None

    family = next(
        (
            name
            for name in _FAMILY_TAGS
            if base == "SDXL"
            and any(
                label == name.casefold() or label.startswith(name.casefold() + "-")
                for label in (base_label, spec_label)
            )
        ),
        _FAMILY_BY_ARCHITECTURE.get(base, ""),
    )
    training_hash = next(
        (
            label.lower()
            for key in ("ss_new_sd_model_hash", "ss_sd_model_hash")
            if re.fullmatch(r"[0-9a-fA-F]{64}", label := inputs.metadata.get(key, ""))
        ),
        "",
    )
    training_model = inputs.metadata.get("ss_sd_model_name", "")
    variant = (
        _anima_variant(inputs, spec_label, training_model, layout)
        if base == "Anima"
        else ""
    )
    return ModelArchitecture(
        base,
        "",
        "lora_tensor_shapes" if found else "lora_header_metadata",
        family,
        training_hash,
        layout,
        variant,
    )


def _label_architecture(label: str) -> str:
    """Resolve reviewed training-label prefixes without inspecting a file's display name."""
    return next(
        (
            architecture
            for prefixes, architecture in _ARCHITECTURE_TAGS
            if label.startswith(prefixes)
        ),
        "",
    )


def _tensor_architecture(
    inputs: ArchitectureInputs,
    declared: str,
) -> tuple[str, str]:
    """Identify known adapter axes and keep Anima's key layout for its loader handoff."""
    observations: set[tuple[str, str]] = set()
    for name, tensor in inputs.tensors.items():
        key = name.casefold()
        if tensor.ndim != 2:
            continue
        if key.endswith((".lora_down.weight", ".lora_a.weight")):
            width = tensor.shape[1]
            if re.search(
                r"(?:input_blocks|output_blocks|middle_block|down_blocks|up_blocks|mid_block).*attn2[._]to_[kv](?:[.]|$)",
                key,
            ):
                base = {768: "SD1.5", 1024: "SD2", 2048: "SDXL"}.get(width)
                if base:
                    observations.add((base, ""))
            if width == 1024 and re.search(
                r"blocks[._]\d+[._]cross_attn[._][kv]_proj[.]", key
            ):
                layout = (
                    "kohya-anima" if key.startswith("lora_unet_") else "comfy-anima"
                )
                observations.add(("Anima", layout))
        if re.search(
            r"(?:^|[._])single_transformer_blocks[._]\d+[._]", key
        ) or re.search(
            r"(?:^|[._])(?:double_blocks[._]\d+[._]img_attn|single_blocks[._]\d+[._]linear[12])",
            key,
        ):
            # Flux generations share key namespaces. Corroborate the exact generation if declared.
            observations.add(("FLUX.2" if declared == "FLUX.2" else "FLUX", ""))
    bases = {base for base, _ in observations}
    if len(bases) != 1:
        return "", ""
    layouts = sorted({layout for _, layout in observations if layout})
    return next(iter(bases)), "+".join(layouts)


def _anima_variant(
    inputs: ArchitectureInputs, spec: str, training_model: str, layout: str
) -> str:
    """Keep the training release separate from the adapter's actual block coverage."""
    release = {
        "anima-preview/lora": "anima-preview",
        "anima/lora": "anima-release",
    }.get(spec, "")
    declared = re.search(r"(?i)(?:^|[ _.-])2[.]9[ _-]?b(?:[ _.-]|$)", training_model)
    blocks = {
        match[1]
        for name, tensor in inputs.tensors.items()
        if tensor.ndim == 2
        and (match := re.search(r"(?:^|[._])blocks[._]([0-9]+)[._]", name.casefold()))
    }
    if layout in ("kohya-anima", "comfy-anima"):
        for count in (28, 40):
            if blocks == {str(i) for i in range(count)}:
                if count == 28 and declared:
                    return "anima-2.9b-conflict"
                return f"{release or 'anima'}-{count}"
    return "anima-2.9b-declared" if declared else release
