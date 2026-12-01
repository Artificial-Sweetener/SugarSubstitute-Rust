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
/** Own the icon-only view affordance and its position in Comfy's action bar. */
import { COMFY_QUEUE_TOGGLE, COMFY_ACTION_BAR, findComfyActionBar, } from '../../core/ComfyToolbarLandmarks.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';
import { WorkflowViewIcon } from './WorkflowViewIcon.js';
/** Retain the native toolbar affordance across identified action-bar mounts. */
export class WorkflowMasonryToolbarButton {
    #document;
    #button;
    #icon;
    #presence = null;
    #toggle;
    #disposed = false;
    /** Create one accessible button and reuse it across native toolbar replacements. */
    constructor(documentRef, toggle) {
        this.#document = documentRef;
        this.#toggle = toggle;
        this.#button = documentRef.createElement('button');
        this.#button.className = 'sugarcubes-masonry-toggle';
        this.#button.type = 'button';
        this.#button.setAttribute('aria-label', 'Toggle workflow masonry');
        // The icon shows the destination: masonry tiles while the graph shows.
        this.#icon = new WorkflowViewIcon(documentRef, 1);
        this.#icon.element.classList.add('sugarcubes-masonry-toggle__icon');
        this.#button.append(this.#icon.element);
        this.#button.addEventListener('click', toggle);
        this.update(false, false);
    }
    /** Observe native toolbar mounts after Comfy setup. */
    setup() {
        if (this.#disposed)
            return;
        this.#presence = new HostSurfaceObserver(this.#document.body, COMFY_ACTION_BAR, () => this.#attach(), { content: true });
        this.#attach();
    }
    /**
     * Show the destination view while exposing current state to assistive technology. A change of
     * view animates the icon from one arrangement to the other; the first state is drawn at once.
     */
    update(active, available, unavailableReason) {
        const destination = active ? 'graph' : 'masonry';
        if (this.#button.dataset.view !== destination) {
            const first = this.#button.dataset.view === undefined;
            this.#button.dataset.view = destination;
            const position = destination === 'graph' ? 0 : 1;
            if (first)
                this.#icon.pose(position);
            else
                this.#icon.animateTo(position);
        }
        this.#button.setAttribute('aria-pressed', String(active));
        this.#button.disabled = !available;
        this.#button.title = available
            ? `Switch to ${destination} view`
            : (unavailableReason ?? 'Masonry requires Nodes 2.0');
    }
    /** Release the toolbar observer and click handler with the owning host. */
    dispose() {
        this.#disposed = true;
        this.#presence?.disconnect();
        this.#icon.dispose();
        this.#button.removeEventListener('click', this.#toggle);
        this.#button.remove();
    }
    /** Insert after the native queue slot without moving host DOM or depending on panel state. */
    #attach() {
        if (this.#disposed)
            return;
        const bar = findComfyActionBar(this.#document);
        const queue = bar?.querySelector(COMFY_QUEUE_TOGGLE);
        let slot = queue?.parentElement ?? null;
        while (slot && slot.parentElement !== bar)
            slot = slot.parentElement;
        if (!bar || !queue || !slot) {
            this.#button.remove();
            return;
        }
        if (this.#button.previousElementSibling !== slot || this.#button.parentElement !== bar)
            bar.insertBefore(this.#button, slot.nextSibling);
    }
}
