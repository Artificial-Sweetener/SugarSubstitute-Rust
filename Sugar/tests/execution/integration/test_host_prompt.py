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
"""Verify that a run from ComfyUI's page takes its loose nodes from ComfyUI's own prompt."""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from copy import deepcopy
from typing import cast

import pytest

from sugarcubes.authoring import NativeWorkflowNormalizer
from sugarcubes.execution import (
    ComfyQueueReceipt,
    CubeExecutionCoordinator,
    CubeExecutionRequest,
    CubeLoweringError,
    CubeOptimizationOptions,
)
from sugarcubes.execution.models import PreparedCubeExecution
from sugarcubes.execution.prepared_input_projection import PreparedInputProjector
from sugarcubes.execution.prepared_input_values import PreparedInputAsset
from tests.execution.support.execution_fixtures import (
    cube_document,
    cube_workflow,
    image_passthrough_document,
)

_WRAPPED = "b7a3a2f0-0000-4000-8000-000000000001"


class _RefusingQueue:
    """Answer every prepared run with fixed node errors."""

    def __init__(self, node_errors: object) -> None:
        self._node_errors = node_errors

    async def queue(self, prepared: PreparedCubeExecution) -> ComfyQueueReceipt:
        """Refuse the run as ComfyUI's validation does."""

        return ComfyQueueReceipt(
            accepted=False, prompt_id="run", number=None, node_errors=self._node_errors
        )


def test_loose_nodes_run_exactly_as_comfyui_built_them() -> None:
    """Keep what only the page has out of the run, and follow what it resolved."""

    workflow = _workflow(
        loose=[
            {"id": 80, "type": "Note", "inputs": [], "outputs": []},
            {"id": 81, "type": "Reroute", "inputs": [{"name": "", "link": 5}]},
            {"id": 82, "type": "ImageInvert", "mode": 4, "inputs": []},
            {
                "id": 83,
                "type": "PreviewImage",
                "inputs": [{"name": "images", "link": 6}],
            },
            {"id": 84, "type": _WRAPPED, "inputs": [], "outputs": []},
        ],
        links=[[5, 1, 0, 81, 0, "IMAGE"], [6, 81, 0, 83, 0, "IMAGE"]],
    )

    prepared = _prepare(
        workflow,
        {
            "1:20:7": {"class_type": "ImagePass", "inputs": {}},
            "83": {
                "class_type": "PreviewImage",
                "inputs": {"images": ["1:20:7", 0]},
                "_meta": {"title": "Shown"},
            },
            "84:3": {
                "class_type": "BatchImagesNode",
                "inputs": {"images.image0": ["1:20:7", 0]},
            },
            "85": {"class_type": "PreviewImage", "inputs": {}},
        },
    )

    assert {
        node_id: node
        for node_id, node in prepared.prompt.items()
        if prepared.node_owners[node_id].is_loose
    } == {
        "83": {
            "class_type": "PreviewImage",
            "inputs": {"images": ["cube-a:image:inner", 0]},
            "_meta": {"title": "Shown"},
        },
        "84:3": {
            "class_type": "BatchImagesNode",
            "inputs": {"images.image0": ["cube-a:image:inner", 0]},
        },
        "85": {"class_type": "PreviewImage", "inputs": {}},
    }


@pytest.mark.parametrize("passed", [["90", 0], ["91:4", 1], 512])
def test_a_cube_receives_what_comfyui_passes_to_its_input(passed: object) -> None:
    """Connect a Cube input behind a reroute, a subgraph or a primitive's value."""

    workflow = _workflow(
        loose=[{"id": 90, "type": "Reroute", "inputs": [], "outputs": []}],
        links=[[5, 90, 0, 1, 0, "IMAGE"]],
    )

    prepared = _prepare(
        workflow,
        {
            "1:20:7": {"class_type": "ImagePass", "inputs": {"image": passed}},
            "90": {"class_type": "LoadImage", "inputs": {"image": "a.png"}},
            "91:4": {"class_type": "LoadImage", "inputs": {"image": "b.png"}},
        },
    )

    assert _inputs(prepared, "cube-a:image:inner")["image"] == passed


