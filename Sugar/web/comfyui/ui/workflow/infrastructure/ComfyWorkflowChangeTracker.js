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
/** Own every SugarCubes contact with Comfy's workflow change tracker. */
import { COMFY_GRAPH_EXTRA, comfyGraphExtra, setComfyGraphExtra, } from '../../graph/ComfyGraphExtra.js';
import { comfyStepRecorder, prepareHistoryHook } from '../../core/ComfyHistoryHook.js';
import { comfyTrackedGraph, parseComfyWorkflowDocument, setComfyTrackedBaseline, setComfyTrackedGraph, } from '../../core/ComfyTrackedDocument.js';
import { checkedWorkflowTracker } from '../../core/ComfyTrackedWorkflow.js';
import { comfyApplicationRootGraph } from '../../core/ComfyApplicationGraph.js';
import { announceComfyGraphEdit } from '../../graph/ComfyGraphHistory.js';
import { optionalComfyGraphSnapshot } from '../../graph/ComfyGraphSerialization.js';
import { comfyExtensionManager } from '../../core/ComfyExtensionManager.js';
import { activeComfyWorkflowOr, comfyWorkflowStoreOr } from '../../core/ComfyWorkflowStore.js';
import { isRecord } from '../../types/common.js';
import { WORKFLOW_VIEW_EXTRA } from './ComfyWorkflowViewDocument.js';
/**
 * Own SugarCubes' contact with Comfy's workflow change tracker: shortcuts another surface consumed
 * stay out of workflow history, and the view a workflow records is written without becoming a
 * step in that history.
 *
 * Comfy listens for keys on the window in the capture phase, before any surface inside the
 * document, and walks workflow history a frame later whatever that surface did with the key. A
 * surface with its own history, such as the editing canvas, consumes the shortcut by preventing
 * its default; without this adapter the workflow would then be rolled back as well, reloading the
 * graph underneath the surface. The adapter wraps the history owner's shortcut entry point once
 * per tracker class so a consumed shortcut is reported as handled and changes nothing.
 */
