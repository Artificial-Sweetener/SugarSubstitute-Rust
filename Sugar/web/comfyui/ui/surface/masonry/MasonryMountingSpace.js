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
/**
 * Follow the space of masonry content while its cards mount.
 *
 * Cards get a fixed column width before they mount, and masonry is packed only once its prompts are
 * presented. A prompt in a column without width is never presented, so masonry that gets its space
 * after its cards, as when ComfyUI leaves App Mode for another workflow, has to widen the columns
 * its prompts are waiting in.
 */
export class MasonryMountingSpace {
    content;
    #observer = null;
    /** Bind the content whose width the columns share. */
    constructor(content) {
        this.content = content;
    }
    /** Report when the content is no longer as wide as the columns were given. */
    follow(width, changed) {
        this.release();
        const Observer = this.content.ownerDocument.defaultView?.ResizeObserver;
        if (typeof Observer !== 'function')
            return;
        let columns = width;
        this.#observer = new Observer((entries) => {
            const available = entries.at(-1)?.contentRect.width ?? columns;
            // Whole pixels were given; the final packing settles a remaining fraction.
            if (Math.abs(available - columns) <= 1)
                return;
            columns = available;
            changed();
        });
        this.#observer.observe(this.content);
    }
    /** Leave the width to the observer of the mounted cards. */
    release() {
        this.#observer?.disconnect();
        this.#observer = null;
    }
}