def test_a_cube_behind_a_reroute_receives_the_other_cubes_picture() -> None:
    """Name the source by its lowered id where ComfyUI names it by its own path."""

    workflow = _workflow(
        cubes=2,
        loose=[{"id": 90, "type": "Reroute", "inputs": [], "outputs": []}],
        links=[[5, 1, 0, 90, 0, "IMAGE"], [6, 90, 0, 2, 0, "IMAGE"]],
    )

    prepared = _prepare(
        workflow,
        {
            "1:20:7": {"class_type": "ImagePass", "inputs": {}},
            "2:20:7": {"class_type": "ImagePass", "inputs": {"image": ["1:20:7", 0]}},
        },
    )

    assert _inputs(prepared, "cube-b:image:inner")["image"] == ["cube-a:image:inner", 0]


@pytest.mark.parametrize("from_page", [True, False])
def test_an_input_nothing_supplies_is_left_out(from_page: bool) -> None:
    """Let ComfyUI name a missing input instead of running a node on nothing."""

    workflow = _workflow(
        loose=[
            {
                "id": 83,
                "type": "PreviewImage",
                "inputs": [{"name": "images", "link": None}],
            }
        ]
    )

    prepared = _prepare(
        workflow,
        (
            {
                "1:20:7": {"class_type": "ImagePass", "inputs": {}},
                "83": {"class_type": "PreviewImage", "inputs": {}},
            }
            if from_page
            else None
        ),
    )

    assert _inputs(prepared, "cube-a:image:inner") == {}
    assert _inputs(prepared, "83") == {}


def test_a_client_without_a_page_reaches_a_cube_from_a_loose_node() -> None:
    """Follow the saved root link, which boundary normalization takes off the Cube node."""

    workflow = _workflow(
        loose=[
            {
                "id": 90,
                "type": "LoadImage",
                "inputs": [],
                "outputs": [{"name": "IMAGE", "type": "IMAGE", "links": [5]}],
            }
        ],
        links=[[5, 90, 0, 1, 0, "IMAGE"]],
    )

    prepared = _prepare(workflow, None)

    assert _inputs(prepared, "cube-a:image:inner")["image"] == ["90", 0]


def test_refused_nodes_are_named_as_the_page_names_them() -> None:
    """Let ComfyUI mark the node inside the Cube, and the Cube for its own output."""

    missing = {
        "class_type": "ImagePass",
        "dependent_outputs": ["__sugarcubes_cube_output__:1:0", "83"],
        "errors": [{"type": "required_input_missing", "details": "image"}],
    }
    refused = {
        "class_type": "SugarCubes.CubeOutput",
        "errors": [
            {
                "type": "required_input_missing",
                "details": "value",
                "extra_info": {"input_name": "value"},
            }
        ],
    }
    result = asyncio.run(
        CubeExecutionCoordinator(
            comfy=_RefusingQueue(
                {
                    "cube-a:image:inner": missing,
                    "__sugarcubes_cube_output__:1:0": refused,
                    "83": {"class_type": "PreviewImage", "errors": []},
                }
            ),
            workflow_normalizer=NativeWorkflowNormalizer(None),
        ).queue(
            CubeExecutionRequest(
                _workflow(),
                host_prompt={"1:20:7": {"class_type": "ImagePass", "inputs": {}}},
            )
        )
    )

    assert result.receipt.node_errors == {
        "1:20:7": {**missing, "dependent_outputs": ["1", "83"]},
        "1": {
            "class_type": "SugarCubes.CubeOutput",
            "errors": [
                {
                    "type": "required_input_missing",
                    "details": "image",
                    "extra_info": {"input_name": "image"},
                }
            ],
        },
        "83": {"class_type": "PreviewImage", "errors": []},
    }