export class ComfyWorkflowChangeTracker {
    app;
    window;
    report;
    #wrapped = new Map();
    #active = false;
    #reported = false;
    #viewReported = false;
    /** Borrow the host app and window; `report` receives a host that no longer fits. */
    constructor(app, window, report) {
        this.app = app;
        this.window = window;
        this.report = report;
    }
    /** Start guarding; the tracker is adopted lazily because workflows open after setup. */
    install() {
        if (this.#active)
            return;
        this.#active = true;
        // Comfy's own listener is registered first, and defers its history walk to the next frame,
        // so adopting the active tracker here always precedes that walk.
        this.window.addEventListener('keydown', this.#adopt, true);
    }
    /** Restore every tracker class this adapter wrapped. */
    dispose() {
        if (!this.#active)
            return;
        this.#active = false;
        this.window.removeEventListener('keydown', this.#adopt, true);
        for (const release of [...this.#wrapped.values()].reverse()) {
            try {
                release();
            }
            catch (error) {
                this.report(error);
            }
        }
        this.#wrapped.clear();
    }
    /** Keep a secondary recovery failure separate from the original extension error. */
    reportCleanupFailure(error) {
        this.report(error);
    }
    #adopt = () => {
        const prototype = this.#trackerClass();
        if (!prototype || this.#wrapped.has(prototype))
            return;
        try {
            const hook = prepareHistoryHook(prototype, 'undoRedo');
            const original = hook.original;
            if (!original) {
                if (!this.#reported)
                    this.report(new TypeError('Comfy workflow history shortcuts are unavailable.'));
                this.#reported = true;
                return;
            }
            let installed = true;
            const release = hook.install(function guarded(...args) {
                const event = args[0];
                if (installed && event instanceof Event && event.defaultPrevented)
                    return Promise.resolve(true);
                return original.apply(this, args);
            });
            this.#wrapped.set(prototype, () => {
                installed = false;
                release();
            });
        }
        catch (error) {
            if (!this.#reported)
                this.report(error);
            this.#reported = true;
        }
    };
    /**
     * Record in the active workflow which view it is showing, without an undo step.
     *
     * Comfy's undo reloads a stored copy of the workflow, and its unsaved mark compares the copy it
     * opened with the current one. The view is written into the live graph, the current copy and
     * every stored undo and redo copy, so no step is recorded, undoing other edits keeps the view,
     * and the workflow shows unsaved until it is saved. Returns false, reported once, when the
     * tracker no longer has that shape; the view is then kept only for this session.
     */
    recordView(view) {
        const tracker = this.#tracker();
        const graph = isRecord(this.app) ? comfyApplicationRootGraph(this.app) : null;
        const queues = tracker ? [tracker.undoQueue, tracker.redoQueue] : [];
        if (!tracker ||
            !isRecord(graph) ||
            !isRecord(comfyTrackedGraph(tracker)) ||
            !queues.every(Array.isArray) ||
            typeof tracker.updateModified !== 'function') {
            if (!this.#viewReported)
                this.report(new TypeError('Comfy workflow view recording is unavailable.'));
            this.#viewReported = true;
            return false;
        }
        const viewed = (extra) => ({
            ...(isRecord(extra) ? extra : {}),
            [WORKFLOW_VIEW_EXTRA]: view,
        });
        // Stored copies are replaced, never changed in place: on a workflow with no edits Comfy's
        // opened copy is the very object it holds as current, and it must keep its own view.
        const copy = (state) => isRecord(state) ? { ...state, [COMFY_GRAPH_EXTRA]: viewed(comfyGraphExtra(state)) } : state;
        setComfyGraphExtra(graph, viewed(comfyGraphExtra(graph)));
        setComfyTrackedGraph(tracker, copy(comfyTrackedGraph(tracker)));
        for (const queue of queues)
            for (const [index, state] of queue.entries())
                queue[index] = copy(state);
        Reflect.apply(tracker.updateModified, tracker, []);
        return true;
    }
    /**
     * Write what a loaded workflow takes up by itself, such as its restored input pictures, into the
     * workflow as Comfy loaded it. It is nobody's edit: undo has no step for it, and a workflow with
     * nothing unsaved stays that way. An edit made before it is recorded first, as its own step;
     * one that is still open records this with it when it ends.
     */
    amend(edited, write) {
        const workflow = this.#workflow();
        const tracker = checkedWorkflowTracker(workflow);
        const recordStep = tracker && comfyStepRecorder(tracker);
        const graph = isRecord(this.app)
            ? comfyApplicationRootGraph(this.app)
            : null;
        if (!workflow || !recordStep || !graph || typeof tracker.updateModified !== 'function') {
            write();
            return;
        }
        recordStep();
        const unsaved = workflow.isModified === true;
        write();
        const document = parseComfyWorkflowDocument(JSON.stringify(optionalComfyGraphSnapshot(graph)));
        if (!document)
            return;
        setComfyTrackedGraph(tracker, document);
        if (!unsaved)
            setComfyTrackedBaseline(tracker, document);
        Reflect.apply(tracker.updateModified, tracker, []);
        announceComfyGraphEdit(edited);
    }
    /** The workflow whose graph is shown. */
    #workflow() {
        const manager = comfyExtensionManager(this.app, null);
        const store = manager ? comfyWorkflowStoreOr(manager, null) : null;
        const workflow = store ? activeComfyWorkflowOr(store, null) : null;
        return isRecord(workflow) ? workflow : null;
    }
    /** The active workflow's history owner. */
    #tracker() {
        return checkedWorkflowTracker(this.#workflow());
    }
    /** The class of the active workflow's history owner, shared by every open workflow. */
    #trackerClass() {
        const tracker = this.#tracker();
        const prototype = tracker ? Object.getPrototypeOf(tracker) : null;
        return isRecord(prototype) && prototype !== Object.prototype ? prototype : null;
    }
}
