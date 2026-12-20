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
/** Derive stable signatures for Cube surface topology and presentation remounts. */
import { comfyNodeTitle } from '../graph/ComfyNodeTitle.js';
import { comfyNodeType } from '../graph/ComfyNodeType.js';
import { comfyWidgetName } from '../graph/ComfyNodeWidgets.js';
import { comfyNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import { nativeGraphNodes } from '../graph/GraphQuery.js';
import { requireCubeIdentity, requireCubeSurface, } from '../cube/node/ComfyCubeNodeFactory.js';
import { buildCubeCardVisibilitySignature } from './CubeCardVisibilitySignature.js';
import { projectNodeCards } from './NodeCardProjection.js';
import { parseCubeSurfaceState } from './CubeSurfaceState.js';
import { nativeGraphWidgets } from './NativePresentationWidgets.js';
import { cubeFaceVisibleWidgets } from './CubeFaceWidgetPolicy.js';
/** Describe internal node identity and the widget ownership that shapes its face card. */
export function buildCubeSurfaceTopologySignature(node) {
    return JSON.stringify(nativeGraphNodes(nativeNodeSubgraph(node)).map((innerNode) => [
        comfyNodeIdText(innerNode),
        comfyNodeType(innerNode) ?? '',
        cubeFaceVisibleWidgets(innerNode)
            .filter((widget) => nativeGraphWidgets(innerNode).includes(widget))
            .map((widget) => comfyWidgetName(widget)),
    ]));
}
/** Detect identity and actual card visibility changes while retaining semantic field discovery. */
export function buildCubeSurfacePresentationSignature(node) {
    const identity = requireCubeIdentity(node);
    return JSON.stringify([
        comfyNodeTitle(node) ?? '',
        nativeNodeSubgraph(node).name,
        identity.cube_id ?? '',
        identity.default_alias ?? '',
        identity.cube_version ?? '',
        identity.has_saveable_changes ?? false,
        identity.icon ?? null,
        buildCubeCardVisibilitySignature(nativeGraphNodes(nativeNodeSubgraph(node)), requireCubeSurface(node)),
        projectNodeCards(nativeGraphNodes(nativeNodeSubgraph(node)), parseCubeSurfaceState(requireCubeSurface(node)), nativeNodeSubgraph(node), node)
            .filter((card) => card.visible)
            .map((card) => card.id),
    ]);
}
/** Retry a failed mount only after its renderer-relevant node contract changes. */
export function buildCubeSurfaceMountAttemptSignature(node) {
    return `${buildCubeSurfaceTopologySignature(node)}|${buildCubeSurfacePresentationSignature(node)}`;
}
/** Retain one pending renderer and at most one failed contract per current Cube. */
export class CubeSurfaceMountAttempts {
    #pending = new Map();
    #failed = new Map();
    /** Release pending work for nodes that left the displayed workflow. */
    retain(nodes) {
        for (const node of this.#pending.keys())
            if (!nodes.has(node))
                this.retire(node);
        for (const node of this.#failed.keys())
            if (!nodes.has(node))
                this.#failed.delete(node);
    }
    /** Release all pending commits when leaving the renderer or its graph. */
    reset() {
        this.#pending.clear();
        this.#failed.clear();
    }
    /** Revoke the old token before the same object can return to the graph. */
    retire(node) {
        this.#pending.delete(node);
        this.#failed.delete(node);
    }
    /** Compute a signature only after a failure, and never during an ordinary refresh. */
    begin(node) {
        if (this.#pending.has(node))
            return null;
        const previous = this.#failed.get(node);
        if (previous !== undefined && previous === buildCubeSurfaceMountAttemptSignature(node))
            return null;
        this.#failed.delete(node);
        const token = Symbol();
        this.#pending.set(node, token);
        const current = () => this.#pending.get(node) === token;
        return {
            current,
            fail: () => {
                if (current())
                    this.#failed.set(node, buildCubeSurfaceMountAttemptSignature(node));
            },
            finish: () => {
                if (current())
                    this.#pending.delete(node);
            },
        };
    }
}