def test_two_cubes_can_edit_the_mask_of_one_file() -> None:
    """Replace the mask of the Cube the page names, though both load the same file."""

    loader: dict[str, object] = {
        "input": {
            "required": {"image": [["shared.png"]], "channel": [["alpha"]]},
        },
        "output": ["MASK"],
    }
    documents = {
        name: cube_document(
            name,
            nodes={
                "mask": {
                    "class_type": "LoadImageMask",
                    "inputs": {"image": "shared.png", "channel": "alpha"},
                },
                "use": {"class_type": "MaskUse", "inputs": {"mask": ["mask", 0]}},
            },
            inputs={},
            outputs={"output.image": ["use", 0]},
            definitions={
                "LoadImageMask": loader,
                "MaskUse": {"input": {}, "output": ["IMAGE"]},
            },
        )
        for name in ("cube-a", "cube-b")
    }
    workflow = cube_workflow(documents)
    definitions = cast(dict[str, list[dict[str, object]]], workflow["definitions"])
    for definition in definitions["subgraphs"]:
        definition["nodes"] = [
            {
                "id": 30,
                "type": "LoadImageMask",
                "inputs": [
                    {"name": name, "type": "COMBO", "widget": {"name": name}}
                    for name in ("image", "channel")
                ],
                "outputs": [{"name": "MASK", "type": "MASK", "links": [200]}],
                "properties": _symbol("mask"),
                "sugarcubes_widget_values": {
                    "image": "shared.png",
                    "channel": "alpha",
                },
            },
            {
                "id": 31,
                "type": "MaskUse",
                "inputs": [{"name": "mask", "type": "MASK", "link": 200}],
                "outputs": [{"name": "IMAGE", "type": "IMAGE", "links": [201]}],
                "properties": _symbol("use"),
            },
        ]
        definition["links"] = [_link(200, 30, 31), _link(201, 31, -20)]
    edited = "sugarcubes/sources/source-00000000-0000-0000-0000-000000000001.png"

    prepared = CubeExecutionCoordinator(
        prepared_inputs=PreparedInputProjector({"LoadImageMask": loader}.get)
    ).prepare(
        CubeExecutionRequest(
            workflow,
            host_prompt={
                f"{cube}:{node}": {"class_type": "Any", "inputs": {}}
                for cube in (1, 2)
                for node in (30, 31)
            },
            optimization=CubeOptimizationOptions(enabled=False),
            prepared_inputs=(
                PreparedInputAsset(
                    "2:30", "LoadImageMask", "image", "shared.png", 0, "mask", edited
                ),
            ),
        )
    )

    assert _inputs(prepared, "cube-a:use")["mask"] == ["cube-a:mask", 0]
    replaced = cast(list[object], _inputs(prepared, "cube-b:use")["mask"])[0]
    assert _inputs(prepared, str(replaced))["image"] == edited


