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
/** Sequence every graph owner around Comfy configuring a graph or presenting a retained one. */
import { nullableComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
/** Release and rebind graph owners for each graph Comfy configures or presents. */
export class HostGraphConfigurationSequence {
    owners;
    #loads = new WeakMap();
    #generation = 0;
    constructor(owners) {
        this.owners = owners;
    }
    /** Release the previous graph's owners before Comfy configures the next one. */
    begin = (graphData, missingNodeTypes) => {
        const owners = this.owners;
        const generation = ++this.#generation;
        // Both host protocols forward the load's own missing-node list to each configure hook.
        if (Array.isArray(missingNodeTypes))
            this.#loads.set(missingNodeTypes, generation);
        try {
            owners.canvasInputs.beforeConfigureGraph();
            owners.history.setConfiguring(true);
            owners.relations.beforeConfigureGraph();
            owners.masonry.beforeConfigureGraph();
            owners.canvas.beforeConfigureGraph();
            owners.picker.closeAddMenu();
            owners.lifecycle.beforeConfigureGraph(graphData);
        }
        catch (error) {
            if (this.#generation === generation) {
                this.#generation++;
                owners.history.setConfiguring(false);
            }
            throw error;
        }
    };
    /**
     * Bind only the newest workflow. Retired completions cannot release another load's history.
     *
     * Comfy waits for this hook between showing the new graph and making its tab the active one, and
     * keeps saving drafts meanwhile: whatever is waited for here lets Comfy save the new graph over
     * the previous tab's own. The hook therefore only binds, and work that needs an answer goes on
     * by itself.
     */
    finish = (missingNodeTypes, app) => {
        const generation = this.#loads.get(missingNodeTypes) ?? this.#generation;
        if (generation !== this.#generation)
            return;
        const owners = this.owners;
        try {
            owners.lifecycle.afterConfigureGraph(missingNodeTypes, app);
            owners.canvas.afterConfigureGraph();
            owners.masonry.afterConfigureGraph();
            owners.relations.afterConfigureGraph();
            owners.canvasInputs.afterConfigureGraph();
        }
        finally {
            if (generation === this.#generation)
                owners.history.setConfiguring(false);
        }
    };
    /**
     * Adopt a root graph Comfy presents without configuring it. A Comfy that keeps each open
     * workflow's root graph shows a retained one again on switching back; SugarCubes binds to it
     * as configuration would, and does nothing when it is already bound to that graph.
     */
    adoptPresented(app) {
        if (!app || !this.owners.boundElsewhere(nullableComfyApplicationGraph(app)))
            return;
        this.begin();
        this.finish([], app);
    }
}
