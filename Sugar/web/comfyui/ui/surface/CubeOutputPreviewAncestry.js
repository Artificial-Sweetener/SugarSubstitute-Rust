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
/** Resolve upstream nodes that may publish a live preview for one Cube output. */
import { comfyLinkOriginId } from '../graph/ComfyLinkEndpoints.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { hasNativeNodeSubgraph, nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import { buildLinkIndex, hasNativeGraphNodes, nativeGraphNodes } from '../graph/GraphQuery.js';
/** Return upstream node locators in nearest-first graph-distance layers. */
export function upstreamPreviewLocatorLayers(cube, outputNode, locatorByNode) {
    const graph = findContainingGraph(nativeNodeSubgraph(cube), outputNode);
    if (!graph)
        return [];
    const nodesById = new Map(nativeGraphNodes(graph).map((node) => [String(comfyNodeId(node)), node]));
    const links = buildLinkIndex(graph);
    const visited = new Set([String(comfyNodeId(outputNode))]);
    let frontier = [String(comfyNodeId(outputNode))];
    const layers = [];
    while (frontier.length > 0) {
        const next = [];
        const locators = [];
        for (const nodeId of frontier) {
            for (const link of links.incoming.get(nodeId) ?? []) {
                const upstreamId = readNodeId(comfyLinkOriginId(link));
                if (!upstreamId || visited.has(upstreamId))
                    continue;
                visited.add(upstreamId);
                next.push(upstreamId);
                const upstreamNode = nodesById.get(upstreamId);
                const locator = upstreamNode ? locatorByNode.get(upstreamNode) : undefined;
                if (locator)
                    locators.push(locator);
            }
        }
        if (locators.length > 0)
            layers.push(locators);
        frontier = next;
    }
    return layers;
}
/** Find the nested graph that directly owns one output-boundary source node. */
function findContainingGraph(graph, target) {
    if (nativeGraphNodes(graph).includes(target))
        return graph;
    for (const node of nativeGraphNodes(graph)) {
        const subgraph = hasNativeNodeSubgraph(node) ? nativeNodeSubgraph(node) : null;
        if (!subgraph || !hasNativeGraphNodes(subgraph))
            continue;
        const found = findContainingGraph(subgraph, target);
        if (found)
            return found;
    }
    return null;
}
/** Read one graph node identity accepted by LiteGraph. */
function readNodeId(value) {
    if (typeof value === 'string')
        return value.trim() || null;
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
}
