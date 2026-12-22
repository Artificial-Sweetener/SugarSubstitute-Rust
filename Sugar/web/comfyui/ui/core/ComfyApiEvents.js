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
/** Listen to ComfyUI's API client through one owner that detaches exactly what it attached. */
import { isRecord } from '../types/common.js';
/** Whether ComfyUI's API client offers its events. */
function isEventTarget(api) {
    return (isRecord(api) &&
        typeof api.addEventListener === 'function' &&
        typeof api.removeEventListener === 'function');
}
/**
 * Attach listeners to ComfyUI's API client and detach exactly those.
 *
 * A listener is remembered before the host is asked to attach it, so one the host kept before
 * failing is still detached. Attaching a listener twice for one event is one subscription, and
 * detaching one this owner never attached leaves the host alone.
 */
export class ComfyApiEvents {
    #api;
    #attached = new Map();
    /** Bind ComfyUI's API client, or throw when it offers no events. */
    constructor(api) {
        if (!isEventTarget(api))
            throw new TypeError('ComfyUI API events are unavailable.');
        this.#api = api;
    }
    /** Attach a listener for one event, once. */
    addEventListener(name, listener) {
        const listeners = this.#attached.get(name) ?? new Set();
        this.#attached.set(name, listeners);
        if (listeners.has(listener))
            return;
        listeners.add(listener);
        this.#api.addEventListener(name, listener);
    }
    /** Detach a listener this owner attached. */
    removeEventListener(name, listener) {
        const listeners = this.#attached.get(name);
        if (!listeners?.delete(listener))
            return;
        if (!listeners.size)
            this.#attached.delete(name);
        this.#api.removeEventListener(name, listener);
    }
    /** Detach every listener still attached, passing each host failure to `failed` and going on. */
    release(failed) {
        for (const [name, listeners] of [...this.#attached])
            for (const listener of [...listeners])
                try {
                    this.removeEventListener(name, listener);
                }
                catch (error) {
                    failed(name, error);
                }
    }
}