def test_nodes_that_exist_only_on_the_page_pass_a_cubes_values_through() -> None:
    """Follow ComfyUI past a reroute and a Get node, and keep neither in the run."""

    workflow = _workflow()
    definitions = cast(dict[str, list[dict[str, object]]], workflow["definitions"])
    wrapped = definitions["subgraphs"][-1]
    deeper = "c8b4b3a1-0000-4000-8000-000000000002"
    definitions["subgraphs"].append(
        {
            "id": deeper,
            "inputs": [],
            "outputs": [{"name": "image", "type": "IMAGE"}],
            "nodes": [_saved_node(4, "ImageSource", None)],
            "links": [_link(206, 4, -20)],
        }
    )
    wrapped["nodes"] = [
        _saved_node(6, deeper, None),
        _saved_node(7, "ImagePass", 202),
        _saved_node(8, "GetNode", None),
        _saved_node(9, "Reroute", 203),
    ]
    wrapped["links"] = [_link(202, 8, 7), _link(203, 7, 9), _link(204, 9, -20)]

    prepared = _prepare(
        workflow,
        {
            "1:20:6:4": {"class_type": "ImageSource", "inputs": {}},
            "1:20:7": {"class_type": "ImagePass", "inputs": {"image": ["1:20:6:4", 0]}},
        },
    )

    assert {
        node_id: (node["class_type"], node["inputs"])
        for node_id, node in prepared.prompt.items()
        if node_id.startswith("cube-a")
    } == {
        "cube-a:image:6:4": ("ImageSource", {}),
        "cube-a:image:7": ("ImagePass", {"image": ["cube-a:image:6:4", 0]}),
    }
    (sink,) = (
        node
        for node in prepared.prompt.values()
        if node["class_type"] == "SugarCubes.CubeOutput"
    )
    assert cast(dict[str, object], sink["inputs"])["value"] == ["cube-a:image:7", 0]


@pytest.mark.parametrize("cut", ["muted", "unlinked"])
def test_comfyui_is_asked_about_a_cube_output_nothing_feeds(cut: str) -> None:
    """Leave the picture out of the Cube's output, so ComfyUI marks the Cube as it marks any node."""

    workflow = _workflow()
    definitions = cast(dict[str, list[dict[str, object]]], workflow["definitions"])
    cube = definitions["subgraphs"][0]
    if cut == "muted":
        cast(list[dict[str, object]], cube["nodes"])[0]["mode"] = 2
    else:
        cube["links"] = [_link(200, -10, 20)]

    prepared = _prepare(workflow, {})

    (sink,) = prepared.prompt.values()
    assert sink["class_type"] == "SugarCubes.CubeOutput"
    assert "value" not in cast(dict[str, object], sink["inputs"])


@pytest.mark.parametrize("from_page", [True, False])
@pytest.mark.parametrize("source", ["cube", "loose"])
@pytest.mark.parametrize("way", ["bypassed", "wired"])
def test_a_cube_that_only_passes_its_picture_on_is_followed(
    way: str, source: str, from_page: bool
) -> None:
    """Run the next Cube on what feeds such a Cube, which has no picture of its own to show."""

    workflow = _workflow(
        cubes=3,
        loose=[{"id": 90, "type": "ImageSource", "inputs": [], "outputs": []}],
        links=[
            [5, 1 if source == "cube" else 90, 0, 2, 0, "IMAGE"],
            [6, 2, 0, 3, 0, "IMAGE"],
        ],
    )
    definitions = cast(dict[str, list[dict[str, object]]], workflow["definitions"])
    passing = definitions["subgraphs"][1]
    if way == "bypassed":
        cast(list[dict[str, object]], passing["nodes"])[0]["mode"] = 4
    else:
        passing["links"] = [_link(200, -10, -20)]
    origin = ["1:20:7" if source == "cube" else "90", 0]
    host_prompt: dict[str, dict[str, object]] = {
        "1:20:7": {"class_type": "ImagePass", "inputs": {}},
        "3:20:7": {"class_type": "ImagePass", "inputs": {"image": origin}},
        "90": {"class_type": "ImageSource", "inputs": {}},
    }

    prepared = _prepare(workflow, host_prompt if from_page else None)

    assert _inputs(prepared, "cube-c:image:inner")["image"] == [
        "cube-a:image:inner" if source == "cube" else "90",
        0,
    ]
    assert [identity.instance_id for identity in prepared.report.output_identities] == [
        "cube-a",
        "cube-c",
    ]


def test_a_prompt_of_another_workflow_is_refused() -> None:
    """Never run a prompt whose Cube nodes the workflow does not hold."""

    with pytest.raises(CubeLoweringError) as captured:
        _prepare(_workflow(), {"1:99": {"class_type": "ImagePass", "inputs": {}}})

    assert captured.value.code == "execution.lowering.unknown_host_node"


