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
import { hasHistoryCallback, prepareHistoryHook, } from '../core/ComfyHistoryHook.js';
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
    #generation = 0;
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
        const canvas = storedComfyApplicationCanvas(this.app);
        const start = prepareHistoryHook(canvas, 'onBeforeChange');
        const end = prepareHistoryHook(canvas, 'onAfterChange');
        const emits = hasHistoryCallback(canvas, 'emitBeforeChange') &&
            hasHistoryCallback(canvas, 'emitAfterChange');
        const emitStart = emits ? prepareHistoryHook(canvas, 'emitBeforeChange') : null;
        const emitEnd = emits ? prepareHistoryHook(canvas, 'emitAfterChange') : null;
        this.#active = true;
        try {
            this.#bind(canvas, start, end);
            if (emitStart && emitEnd)
                this.#bind(canvas, emitStart, emitEnd);
            this.tracker.install();
            this.document.defaultView?.addEventListener('pagehide', this.#dispose);
        }
        catch (error) {
            this.dispose();
            throw error;
        }
    }
    /** Keep graph hydration inside the host load rather than recording another user edit. */
    setConfiguring(configuring) {
        if (configuring)
            this.#generation++;
        this.#configuring = configuring;
    }
    /** Restore only callbacks still owned by this adapter and balance outstanding native entries. */
    dispose() {
        if (!this.#active)
            return;
        this.#active = false;
        this.document.defaultView?.removeEventListener('pagehide', this.#dispose);
        this.tracker.dispose();
        for (const dispose of this.#bindings.splice(0).reverse()) {
            try {
                dispose();
            }
            catch (error) {
                this.tracker.reportCleanupFailure(error);
            }
        }
    }
    /** Bridge both native transaction vocabularies without replacing their event or callback chains. */
    #bind(canvas, start, end) {
        const pending = [];
        let installed = true;
        const enter = () => this.#configuring || !isRecord(this.app) || storedComfyApplicationCanvas(this.app) !== canvas
            ? null
            : this.#entry(canvas);
        const abort = (frame) => {
            const index = pending.indexOf(frame);
            if (index < 0)
                return;
            pending.splice(index, 1);
            try {
                frame.entry?.finish(false);
            }
            catch (error) {
                this.tracker.reportCleanupFailure(error);
            }
        };
        /** Open one frame per notification, even when a sibling completes before a rejection. */
        function before(...args) {
            if (!installed)
                return start.original?.apply(this, args);
            const frame = { entry: enter() };
            pending.push(frame);
            try {
                const result = start.original?.apply(this, args);
                if (isRecord(result) && typeof result.then === 'function')
                    void Promise.resolve(result).catch(() => abort(frame));
                return result;
            }
            catch (error) {
                abort(frame);
                throw error;
            }
        }
        /** Preserve the native return and reconcile only the matching pending edit. */
        function after(...args) {
            const frame = pending.pop();
            let result;
            try {
                result = end.original?.apply(this, args);
            }
            catch (error) {
                try {
                    frame?.entry?.finish(false);
                }
                catch (cleanup) {
                    report(cleanup);
                }
                throw error;
            }
            frame?.entry?.finish(installed);
            return result;
        }
        const report = (error) => this.tracker.reportCleanupFailure(error);
        this.#bindings.push(start.install(before));
        this.#bindings.push(end.install(after));
        this.#bindings.push(() => {
            installed = false;
            for (const frame of pending.splice(0).reverse()) {
                try {
                    frame.entry?.finish(false);
                }
                catch (error) {
                    report(error);
                }
            }
        });
    }
    /** Read the workflow and tracker together so a later tab switch invalidates both. */
    #currentTracker() {
        const manager = comfyExtensionManager(this.app, null);
        const store = manager ? comfyWorkflowStoreOr(manager, null) : null;
        const workflow = store == null ? undefined : activeComfyWorkflow(store);
        return isRecord(workflow) ? { workflow, tracker: comfyWorkflowTracker(workflow) } : null;
    }
    /** Validate the host tracker without copying its state, queue, or undo policy. */
    #entry(canvas) {
        const currentWorkflow = this.#currentTracker();
        if (!currentWorkflow)
            return null;
        const { workflow, tracker } = currentWorkflow;
        if (!isRecord(tracker) ||
            typeof tracker.beforeChange !== 'function' ||
            typeof tracker.afterChange !== 'function')
            throw new TypeError('Comfy workflow transaction history is unavailable.');
        if (tracker._restoringState === true)
            return null;
        const generation = this.#generation;
        const after = tracker.afterChange;
        if (hasHistoryCallback(tracker, 'captureCanvasState'))
            prepareHistoryHook(tracker, 'captureCanvasState');
        tracker.beforeChange();
        return {
            finish: (commit) => {
                const current = () => {
                    if (!this.#active ||
                        generation !== this.#generation ||
                        !isRecord(this.app) ||
                        storedComfyApplicationCanvas(this.app) !== canvas)
                        return false;
                    const active = this.#currentTracker();
                    return active?.workflow === workflow && active.tracker === tracker;
                };
                try {
                    if (commit && current())
                        this.beforeCommit();
                }
                finally {
                    // Native afterChange decrements depth, then captures the active canvas at depth zero.
                    // Balance the exact opened tracker, suppressing only that capture for a retired document.
                    const restore = !current() && hasHistoryCallback(tracker, 'captureCanvasState')
                        ? prepareHistoryHook(tracker, 'captureCanvasState').install(() => undefined)
                        : undefined;
                    try {
                        after.call(tracker);
                    }
                    finally {
                        restore?.();
                    }
                }
            },
        };
    }
    /** Release the bridge with its document lifetime. */
    #dispose = () => this.dispose();
}
