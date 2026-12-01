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
/** Own the accessible Output Canvas affordance across identified native action-bar mounts. */
import { COMFY_QUEUE_TOGGLE, COMFY_ACTION_BAR, findComfyActionBar, } from '../../core/ComfyToolbarLandmarks.js';
import { sharedIconUrl } from '../../core/SharedElements.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';
import { readPluginMode, subscribePluginMode } from '../../core/PluginMode.js';
/** Reuse one toolbar button without moving Comfy controls or acquiring image resources. */
export class ComfyCanvasToolbar {
    document;
    toggle;
    #icon;
    #button;
    #observer = null;
    #disposed = false;
    #available = false;
    #stopMode = null;
    /** Construct safe static icon/text chrome and bind the shared workspace toggle. */
    constructor(document, toggle) {
        this.document = document;
        this.toggle = toggle;
        this.#button = document.createElement('button');
        this.#button.className = 'sc-output-canvas-toggle';
        this.#button.type = 'button';
        this.#button.setAttribute('aria-label', 'Toggle output canvas');
        this.#icon = document.createElement('span');
        this.#icon.setAttribute('aria-hidden', 'true');
        this.#button.append(this.#icon);
        this.#showDestination(false);
        this.#button.addEventListener('click', toggle);
    }
    /** Observe only action-bar mounting and local host content replacement. */
    setup() {
        if (this.#observer || this.#disposed)
            return;
        this.#stopMode = subscribePluginMode(this.document, () => this.#mode());
        this.#mode();
        this.#observer = new HostSurfaceObserver(this.document.body, COMFY_ACTION_BAR, this.#attach, {
            content: true,
        });
        this.#attach();
    }
    /** Reflect actual drawer/workspace availability rather than merely stored desktop visibility. */
    update(visible, available) {
        this.#button.setAttribute('aria-pressed', String(visible));
        this.#button.title = visible ? 'Close output canvas' : 'Open output canvas';
        this.#showDestination(visible);
        this.#available = available;
        this.#mode();
    }
    /** Release toolbar observation and the owned control with the canvas host. */
    dispose() {
        this.#disposed = true;
        this.#observer?.disconnect();
        this.#stopMode?.();
        this.#button.removeEventListener('click', this.toggle);
        this.#button.remove();
    }
    /** Show where the button goes: the solid side bar opens the canvas, the hollow one closes it. */
    #showDestination(visible) {
        this.#icon.style.setProperty('--sc-output-icon', `url("${sharedIconUrl(visible ? 'canvas-close' : 'canvas-open')}")`);
    }
    /** Remove the affordance while the workspace owner enforces Plugin Mode's closed canvas. */
    #mode() {
        const plugin = readPluginMode(this.document);
        this.#button.hidden = plugin;
        this.#button.disabled = !this.#available || plugin;
    }
    /** Insert alongside existing SugarCubes view controls, retaining all native node identity. */
    #attach = () => {
        if (this.#disposed)
            return;
        const bar = findComfyActionBar(this.document);
        const queue = bar?.querySelector(COMFY_QUEUE_TOGGLE);
        let slot = queue?.parentElement ?? null;
        while (slot && slot.parentElement !== bar)
            slot = slot.parentElement;
        if (!bar || !slot) {
            this.#button.remove();
            return;
        }
        const masonry = bar.querySelector('.sugarcubes-masonry-toggle');
        const anchor = masonry?.parentElement === bar ? masonry : slot;
        if (this.#button.parentElement !== bar || this.#button.previousElementSibling !== anchor)
            bar.insertBefore(this.#button, anchor.nextSibling);
    };
}
