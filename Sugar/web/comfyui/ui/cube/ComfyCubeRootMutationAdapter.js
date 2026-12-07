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
/** Adapt Comfy's root graph to the shared native Cube mutation contract. */
import { requireGraphLinkReader, requireGraphNodeReader } from '../graph/GraphQuery.js';
import { bindNativeGraphTopology, releaseUnusedNativeDefinitions, removeNativeNodeRetainingDefinitions, } from '../graph/ComfyGraphTopology.js';
/** Centralize validated root insertion, removal, node lookup, and link lookup. */
export class ComfyCubeRootMutationAdapter {
    #add;
    #remove;
    #getNodeById;
    #getLink;
    #graph;
    /** Bind one graph while allowing its native lifecycle hooks to attach and retire. */
    constructor(graph) {
        const topology = bindNativeGraphTopology(graph);
        this.#add = topology.add;
        this.#remove = topology.remove;
        this.#getNodeById = requireGraphNodeReader(graph);
        this.#getLink = requireGraphLinkReader(graph);
        this.#graph = graph;
    }
    /** Insert one native Cube node into the authoritative root graph. */
    add(node) {
        this.#add(node);
    }
    /**
     * Remove one native Cube node from the authoritative root graph, keeping its definition.
     *
     * Every Cube removal belongs to a transaction that may restore the node, so the definition stays
     * until the transaction calls {@link releaseDefinitions} for the removals it made final.
     */
    remove(node) {
        removeNativeNodeRetainingDefinitions(this.#remove, node);
    }
    /** Release the definitions that finally removed Cubes left without a live instance. */
    releaseDefinitions(nodes) {
        releaseUnusedNativeDefinitions(this.#graph, nodes);
    }
    /** Return a root node without imposing Cube identity on the lookup result. */
    getNodeById(id) {
        return this.#getNodeById(id);
    }
    /** Return one normalized Comfy link record. */
    getLink(id) {
        return this.#getLink(id);
    }
}
