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
import { captureComfyStoreSubscription } from './ComfyStoreSubscription.js';
/** Both generation surfaces target the same host queue notification. */
export const COMFY_QUEUE_NOTIFICATION = '[data-testid="queue-notification-banner"]';
const failureIcon = '[data-testid="notification-icon"][class~="icon-[lucide--circle-alert]"]';
/** The banner carries a count, without a prompt ID. Check the queue's own newest-first snapshot. */
function latestFailure(history) {
    if (!Array.isArray(history))
        return null;
    for (const task of history) {
        if (!isRecord(task))
            return null;
        if (task.status === 'completed')
            continue;
        if (task.status !== 'failed' && task.status !== 'cancelled')
            return null;
        const id = task.jobId;
        if (typeof id !== 'string')
            return null;
        const detail = task.status === 'failed' ? task.executionError : null;
        return {
            id,
            detail: isRecord(detail) &&
                detail.prompt_id === id &&
                typeof detail.exception_message === 'string' &&
                detail.exception_message.trim()
                ? detail
                : null,
        };
    }
    return null;
}
/** Comfy coalesces in-flight actions. Its internal refresh replaces history without an action. */
function observeHistory(store, changed) {
    const subscribe = captureComfyStoreSubscription(store, 'top-level');
    if (subscribe) {
        let current = store.historyTasks;
        return subscribe(() => {
            const next = store.historyTasks;
            if (next === current)
                return;
            current = next;
            changed(next);
        }, 'sync');
    }
    if (typeof store.$onAction !== 'function')
        return null;
    return store.$onAction((action) => {
        if (isRecord(action) && action.name === 'update' && typeof action.after === 'function')
            action.after(() => changed(store.historyTasks));
    });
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
    #latest = null;
    #disposed = false;
    /** Observe the existing queue refresh. No additional history requests or reactive deep watches. */
    constructor(document, owns, report) {
        this.document = document;
        this.owns = owns;
        this.#style = document.createElement('style');
        this.#style.textContent =
            COMFY_QUEUE_NOTIFICATION + ':has(' + failureIcon + '){display:none!important}';
        this.#release = whenHostComfyStore(document, 'queue', (store) => {
            if (!isRecord(store))
                return;
            const sync = (history) => {
                if (this.#disposed)
                    return;
                const failure = latestFailure(history);
                this.#latest = failure?.id ?? null;
                // The jobs snapshot can beat the WebSocket event, even while an older banner is queued.
                if (failure?.detail && !this.owns(failure.id))
                    report(failure.detail);
                this.refresh();
            };
            const stop = observeHistory(store, sync);
            if (typeof stop !== 'function')
                return;
            this.#unsubscribe = () => {
                stop();
            };
            // A history already on screen is not a new failure.
            this.#latest = latestFailure(store.historyTasks)?.id ?? null;
            this.refresh();
        });
    }
    /** History and a report for its newest failure may arrive in either order. */
    refresh() {
        if (this.#disposed)
            return;
        if (!this.#latest || !this.owns(this.#latest))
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
