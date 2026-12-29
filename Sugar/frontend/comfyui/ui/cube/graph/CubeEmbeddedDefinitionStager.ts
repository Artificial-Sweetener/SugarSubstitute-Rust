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

import type { ImportPayload } from '../../import/PlacementPayload.js';
import type { CubeSubgraphRegistrar } from '../CubeSubgraphRegistrar.js';
import { remapCubeEmbeddedSubgraphs } from '../version/CubeEmbeddedSubgraphRemapper.js';

/** A payload whose nested definitions belong to one Cube alone. */
export interface StagedCubeDefinitions {
  payload: ImportPayload;
  definitionIds: readonly string[];
}

export interface AddedCubeDefinitions extends StagedCubeDefinitions {
  /** The nested definitions that could not be created, and why. */
  warnings: readonly string[];
}

/**
 * Own the nested definitions a Cube brings into the workflow.
 *
 * Every placed Cube gets definitions of its own. A definition two Cubes shared would take the
 * content of the last one placed, and changes made inside the first Cube would be gone.
 */
export class CubeEmbeddedDefinitionStager {
  readonly #registrar: Pick<CubeSubgraphRegistrar, 'register' | 'discard'>;
  readonly #createId: () => string;

  /** Bind native registration and runtime identity generation. */
  constructor(options: {
    registrar: Pick<CubeSubgraphRegistrar, 'register' | 'discard'>;
    createId(): string;
  }) {
    this.#registrar = options.registrar;
    this.#createId = options.createId;
  }

  /** Create the definitions of one Cube and name those that could not be. */
  add(payload: ImportPayload): AddedCubeDefinitions {
    const staged = remapCubeEmbeddedSubgraphs(payload, this.#createId);
    return { ...staged, warnings: this.#registrar.register(staged.payload) };
  }

  /** Create all definitions of one Cube, or none of them and fail. */
  stage(payload: ImportPayload): StagedCubeDefinitions {
    const added = this.add(payload);
    if (added.warnings.length === 0) return added;
    this.discard(added);
    throw new Error(`Cube embedded definitions could not be staged: ${added.warnings.join(' ')}`);
  }

  /** Remove the definitions of a Cube that did not stay in the workflow. */
  discard(staged: StagedCubeDefinitions): void {
    this.#registrar.discard(staged.definitionIds);
  }
}
