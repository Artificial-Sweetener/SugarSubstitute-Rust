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
/** Leave native diagnostics, queue state and events intact when a scene notice owns presentation. */
import { whenHostComfyStore } from '../../core/ComfyPiniaStores.js';
import { ComfyQueueNotifications } from '../../core/ComfyQueueNotifications.js';
import { comfySubmissionErrors } from '../../core/ComfyErrorDetails.js';
import { backendFailure } from '../../core/BackendFailure.js';
import { isRecord } from '../../types/common.js';
import { decodeComfyPromptId } from './ComfyExecutionEventDecoder.js';
/** Match the diagnostics recorded by the host for this rejection, including node-only validation. */
function recordedRefusal(store, error, graph) {
    if (!isRecord(error) || !isRecord(error.response))
        return false;
    const submission = comfySubmissionErrors(store, graph);
    if (!submission)
        return false;
    const nodes = error.response.node_errors;
    const recorded = submission.nodes;
    if (isRecord(nodes) && Object.keys(nodes).length) {
        return (isRecord(recorded) &&
            Object.keys(nodes).length === Object.keys(recorded).length &&
            Object.entries(nodes).every(([id, node]) => {
                const other = recorded[id];
                // Pinia can wrap each record in a reactive proxy.
                return (isRecord(node) &&
                    isRecord(other) &&
                    Array.isArray(node.errors) &&
                    Array.isArray(other.errors) &&
                    node.errors.length === other.errors.length &&
                    node.errors.every((item, index) => {
                        const candidate = Array.isArray(other.errors) ? other.errors[index] : null;
                        return (isRecord(item) &&
                            isRecord(candidate) &&
                            item.message === candidate.message &&
                            item.type === candidate.type);
                    }));
            }));
    }
    const message = backendFailure(error.response).message;
    return !!message && isRecord(submission.prompt) && submission.prompt.message === message;
}
/** Intercept just the automatic display actions. An explicit request for a job stays native. */
export class ComfySceneErrorPresentation {
    rejection;
    report;
    #recent = new Set();
    #release = [];
    #displayed = new WeakSet();
    #errors = null;
    #document = null;
    #queue = null;
    #disposed = false;
    /** A rejection belongs to the host's current handover only, even across two identical presses. */
    constructor(rejection, report) {
        this.rejection = rejection;
        this.report = report;
    }
    /** Attach to existing stores or to a lazily created store before its first use. */
    install(document) {
        this.#document = document;
        for (const name of ['executionError', 'errorOverlay', 'dialog'])
            this.#release.push(whenHostComfyStore(document, name, (store) => this.bind(name, store)));
    }
    /** Follow the host's job-aware presentation when available, and its synchronous one otherwise. */
    bind(name, store) {
        if (!isRecord(store) || this.#disposed)
            return;
        if (name === 'dialog') {
            this.#guard(store, 'showDialog', ([request]) => {
                if (!isRecord(request))
                    return false;
                if (request.key === 'global-execution-error')
                    return this.#legacyDisplay();
                if (request.key !== 'global-error' || !isRecord(request.props))
                    return false;
                const problem = request.props.error;
                const reason = this.rejection();
                return (reason instanceof Error &&
                    !!reason.stack &&
                    isRecord(problem) &&
                    problem.reportType === 'promptExecutionError' &&
                    problem.traceback === reason.stack);
            });
            return;
        }
        this.#guard(store, 'showExecutionError', (args) => args.some((arg) => this.#display(arg)));
        if (name === 'errorOverlay')
            return;
        this.#errors = store;
        this.#guard(store, 'showErrorOverlayIfViewed', ([graph]) => typeof graph === 'string' && recordedRefusal(store, this.rejection(), graph));
        this.#guard(store, 'showErrorOverlay', () => recordedRefusal(store, this.rejection()) || this.#legacyDisplay());
    }
    /** Host display and the public event can arrive in either order, including after a reconnect. */
    claim(id, detail) {
        if (this.#disposed)
            return false;
        if (this.#recent.has(id))
            return true;
        if (!this.report(id, detail))
            return false;
        this.handled(id);
        return true;
    }
    /** Queue history treats interrupted jobs as failures too. Keep both sorts of job quiet. */
    handled(id) {
        if (this.#disposed)
            return;
        this.#recent.add(id);
        if (this.#recent.size > 512) {
            const oldest = this.#recent.values().next().value;
            if (oldest !== undefined)
                this.#recent.delete(oldest);
        }
        if (this.#queue)
            this.#queue.refresh();
        else
            this.watchQueue();
    }
    /** Follow the first scene's history even if its execution event has not arrived yet. */
    watchQueue() {
        if (!this.#document || this.#queue || this.#disposed)
            return;
        this.#queue = new ComfyQueueNotifications(this.#document, (raw) => {
            const key = decodeComfyPromptId(raw);
            return key !== null && this.#recent.has(key);
        }, (detail) => this.#display(detail));
    }
    /** Only suppress a display after a notice took responsibility for this exact prompt. */
    #display(detail) {
        const id = isRecord(detail) ? decodeComfyPromptId(detail.prompt_id) : null;
        return id !== null && this.claim(id, detail);
    }
    /** Older hosts store the error immediately before opening one overlay or dialog without an ID. */
    #legacyDisplay() {
        if (!this.#errors || typeof this.#errors.showExecutionError === 'function')
            return false;
        const detail = this.#errors.lastExecutionError;
        if (!isRecord(detail) || this.#displayed.has(detail))
            return false;
        this.#displayed.add(detail);
        return this.#display(detail);
    }
    /** Preserve call receivers, return values and later extensions wrapping the same action. */
    #guard(store, method, owned) {
        const original = store[method];
        if (typeof original !== 'function')
            return;
        const active = () => !this.#disposed;
        const wrapper = function (...args) {
            if (active() && owned(args))
                return;
            return Reflect.apply(original, this, args);
        };
        if (!Reflect.set(store, method, wrapper))
            return;
        this.#release.push(() => {
            if (store[method] === wrapper)
                Reflect.set(store, method, original);
        });
    }
    /** Release only actions still owned by this adapter. */
    dispose() {
        this.#disposed = true;
        this.#errors = null;
        this.#document = null;
        this.#queue?.dispose();
        this.#queue = null;
        this.#recent.clear();
        for (const release of this.#release.splice(0))
            release();
    }
}
