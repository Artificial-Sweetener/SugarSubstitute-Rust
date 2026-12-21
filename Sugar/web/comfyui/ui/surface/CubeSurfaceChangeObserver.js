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
/** Observe one Cube face's native topology and scoped field presentation through their existing owners. */
import { closingPromptEdit } from '../prompt_editor/PromptWidgetBinding.js';
import { nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import { nativeGraphNodes } from '../graph/GraphQuery.js';
import { NativeSubgraphChangeObserver } from './NativeSubgraphChangeObserver.js';
import { subscribeNativeNodeCardRefresh } from './NativeNodeCardRefresh.js';
/** Keep card visibility responsive to native field leases without rediscovering unrelated graph nodes. */
export class CubeSurfaceChangeObserver {
    #topology;
    #stop;
    /** Watch exact graph and field owners for this mounted Cube, including its exposed boundary controls. */
    constructor(document, node, changed) {
        const graph = nativeNodeSubgraph(node);
        this.#topology = new NativeSubgraphChangeObserver(graph, changed, (kind) => kind !== 'change' || !closingPromptEdit(document, graph));
        this.#stop = subscribeNativeNodeCardRefresh(document, [node, ...nativeGraphNodes(nativeNodeSubgraph(node))], changed);
    }
    /** Release both subscriptions before the native face is replaced or unmounted. */
    dispose() {
        this.#topology.dispose();
        this.#stop();
    }
}
