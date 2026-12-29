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
/** Stage operation-specific embedded subgraphs without mutating live definitions. */
import { remapCubeEmbeddedSubgraphs } from '../version/CubeEmbeddedSubgraphRemapper.js';
/**
 * Own the nested definitions a Cube brings into the workflow.
 *
 * Every placed Cube gets definitions of its own. A definition two Cubes shared would take the
 * content of the last one placed, and changes made inside the first Cube would be gone.
 */
export class CubeEmbeddedDefinitionStager {
    #registrar;
    #createId;
    /** Bind native registration and runtime identity generation. */
    constructor(options) {
        this.#registrar = options.registrar;
        this.#createId = options.createId;
    }
    /** Create the definitions of one Cube and name those that could not be. */
    add(payload) {
        const staged = remapCubeEmbeddedSubgraphs(payload, this.#createId);
        return { ...staged, warnings: this.#registrar.register(staged.payload) };
    }
    /** Create all definitions of one Cube, or none of them and fail. */
    stage(payload) {
        const added = this.add(payload);
        if (added.warnings.length === 0)
            return added;
        this.discard(added);
        throw new Error(`Cube embedded definitions could not be staged: ${added.warnings.join(' ')}`);
    }
    /** Remove the definitions of a Cube that did not stay in the workflow. */
    discard(staged) {
        this.#registrar.discard(staged.definitionIds);
    }
}
