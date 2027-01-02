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
import { WorkflowPromptHeights } from '../application/WorkflowPromptHeights.js';
import { WorkflowViewPreferences, } from '../application/WorkflowViewPreferences.js';
/** Identify browser-local view metadata, separate from user workflow documents. */
export const PROMPT_HEIGHT_STORAGE_KEY = 'SugarCubes.PromptHeights.v1';
/** Browser view history for canvas visibility, editor width and masonry scroll. */
export const WORKFLOW_VIEW_STORAGE_KEY = 'SugarCubes.WorkflowViews.v1';
/** Adapt storage and authoritative session commitment to one shared presentation owner. */
export class ComfyWorkflowViewPreferences {
    sessions;
    storage;
    defaultCanvas;
    documents;
    logger;
    #views;
    #listeners = new Set();
    #stop = null;
    #ready = false;
    #desktop = false;
    #heights;
    #entryFor = null;
    /** Inject browser persistence so invalid/unavailable storage never blocks workflow switching. */
    constructor(sessions, storage, defaultCanvas, documents, logger) {
        this.sessions = sessions;
        this.storage = storage;
        this.defaultCanvas = defaultCanvas;
        this.documents = documents;
        this.logger = logger;
        this.#views = new WorkflowViewPreferences(this.#read(WORKFLOW_VIEW_STORAGE_KEY), (value) => {
            if (!this.#desktop)
                this.#write(WORKFLOW_VIEW_STORAGE_KEY, value);
        });
    }
    /** Read each kind of view preference once on first use. */
    #read(key) {
        try {
            const json = this.storage()?.getItem(key);
            if (json && json.length <= 2_000_000)
                return JSON.parse(json);
        }
        catch (error) {
            this.logger.warn('SugarCubes could not restore workflow view preferences.', { key, error });
        }
        return null;
    }
    /** Keep recent choices readable even for unusually large histories. */
    #write(key, records) {
        try {
            let history = records;
            let json = JSON.stringify(history);
            while (json.length > 2_000_000 && history.length > 1) {
                history = history.slice(Math.ceil(history.length / 2));
                json = JSON.stringify(history);
            }
            this.storage()?.setItem(key, json);
        }
        catch (error) {
            this.logger.warn('SugarCubes could not persist workflow view preferences.', { key, error });
        }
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
    useDesktopCheckpoint(enabled, entryFor = null) {
        this.#desktop = enabled;
        this.#entryFor = entryFor;
    }
    /** Capture the workflow once, including editors constructed before their graph commits. */
    promptHeight(field) {
        const heights = (this.#heights ??= new WorkflowPromptHeights(this.#read(PROMPT_HEIGHT_STORAGE_KEY), (records) => this.#write(PROMPT_HEIGHT_STORAGE_KEY, records)));
        const bind = () => {
            const { active, loading } = this.sessions.read();
            if (!active || loading)
                return null;
            this.#bindHeights(active);
            return heights.field(active.sessionId, field);
        };
        let memory = bind();
        return {
            read: () => memory?.read() ?? null,
            record: (height) => memory?.record(height),
            subscribe: (restore) => {
                if (memory)
                    return memory.subscribe(restore);
                let stop = this.subscribe(() => {
                    memory = bind();
                    if (!memory)
                        return;
                    stop();
                    stop = memory.subscribe(restore);
                    restore();
                });
                return () => stop();
            },
        };
    }
    /** Keep desktop drafts scoped to the host's durable occurrence, never an untitled filename. */
    #bindHeights(context) {
        this.#heights?.bind(context.sessionId, this.documents.savedPath?.(context.sessionId) ?? null, this.#entryFor?.(context) ?? null);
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
        this.#bindHeights(context);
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
        const ids = snapshot.open.map((context) => context.sessionId);
        this.#views.retain(ids);
        this.#heights?.retain(ids);
        if (this.#heights && !snapshot.loading)
            for (const context of snapshot.open)
                this.#bindHeights(context);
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
