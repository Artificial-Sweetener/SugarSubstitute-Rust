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
/**
 * Refresh proximity ownership after authoritative LiteGraph mutations.
 */
import { releaseOverlayHooks } from '../ReleaseOverlayHooks.js';
/**
 * Observe graph mutations that can change proximity candidates or noodle ownership.
 */
export class ProximityGraphMutationTracker {
    currentGraph;
    #proximity;
    #scheduler;
    #attachments = new WeakMap();
    #graphs = new Set();
    #disposed = false;
    /**
     * Create a graph mutation tracker.
     */
    constructor(proximity, scheduler, currentGraph) {
        this.currentGraph = currentGraph;
        this.#proximity = proximity;
        this.#scheduler = scheduler;
    }
    /**
     * Attach idempotent mutation hooks to one LiteGraph graph.
     */
    attach(graphValue, notify, report) {
        const graph = graphValue;
        if (!graph || this.#disposed)
            return;
        const existing = this.#attachments.get(graph);
        if (existing) {
            if (report && !existing.report) {
                report(true);
                existing.report = report;
            }
            if (notify !== undefined)
                existing.notify = notify;
            return;
        }
        // These installation flags are observable on the host graph across extension loads.
        if (graph.__sugarcubes_proximity_mutation_wrapped)
            return;
        const flag = Object.getOwnPropertyDescriptor(graph, '__sugarcubes_proximity_mutation_wrapped');
        const restore = [];
        const binding = {
            notify: notify ?? null,
            report,
            restore: () => releaseOverlayHooks(restore.splice(0).reverse()),
        };
        let installed = false;
        this.#attachments.set(graph, binding);
        const reference = new WeakRef(graph);
        this.#graphs.add(reference);
        restore.push(() => this.#graphs.delete(reference));
        const tracker = this;
        const current = () => installed &&
            !this.#disposed &&
            this.#attachments.get(graph) === binding &&
            (!this.currentGraph || this.currentGraph() === graph);
        let pending = false;
        const refreshAfterSettling = () => {
            if (pending)
                return;
            pending = true;
            this.#afterFrames(() => {
                pending = false;
                if (current())
                    this.#refreshNow(graph);
            }, 2);
        };
        const wrap = (key) => {
            const original = key === 'removeLink' ? graph.removeLink : graph[key];
            if (key === 'removeLink' && typeof original !== 'function')
                return;
            const own = Object.hasOwn(graph, key);
            const wrapped = function (...args) {
                const result = original?.call(this, ...args);
                if (this === graph && current()) {
                    if (key === 'onNodeAdded' || key === 'onNodeRemoved')
                        tracker.#refreshNow(this);
                    else
                        refreshAfterSettling();
                    if (key !== 'removeLink')
                        binding.notify?.({ graph: this, reason: key });
                }
                return result;
            };
            restore.push(() => {
                if (graph[key] !== wrapped)
                    return;
                if (own)
                    Reflect.set(graph, key, original);
                else
                    Reflect.deleteProperty(graph, key);
            });
            graph[key] = wrapped;
        };
        try {
            wrap('onNodeAdded');
            wrap('onNodeRemoved');
            wrap('onConnectionChange');
            wrap('onNodeConnectionChange');
            wrap('removeLink');
            restore.push(() => {
                if (installed)
                    graph.__sugarcubes_proximity_mutation_wrapped = false;
                else if (flag)
                    Object.defineProperty(graph, '__sugarcubes_proximity_mutation_wrapped', flag);
                else
                    Reflect.deleteProperty(graph, '__sugarcubes_proximity_mutation_wrapped');
            });
            graph.__sugarcubes_proximity_mutation_wrapped = true;
            restore.push(() => binding.report?.(false));
            report?.(true);
            installed = true;
        }
        catch (error) {
            try {
                this.detach(graph);
            }
            catch (cleanup) {
                throw new AggregateError([error, cleanup], 'Graph mutation setup and recovery failed.', {
                    cause: error,
                });
            }
            throw error;
        }
    }
    /** Invalidate held callbacks and their pending frames before a graph can be reused. */
    detach(graph) {
        const binding = this.#attachments.get(graph);
        if (!binding)
            return;
        this.#attachments.delete(graph);
        binding.restore();
    }
    /** Release only callbacks we still own and suppress pending frame work after teardown. */
    dispose() {
        this.#disposed = true;
        const graphs = [...this.#graphs].reverse();
        this.#graphs.clear();
        releaseOverlayHooks(graphs.map((reference) => () => {
            const graph = reference.deref();
            if (graph)
                this.detach(graph);
        }));
    }
    /**
     * Request a candidate refresh without creating work while proximity is disabled.
     */
    #refreshNow(graph) {
        if (!this.#disposed && this.#proximity.isProximityEnabled()) {
            this.#proximity.schedulePreview({ graph });
        }
    }
    /**
     * Run after a bounded number of animation frames.
     */
    #afterFrames(callback, remainingFrames) {
        if (remainingFrames <= 0 || typeof this.#scheduler?.raf !== 'function') {
            callback();
            return;
        }
        this.#scheduler.raf(() => this.#afterFrames(callback, remainingFrames - 1));
    }
}
