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
/** Adapt native face arrows to the Cube chain. */
import { instanceIdentity } from './CubeNodeCatalog.js';
/** Translate face interaction without reproducing graph permissions or geometry. */
export class CubeNodeSwapCoordinator {
    #options;
    /** Share exactly the same chain used by stack dragging and keyboard movement. */
    constructor(options) {
        this.#options = options;
    }
    /** Whether this Cube can move that way, wiring included. */
    canSwap(metadata, direction) {
        const instanceId = instanceIdentity(metadata.instance_id);
        return !!instanceId && this.#options.chain.canMove(instanceId, delta(direction));
    }
    /** Report a refused move through the existing SugarCubes feedback owner. */
    swap(metadata, direction) {
        const instanceId = instanceIdentity(metadata.instance_id);
        if (!instanceId || !this.canSwap(metadata, direction))
            return;
        try {
            this.#options.chain.move(instanceId, delta(direction));
        }
        catch (error) {
            this.#options.reportError(error);
        }
    }
}
/** Translate native horizontal arrows into canonical adjacent movement. */
function delta(direction) {
    return direction === 'left' ? -1 : 1;
}
