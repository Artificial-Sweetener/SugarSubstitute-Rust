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
/** Capture exact existing workflow and catalog artifacts through their established authoritative adapters. */
import { comfyNodeTitle } from '../../graph/ComfyNodeTitle.js';
import { isComfyNodeBypassed } from '../../graph/ComfyNodeExecutionMode.js';
import { nativeNodeSubgraph } from '../../graph/ComfyNodeSubgraph.js';
import { readInstanceId } from '../../cube/node/CubeNodeCatalog.js';
import { requireCubeIdentity } from '../../cube/node/ComfyCubeNodeFactory.js';
import { CubeStackCartSession } from '../application/CubeStackCartSession.js';
import { CubeStackCartCatalog } from './CubeStackCartCatalog.js';
import { cubeStackCartRow } from '../CubeStackCartRow.js';
/** Prepare a full opening draft while preserving the existing catalog/import and geometry owners. */
export class CubeStackCartFactory {
    #options;
    /** Bind catalog, placement, canonical gateway and graph-bound runtime lifetimes. */
    constructor(options) {
        this.#options = options;
    }
    /** Capture one complete cart without inserting native nodes or registering embedded definitions. */
    async open() {
        await this.#options.ensureCatalog();
        const runtime = this.#options.getRuntime();
        runtime.graphScope.assertCurrentRoot('edited');
        const catalog = new CubeStackCartCatalog(this.#options.registry);
        const initial = catalog.capture(runtime.construction, 0);
        let library = initial.library;
        const artifactRows = new Map(initial.library.map((row) => [row.catalogKey, row]));
        const payloads = new Map(initial.payloads);
        let catalogGeneration = 0;
        let refreshing = false;
        const existingRows = new Map(runtime.nodes.list().map((node) => [readInstanceId(node), existingRow(node)]));
        const session = new CubeStackCartSession({
            order: runtime.chain.order(),
            artifacts: initial.artifacts,
            chain: runtime.chain,
            createId: this.#options.createId,
            prepare: (catalogKey) => {
                const captured = payloads.get(catalogKey);
                if (!captured)
                    throw new Error('Captured Cube cart artifact is unavailable.');
                return this.#options.placement.prepareCaptured(captured.descriptor, captured.payload)
                    .payload;
            },
        });
        return {
            session,
            get library() {
                return library;
            },
            existingRows,
            artifactRows,
            refreshLibrary: async () => {
                if (refreshing)
                    throw new Error('Cube library refresh is already in progress.');
                refreshing = true;
                try {
                    await this.#options.refreshCatalog();
                    runtime.graphScope.assertCurrentRoot('edited');
                    const next = catalog.capture(runtime.construction, catalogGeneration + 1);
                    session.registerArtifacts(next.artifacts.filter((artifact) => !artifactRows.has(artifact.catalogKey)));
                    for (const [key, payload] of next.payloads)
                        payloads.set(key, payload);
                    for (const row of next.library)
                        artifactRows.set(row.catalogKey, row);
                    library = next.library;
                    catalogGeneration += 1;
                }
                finally {
                    refreshing = false;
                }
            },
        };
    }
}
/** Read shared native identity once before the cart opens without retaining live metadata references. */
function existingRow(node) {
    const metadata = requireCubeIdentity(node);
    return cubeStackCartRow(readInstanceId(node), metadata, comfyNodeTitle(node) || nativeNodeSubgraph(node).name, isComfyNodeBypassed(node));
}
