//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Own Comfy's queue status banner in the frame and in the native editor. */
import { isRecord } from '../types/common.js';
import { whenHostComfyStore } from './ComfyPiniaStores.js';
/** Both generation surfaces target the same host queue notification. */
export const COMFY_QUEUE_NOTIFICATION = '[data-testid="queue-notification-banner"]';
const failureIcon = '[data-testid="notification-icon"][class~="icon-[lucide--circle-alert]"]';
/** The banner carries a count, without a prompt ID. Check the queue's own newest-first snapshot. */
function latestFailure(store) {
    if (!Array.isArray(store.historyTasks))
        return null;
    for (const task of store.historyTasks) {
        if (!isRecord(task))
            return null;
        if (task.status === 'completed')
            continue;
        if (task.status !== 'failed' && task.status !== 'cancelled')
            return null;
        return typeof task.jobId === 'string' ? task.jobId : null;
    }
    return null;
}
/**
 * Comfy can queue several delayed failure banners for one run. Leave queued and successful
 * statuses visible. Release failure presentation as soon as another job owns the failure.
 */
export class ComfyQueueNotifications {
    document;
    owns;
    #style;
    #release;
    #unsubscribe = null;
    #disposed = false;
    /** Observe the existing queue refresh. No additional history requests or reactive deep watches. */
    constructor(document, owns) {
        this.document = document;
        this.owns = owns;
        this.#style = document.createElement('style');
        this.#style.textContent =
            COMFY_QUEUE_NOTIFICATION + ':has(' + failureIcon + '){display:none!important}';
        this.#release = whenHostComfyStore(document, 'queue', (store) => {
            if (!isRecord(store) || typeof store.$onAction !== 'function')
                return;
            const sync = () => this.#sync(store);
            const stop = store.$onAction((action) => {
                if (isRecord(action) && action.name === 'update' && typeof action.after === 'function')
                    action.after(sync);
            });
            if (typeof stop === 'function')
                this.#unsubscribe = () => {
                    stop();
                };
            sync();
        });
    }
    /** A missing or changed host shape always leaves the native surface available. */
    #sync(store) {
        if (this.#disposed)
            return;
        const id = latestFailure(store);
        if (!id || !this.owns(id))
            this.#style.remove();
        else if (!this.#style.isConnected)
            this.document.head.append(this.#style);
    }
    /** Retire the listener, any pending refresh and the exact style this owner installed. */
    dispose() {
        this.#disposed = true;
        this.#release();
        this.#unsubscribe?.();
        this.#style.remove();
    }
}
