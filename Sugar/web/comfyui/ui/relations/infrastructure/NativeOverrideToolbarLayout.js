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
/** Publish native Run docking and intrinsic size changes without observing override animation. */
import { COMFY_ACTION_BAR } from '../../core/ComfyToolbarLandmarks.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';
/** Observe native Run and peer geometry and retain one subscription across chrome replacements. */
export class NativeOverrideToolbarLayout {
    #bar = null;
    #native = null;
    #nativeClass = '';
    #floating = false;
    #peers = new Set();
    #presence = null;
    #size = null;
    #changed = null;
    /** Bind layout notification without owning toolbar placement or persistence. */
    subscribe(changed) {
        this.#changed = changed;
        return () => {
            this.#changed = null;
        };
    }
    /** Follow the actual native Run panel while excluding the owned dock slot. */
    mount(bar) {
        if (this.#bar === bar)
            return;
        if (this.#bar !== bar) {
            this.#presence?.disconnect();
            this.#presence = null;
            this.#bar = bar;
            if (bar)
                this.#presence = new HostSurfaceObserver(bar, COMFY_ACTION_BAR + ',.actionbar', () => this.#reconcile(), {
                    content: true,
                    exclude: '.sc-overrides-dock-slot,.sc-overrides-dock-target',
                    attributes: ['class'],
                });
        }
        this.#reconcile();
    }
    /** Release native observation before host disposal. */
    dispose() {
        this.#presence?.disconnect();
        this.#size?.disconnect();
        this.#presence = null;
        this.#size = null;
        this.#peers.clear();
        this.#bar = null;
        this.#native = null;
        this.#changed = null;
    }
    /** Notify on native mode changes and observe the native controls' independent sizes. */
    #reconcile() {
        const native = this.#bar?.querySelector('.actionbar') ?? null;
        const nativeClass = native?.className ?? '';
        let floating = this.#floating;
        if (native !== this.#native || nativeClass !== this.#nativeClass) {
            const position = native?.ownerDocument.defaultView?.getComputedStyle(native).position;
            floating = position === 'fixed' || position === 'absolute';
            this.#nativeClass = nativeClass;
        }
        let changed = this.#native !== native || floating !== this.#floating;
        if (this.#native !== native) {
            this.#size?.disconnect();
            this.#size = null;
            this.#peers.clear();
            const Observer = native?.ownerDocument.defaultView?.ResizeObserver;
            if (Observer && native) {
                this.#size = new Observer(() => this.#changed?.());
                this.#size.observe(native);
            }
        }
        // Extensions may join the row or change width without changing the Run panel.
        const peers = [...(this.#bar?.children ?? [])].filter((child) => child !== native && !child.matches('.sc-overrides-dock-slot,.sc-overrides-dock-target'));
        for (const peer of this.#peers) {
            if (peers.includes(peer))
                continue;
            this.#size?.unobserve(peer);
            this.#peers.delete(peer);
            changed = true;
        }
        for (const peer of peers) {
            if (this.#peers.has(peer))
                continue;
            this.#peers.add(peer);
            this.#size?.observe(peer);
            changed = true;
        }
        this.#native = native;
        this.#floating = floating;
        if (changed)
            this.#changed?.();
    }
}