def _prepare(
    workflow: Mapping[str, object],
    host_prompt: Mapping[str, Mapping[str, object]] | None,
) -> PreparedCubeExecution:
    """Prepare one run through the same normalization the backend applies."""

    return CubeExecutionCoordinator(
        workflow_normalizer=NativeWorkflowNormalizer(None)
    ).prepare(CubeExecutionRequest(workflow, host_prompt=host_prompt))


def _inputs(prepared: PreparedCubeExecution, node_id: str) -> dict[str, object]:
    """Return one prepared node's inputs."""

    return cast(dict[str, object], prepared.prompt[node_id]["inputs"])


def _workflow(
    *,
    cubes: int = 1,
    loose: list[Mapping[str, object]] | None = None,
    links: list[object] | None = None,
) -> dict[str, object]:
    """Save Cubes the way a page does: a wrapper in the Cube, a picture node in the wrapper."""

    documents = {
        f"cube-{letter}": image_passthrough_document(letter.upper())
        for letter in "abc"[:cubes]
    }
    workflow = cube_workflow(documents, links=links or [], loose_nodes=loose or [])
    definitions = cast(dict[str, list[dict[str, object]]], workflow["definitions"])
    subgraphs = definitions["subgraphs"]
    for definition in subgraphs:
        definition.update(_wrapping("input.image", "output.image", 20, _WRAPPED))
        cast(list[dict[str, object]], definition["nodes"])[0]["properties"] = _symbol(
            "image"
        )
        document = cast(dict[str, dict[str, object]], definition["extra"])
        implementation = cast(
            dict[str, object],
            document["sugarcubes_document"]["implementation"],
        )
        cast(dict[str, dict[str, object]], implementation["nodes"])["image"][
            "class_type"
        ] = _WRAPPED
        implementation["subgraphs"] = [_wrapped_graph()]
    subgraphs.append(_wrapped_graph())
    return deepcopy(workflow)


def _symbol(symbol: str) -> dict[str, object]:
    """Mark a saved node as one of its Cube's."""

    return {"sugarcubes_symbol": symbol}


def _wrapped_graph() -> dict[str, object]:
    """Describe the subgraph the Cube's one node stands for."""

    graph = _wrapping("image", "image", 7, "ImagePass")
    cast(list[dict[str, object]], graph["nodes"])[0]["properties"] = _symbol("inner")
    return {"id": _WRAPPED, "name": "Wrapped", **graph}


def _wrapping(
    input_name: str, output_name: str, node_id: int, node_type: str
) -> dict[str, object]:
    """Describe a graph that passes one picture through one node."""

    return {
        "inputs": [{"name": input_name, "label": input_name, "type": "IMAGE"}],
        "outputs": [{"name": output_name, "label": output_name, "type": "IMAGE"}],
        "nodes": [
            {
                "id": node_id,
                "type": node_type,
                "inputs": [{"name": "image", "type": "IMAGE", "link": 200}],
                "outputs": [{"name": "image", "type": "IMAGE", "links": [201]}],
            }
        ],
        "links": [
            _link(200, -10, node_id),
            _link(201, node_id, -20),
        ],
    }


def _saved_node(node_id: int, node_type: str, link: int | None) -> dict[str, object]:
    """Save one node that takes and gives a picture; a reroute leaves its input unnamed."""

    name = "" if node_type == "Reroute" else "image"
    return {
        "id": node_id,
        "type": node_type,
        "inputs": [{"name": name, "type": "IMAGE", "link": link}],
        "outputs": [{"name": "image", "type": "IMAGE"}],
    }


def _link(link_id: int, origin: int, target: int) -> dict[str, object]:
    """Connect the first output of one saved node to the first input of another."""

    return {
        "id": link_id,
        "origin_id": origin,
        "origin_slot": 0,
        "target_id": target,
        "target_slot": 0,
    }
