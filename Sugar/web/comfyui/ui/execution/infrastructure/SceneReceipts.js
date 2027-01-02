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
/** Keep ordered native priorities and confirmations together for one press. */
import { acceptedComfyPromptId } from '../../core/ComfyQueuedPrompts.js';
import { isRecord } from '../../types/common.js';
/** A scene group uses the host's first priority and one distinct receipt per scene. */
export class SceneReceipts {
    position;
    total;
    #ids = new Set();
    #first = null;
    constructor(position, total) {
        this.position = position;
        this.total = total;
    }
    get count() {
        return this.#ids.size;
    }
    /** Consecutive front insertions reverse a group. Subdivide the first job's priority instead. */
    nextPosition() {
        if (!this.count || this.position === 0)
            return this.position;
        const first = this.position === -1 ? this.#first : this.position;
        if (first === null)
            throw new Error('ComfyUI did not confirm the first scene’s queue position.');
        const next = first + this.count / this.total;
        if (next <= first + (this.count - 1) / this.total ||
            next >= first + 1 ||
            next === 0 ||
            next === -1)
            throw new Error('ComfyUI cannot place the next scene in order.');
        return next;
    }
    confirm(reply) {
        const id = acceptedComfyPromptId(reply);
        if (id === null)
            throw new Error('ComfyUI did not confirm a job ID for this scene.');
        if (this.#ids.has(id))
            throw new Error('ComfyUI returned a duplicate job ID for this scene.');
        if (!this.count &&
            isRecord(reply) &&
            typeof reply.number === 'number' &&
            Number.isFinite(reply.number))
            this.#first = reply.number;
        this.#ids.add(id);
    }
}
