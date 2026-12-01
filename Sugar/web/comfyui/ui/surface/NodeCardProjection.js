//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Project one authoritative set of native cards for Cube faces and workflow masonry. */
import { findComfyNodeWidget } from '../graph/ComfyNodeWidgets.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { requireCubeIdentity } from '../cube/node/ComfyCubeNodeFactory.js';
import { resolveCubeFaceCardPresentation, } from './CubeFaceCardPolicy.js';
import { presentCubeCardNode, resolveCubeCardWidgetSources } from './CubeCardWidgetSources.js';
import { cubeFaceCardColumnSpan, findCubeFacePromptWidget } from './CubeFacePromptPolicy.js';
/** Keep exposed controls, prompt spans and reading order identical across both surfaces. */
export function projectNodeCards(nodes, state, graph, cube) {
    const sources = new Map(nodes.map((node) => [node, cube ? resolveCubeCardWidgetSources(cube, node) : []]));
    const additionalControls = new Map(nodes
        .filter((node) => (sources.get(node)?.length ?? 0) > 0)
        .map((node) => [
        node,
        (sources.get(node) ?? []).flatMap((source) => {
            const widget = findComfyNodeWidget(source.node, () => source.name);
            return widget ? [widget] : [];
        }),
    ]));
    return resolveCubeFaceCardPresentation(nodes, state, graph, additionalControls).cards.map((card) => {
        const widgetSources = sources.get(card.node) ?? [];
        const presentedNode = presentCubeCardNode(card.node, widgetSources);
        return {
            ...card,
            ...(cube
                ? { cubeId: String(requireCubeIdentity(cube).instance_id ?? comfyNodeId(cube)) }
                : {}),
            widgetSources,
            prompt: findCubeFacePromptWidget(presentedNode) !== null,
            columnSpan: cubeFaceCardColumnSpan(presentedNode),
        };
    });
}
