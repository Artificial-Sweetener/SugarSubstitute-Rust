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
/** Connect native graph transactions to Comfy's active workflow history owner. */
import { hasComfyApplicationCanvasRecord, storedComfyApplicationCanvas, } from '../core/ComfyApplicationCanvas.js';
import { comfyWorkflowTracker } from '../core/ComfyTrackedWorkflow.js';
import { comfyExtensionManager } from '../core/ComfyExtensionManager.js';
import { activeComfyWorkflow, comfyWorkflowStoreOr } from '../core/ComfyWorkflowStore.js';
import { isRecord } from '../types/common.js';
/**
 * Keep graph mutation clients independent of Comfy's renderer-specific history registration, and
 * keep that history from acting on a shortcut one of those surfaces consumed.
 */
export class ComfyCanvasHistoryAdapter {
    app;
    document;
    beforeCommit;
    tracker;
    #configuring = false;
    #active = false;
    #bindings = [];
    /** Connect native history and dependent reconciliation to this document's lifetime. */
    constructor(app, document, beforeCommit, tracker) {
        this.app = app;
        this.document = document;
        this.beforeCommit = beforeCommit;
        this.tracker = tracker;
    }
    /** Preserve native callback chains while supplying workflow capture for graph transactions. */
    install() {
        if (this.#active)
            return;
        if (!isRecord(this.app) || !hasComfyApplicationCanvasRecord(this.app))
            throw new TypeError('Comfy canvas history is unavailable.');
        this.#active = true;
        const canvas = storedComfyApplicationCanvas(this.app);
        this.#bind(canvas, 'onBeforeChange', 'onAfterChange');
        if (typeof canvas.emitBeforeChange === 'function' &&
            typeof canvas.emitAfterChange === 'function')
            this.#bind(canvas, 'emitBeforeChange', 'emitAfterChange');
        this.tracker.install();
        this.document.defaultView?.addEventListener('pagehide', this.#dispose);
    }
    /** Keep graph hydration inside the host load rather than recording another user edit. */
    setConfiguring(configuring) {
        this.#configuring = configuring;
    }
    /** Restore only callbacks still owned by this adapter and balance outstanding native entries. */
    dispose() {
        if (!this.#active)
            return;
        this.#active = false;
        for (const dispose of this.#bindings.splice(0))
            dispose();
        this.tracker.dispose();
        this.document.defaultView?.removeEventListener('pagehide', this.#dispose);
    }
    /** Bridge both native transaction vocabularies without replacing their event or callback chains. */
    #bind(canvas, beforeName, afterName) {
        const originalBefore = canvas[beforeName];
        const originalAfter = canvas[afterName];
        const pending = [];
        /** Enter the exact current tracker before invoking native transaction notifications. */
        const before = (...args) => {
            const entry = this.#active && !this.#configuring ? this.#entry() : null;
            pending.push(entry);
            try {
                return typeof originalBefore === 'function'
                    ? originalBefore.apply(canvas, args)
                    : undefined;
            }
            catch (error) {
                pending.pop();
                entry?.finish();
                throw error;
            }
        };
        /** Capture only after the original notification and all nested edits have completed. */
        const after = (...args) => {
            const entry = pending.pop();
            try {
                return typeof originalAfter === 'function' ? originalAfter.apply(canvas, args) : undefined;
            }
            finally {
                try {
                    if (entry)
                        this.beforeCommit();
                }
                finally {
                    entry?.finish();
                }
            }
        };
        canvas[beforeName] = before;
        canvas[afterName] = after;
        this.#bindings.push(() => {
            if (canvas[beforeName] === before)
                canvas[beforeName] = originalBefore;
            if (canvas[afterName] === after)
                canvas[afterName] = originalAfter;
            for (const entry of pending.splice(0))
                entry?.finish();
        });
    }
    /** Validate the host tracker without copying its state, queue, or undo policy. */
    #entry() {
        const manager = comfyExtensionManager(this.app, null);
        const store = manager ? comfyWorkflowStoreOr(manager, null) : null;
        const workflow = store == null ? undefined : activeComfyWorkflow(store);
        if (!isRecord(workflow))
            return null;
        const tracker = comfyWorkflowTracker(workflow);
        if (!isRecord(tracker) ||
            typeof tracker.beforeChange !== 'function' ||
            typeof tracker.afterChange !== 'function')
            throw new TypeError('Comfy workflow transaction history is unavailable.');
        if (tracker._restoringState === true)
            return null;
        const after = tracker.afterChange;
        tracker.beforeChange();
        return {
            finish: () => {
                after.call(tracker);
            },
        };
    }
    /** Release the bridge with its document lifetime. */
    #dispose = () => this.dispose();
}
