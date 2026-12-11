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
/** Restore workflow views at the committed session boundary without observing presentation DOM. */
import { WorkflowViewPreferences, } from '../application/WorkflowViewPreferences.js';
/** Identify browser-local view metadata, separate from user workflow documents. */
export const WORKFLOW_VIEW_STORAGE_KEY = 'SugarCubes.WorkflowViews.v1';
/** Adapt storage and authoritative session commitment to one shared presentation owner. */
export class ComfyWorkflowViewPreferences {
    sessions;
    defaultCanvas;
    documents;
    #views;
    #listeners = new Set();
    #stop = null;
    #ready = false;
    #desktop = false;
    /** Inject browser persistence so invalid/unavailable storage never blocks workflow switching. */
    constructor(sessions, storage, defaultCanvas, documents, logger) {
        this.sessions = sessions;
        this.defaultCanvas = defaultCanvas;
        this.documents = documents;
        let stored = null;
        try {
            const json = storage()?.getItem(WORKFLOW_VIEW_STORAGE_KEY);
            if (json && json.length <= 2_000_000)
                stored = JSON.parse(json);
        }
        catch (error) {
            logger.warn('SugarCubes could not restore workflow view preferences.', { error });
        }
        this.#views = new WorkflowViewPreferences(stored, (value) => {
            if (this.#desktop)
                return;
            try {
                storage()?.setItem(WORKFLOW_VIEW_STORAGE_KEY, JSON.stringify(value));
            }
            catch (error) {
                logger.warn('SugarCubes could not persist workflow view preferences.', { error });
            }
        });
    }
    /** Read accepted per-workflow choices with no graph or storage access. */
    get snapshot() {
        return this.#views.snapshot;
    }
    /** Expose graph commitment separately from the retained view choice during loading. */
    get ready() {
        return this.#ready;
    }
    /** Embedded preferences migrate browser history on read and persist through native checkpoints. */
    useDesktopCheckpoint(enabled) {
        this.#desktop = enabled;
    }
    /** Present the imported graph according to the same rule used when activating a tab. */
    documentBuilt() {
        const active = this.sessions.read().active;
        if (active && this.#views.projectMasonry(this.documents.opensInMasonry(active.sessionId)))
            this.#publish();
    }
    /** Capture accepted choices for one occurrence without activating its graph or touching storage. */
    capture(sessionId) {
        const context = this.sessions.read().open.find((item) => item.sessionId === sessionId);
        return context
            ? this.#views.snapshotFor({ id: sessionId, path: context.path || null }, () => this.#defaults(context.sessionId))
            : null;
    }
    /** Bind restored choices to an exact current occurrence before output and masonry projection. */
    restore(sessionId, snapshot) {
        const context = this.sessions.read().open.find((item) => item.sessionId === sessionId);
        if (!context)
            throw new Error('Restored workflow presentation occurrence is unavailable.');
        this.#views.restore({ id: context.sessionId, path: context.path || null }, { ...snapshot, masonry: this.documents.opensInMasonry(context.sessionId) });
        this.#synchronize();
        this.#publish();
    }
    /** Where one open workflow's masonry is kept scrolled, for the desktop checkpoint. */
    captureScroll(sessionId) {
        const context = this.sessions.read().open.find((item) => item.sessionId === sessionId);
        return context
            ? this.#views.scrollFor({ id: sessionId, path: context.path || null }).read()
            : null;
    }
    /** Bring back the scroll a restored desktop checkpoint kept for one open workflow. */
    restoreScroll(sessionId, scroll) {
        const context = this.sessions.read().open.find((item) => item.sessionId === sessionId);
        if (!context)
            throw new Error('Restored workflow scroll occurrence is unavailable.');
        this.#views.restoreScroll({ id: context.sessionId, path: context.path || null }, scroll);
    }
    /** Hear whenever any workflow's kept scroll changes. */
    subscribeScroll(listener) {
        return this.#views.subscribeScroll(listener);
    }
    /** Bind once after host setup and ignore intermediate asynchronous graph-load notifications. */
    setup() {
        if (this.#stop)
            return;
        this.#stop = this.sessions.subscribe(this.#synchronize);
        this.#synchronize();
    }
    /** Observe choices without requesting inventory or surface reconstruction. */
    subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }
    /**
     * Persist explicit actions only while the graph has a committed active workflow. A view switch
     * is recorded in the workflow itself, never as a step of its history.
     */
    change(value) {
        if (!this.sessions.read().active || !this.#views.change(value))
            return;
        if (value.masonry !== undefined)
            this.documents.recordView(value.masonry ? 'masonry' : 'graph');
        this.#publish();
    }
    /** The shown workflow's scroll memory, bound to it for as long as its masonry is mounted. */
    bindScroll() {
        const active = this.sessions.read().active;
        return active
            ? this.#views.scrollFor({ id: active.sessionId, path: active.path || null })
            : null;
    }
    /** A workflow opens with the stored canvas choice and the view its document records. */
    #defaults(sessionId) {
        return { canvas: this.defaultCanvas(), masonry: this.documents.opensInMasonry(sessionId) };
    }
    /** Retire the host subscription without changing persisted choices. */
    dispose() {
        this.#stop?.();
        this.#stop = null;
        this.#listeners.clear();
    }
    /** Restore both view choices together only after Comfy commits the target workflow. */
    #synchronize = () => {
        const snapshot = this.sessions.read();
        this.#views.retain(snapshot.open.map((context) => context.sessionId));
        const ready = !snapshot.loading && snapshot.active !== null;
        const changed = ready !== this.#ready;
        this.#ready = ready;
        if (!ready || !snapshot.active) {
            if (changed)
                this.#publish();
            return;
        }
        const context = snapshot.active;
        if (this.#views.activate({ id: context.sessionId, path: context.path }, () => this.#defaults(context.sessionId)) ||
            changed)
            this.#publish();
    };
    /** Deliver one accepted selection/change signal to the canvas and masonry owners. */
    #publish() {
        for (const listener of this.#listeners)
            listener();
    }
}
