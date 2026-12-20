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
 * Own application, graph, collapse, and pointer hook installation.
 */
import { displayedComfyCanvasGraph } from '../graph/ComfyActiveGraph.js';
import { prepareHistoryHook } from '../core/ComfyHistoryHook.js';
import { checkedComfyNodeCollapsed } from '../graph/ComfyNodeFlags.js';
import { comfyDrawingElement } from '../graph/ComfyDrawingSurface.js';
import { writeCanonicalBounds } from '../graph/CubeBounds.js';
/**
 * Install host callbacks while delegating behavior to focused owners.
 *
 * Every host member it wraps is released by {@link dispose}, newest first, and put back only while
 * its wrapper is still the installed one: a wrapper another extension built on top of it keeps
 * its chain, and this wrapper then forwards straight to the host. A SugarCubes failure inside a
 * wrapper is reported and the host callback still runs; the host's own errors pass through.
 */
export class OverlayGraphHookLifecycle {
    cleanHooked = false;
    #bound = null;
    #canvasReleases = [];
    #releases = [];
    #disposed = false;
    adapter;
    scheduler;
    target;
    releaseMoves;
    proximity;
    chrome;
    proximityPointerMoves;
    proximityGraphMutations;
    events;
    requestDirtyRefresh;
    containmentService;
    collisionService;
    constructor(options) {
        Object.assign(this, options);
        this.adapter = options.adapter;
        this.scheduler = options.scheduler;
        this.target = options.target;
        this.releaseMoves = options.releaseMoves;
        this.proximity = options.proximity;
        this.chrome = options.chrome;
        this.proximityPointerMoves = options.proximityPointerMoves;
        this.proximityGraphMutations = options.proximityGraphMutations;
        this.events = options.events;
        this.requestDirtyRefresh = options.requestDirtyRefresh;
        this.containmentService = options.containmentService;
        this.collisionService = options.collisionService;
    }
    /** Retire one displayed graph, including pending work on a root that Comfy may reuse. */
    releaseGraph() {
        const bound = this.#bound;
        this.#bound = null;
        if (bound)
            this.#isolate(() => this.proximityGraphMutations.detach(bound.graph));
        for (const release of this.#canvasReleases.splice(0).reverse())
            this.#isolate(release);
        this.releaseMoves?.();
    }
    /** Release every hook this lifecycle installed, newest first. */
    dispose() {
        this.#disposed = true;
        for (const release of this.#releases.splice(0).reverse())
            this.#isolate(release);
        this.releaseGraph();
        this.cleanHooked = false;
    }
    /** Whether a wrapper still adds SugarCubes behavior; after disposal it only forwards. */
    get #active() {
        return !this.#disposed;
    }
    /** Log a SugarCubes failure that a host callback absorbed, through the adapter's console. */
    #report(error) {
        (this.adapter?.getConsole?.() ?? console).error('SugarCubes could not follow a ComfyUI canvas change.', error);
    }
    /** Run SugarCubes work inside a host callback without letting its failure stop the host. */
    #isolate(work) {
        try {
            return work();
        }
        catch (error) {
            this.#report(error);
            return undefined;
        }
    }
    /** Install `wrapper` as `owner[key]` and register its release. */
    #install(owner, key, wrapper, original) {
        const own = Object.prototype.hasOwnProperty.call(owner, key);
        const releases = owner === this.#bound?.canvas ? this.#canvasReleases : this.#releases;
        const restore = () => {
            if (Reflect.get(owner, key) !== wrapper)
                return;
            if (own)
                Reflect.set(owner, key, original);
            else
                Reflect.deleteProperty(owner, key);
        };
        try {
            if (!Reflect.set(owner, key, wrapper))
                throw new TypeError(`Comfy callback ${key} is not writable.`);
        }
        catch (error) {
            this.#isolate(restore);
            throw error;
        }
        releases.push(restore);
    }
    ensureCleanHook(attempt = 0) {
        if (this.cleanHooked || this.#disposed) {
            return;
        }
        const appRef = this.adapter?.getApp?.() || null;
        const MAX_RETRIES = 60;
        const RETRY_DELAY_MS = 250;
        if (typeof appRef?.clean !== 'function') {
            if (attempt < MAX_RETRIES) {
                this.scheduler?.timeout?.(() => this.ensureCleanHook(attempt + 1), RETRY_DELAY_MS);
            }
            return;
        }
        const lifecycle = this;
        const originalClean = appRef.clean;
        this.#install(appRef, 'clean', function sugarcubesPatchedClean(...args) {
            if (lifecycle.#active)
                lifecycle.#isolate(() => lifecycle.proximity?.resetOverlayState?.());
            return originalClean.call(this, ...args);
        }, originalClean);
        this.cleanHooked = true;
    }
    ensureCollapseHook(attempt = 0) {
        if (this.#disposed)
            return;
        const liteGraph = this.adapter?.getLiteGraph?.() || null;
        const nodeProto = liteGraph?.LGraphNode?.prototype ?? null;
        const MAX_RETRIES = 60;
        const RETRY_DELAY_MS = 250;
        if (!nodeProto || typeof nodeProto.collapse !== 'function') {
            if (attempt < MAX_RETRIES) {
                this.scheduler?.timeout?.(() => this.ensureCollapseHook(attempt + 1), RETRY_DELAY_MS);
            }
            return;
        }
        if (!nodeProto.__sugarcubes_collapse_hooked) {
            const originalCollapse = nodeProto.collapse;
            // Released after the wrapper below is put back: releases run newest first.
            this.#releases.push(() => {
                if (nodeProto.collapse === originalCollapse)
                    delete nodeProto.__sugarcubes_collapse_hooked;
            });
            const report = (error) => this.#report(error);
            this.#install(nodeProto, 'collapse', function sugarcubesPatchedCollapse(...args) {
                const collapseManager = nodeProto.__sugarcubes_collapse_manager;
                if (!collapseManager)
                    return originalCollapse.call(this, ...args);
                let wasCollapsed;
                try {
                    wasCollapsed = checkedComfyNodeCollapsed(this);
                }
                catch (error) {
                    report(error);
                }
                const result = originalCollapse.call(this, ...args);
                try {
                    const isCollapsed = checkedComfyNodeCollapsed(this);
                    if (wasCollapsed !== undefined && wasCollapsed !== isCollapsed)
                        collapseManager.onNodeCollapseToggled?.({ node: this, wasCollapsed, isCollapsed });
                }
                catch (error) {
                    report(error);
                }
                return result;
            }, originalCollapse);
            nodeProto.__sugarcubes_collapse_hooked = true;
        }
        nodeProto.__sugarcubes_collapse_manager = this.target;
        const target = this.target;
        this.#releases.push(() => {
            if (nodeProto.__sugarcubes_collapse_manager === target)
                delete nodeProto.__sugarcubes_collapse_manager;
        });
    }
    ensureGraphHooks(attempt = 0) {
        if (this.#disposed)
            return;
        const appRef = this.adapter?.getApp?.() || null;
        const hostCanvas = appRef?.canvas;
        const graph = displayedComfyCanvasGraph(hostCanvas);
        const MAX_RETRIES = 60;
        const RETRY_DELAY_MS = 250;
        if (this.#bound && (hostCanvas !== this.#bound.canvas || graph !== this.#bound.graph))
            this.releaseGraph();
        if (!hostCanvas || !graph) {
            if (attempt < MAX_RETRIES) {
                this.scheduler?.timeout?.(() => this.ensureGraphHooks(attempt + 1), RETRY_DELAY_MS);
            }
            return;
        }
        if (this.#bound)
            return;
        const canvas = hostCanvas;
        const bound = { canvas, graph };
        this.#bound = bound;
        try {
            this.#installGraphHooks(bound);
        }
        catch (error) {
            if (this.#bound === bound)
                this.releaseGraph();
            throw error;
        }
    }
    /** Keep partially installed canvas hooks releasable if a later native write fails. */
    #installGraphHooks(bound) {
        const { canvas, graph } = bound;
        const current = () => !this.#disposed &&
            this.#bound === bound &&
            this.adapter?.getApp?.()?.canvas === canvas &&
            displayedComfyCanvasGraph(canvas) === graph;
        const manager = this.target;
        const lifecycle = this;
        const canvasElement = comfyDrawingElement(canvas) ?? null;
        if (canvasElement) {
            const release = this.proximityPointerMoves.attach(canvasElement, canvas, current);
            if (release)
                this.#canvasReleases.push(release);
        }
        if (canvasElement && !canvasElement.__sugarcubes_chrome_listener) {
            const handler = (event) => {
                if (current() && lifecycle.chrome?.handleMouseDown?.(event, canvas)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return false;
                }
                return true;
            };
            canvasElement.addEventListener('pointerdown', handler, true);
            canvasElement.addEventListener('mousedown', handler, true);
            canvasElement.__sugarcubes_chrome_listener = handler;
            this.#canvasReleases.push(() => {
                canvasElement.removeEventListener('pointerdown', handler, true);
                canvasElement.removeEventListener('mousedown', handler, true);
                if (canvasElement.__sugarcubes_chrome_listener === handler)
                    delete canvasElement.__sugarcubes_chrome_listener;
            });
        }
        if (canvasElement && !canvasElement.__sugarcubes_chrome_move_listener) {
            const moveHandler = (event) => {
                if (current() && lifecycle.chrome?.handlePointerMove?.(event, canvas)) {
                    event.preventDefault();
                }
            };
            canvasElement.addEventListener('pointermove', moveHandler, true);
            canvasElement.addEventListener('mousemove', moveHandler, true);
            canvasElement.__sugarcubes_chrome_move_listener = moveHandler;
            this.#canvasReleases.push(() => {
                canvasElement.removeEventListener('pointermove', moveHandler, true);
                canvasElement.removeEventListener('mousemove', moveHandler, true);
                if (canvasElement.__sugarcubes_chrome_move_listener === moveHandler)
                    delete canvasElement.__sugarcubes_chrome_move_listener;
            });
        }
        const completion = prepareHistoryHook(canvas, 'onAfterChange');
        this.#canvasReleases.push(completion.install(function onAfterChange(...args) {
            if (this !== canvas || !current())
                return completion.original?.apply(this, args);
            const before = lifecycle.#isolate(() => ({
                managed: manager.snapshotManagedGroupBounds(canvas.graph),
                committed: manager.commitSelectedGroupBounds(canvas.graph, canvas),
            }));
            const result = completion.original?.apply(this, args);
            if (current())
                lifecycle.#isolate(() => lifecycle.#afterGraphChange(canvas, before ?? null));
            return result;
        }));
        const originalNodeMoved = canvas.onNodeMoved;
        this.#install(canvas, 'onNodeMoved', function onNodeMoved(node, ...args) {
            const response = typeof originalNodeMoved === 'function'
                ? originalNodeMoved.call(this, node, ...args)
                : undefined;
            if (this === canvas && current())
                lifecycle.#isolate(() => manager.enqueueNodeMove(this.graph, node, this));
            return response;
        }, originalNodeMoved);
        const originalProcessMouseDown = canvas.processMouseDown;
        if (typeof originalProcessMouseDown === 'function') {
            this.#install(canvas, 'processMouseDown', function processMouseDown(event, ...args) {
                if (this !== canvas || !current())
                    return originalProcessMouseDown.call(this, event, ...args);
                if (lifecycle.#isolate(() => lifecycle.chrome?.handleMouseDown?.(event, this)) === true) {
                    lifecycle.#isolate(() => manager.clearGroupDragState());
                    return true;
                }
                const result = originalProcessMouseDown.call(this, event, ...args);
                if (current())
                    lifecycle.#isolate(() => manager.captureGroupDragState(this));
                return result;
            }, originalProcessMouseDown);
        }
        const originalProcessMouseUp = canvas.processMouseUp;
        if (typeof originalProcessMouseUp === 'function') {
            this.#install(canvas, 'processMouseUp', function processMouseUp(...args) {
                if (this !== canvas || !current())
                    return originalProcessMouseUp.call(this, ...args);
                const committed = lifecycle.#isolate(() => manager.commitGroupDrag(this.graph, this) ||
                    manager.commitSelectedGroupBounds(this.graph, this));
                const result = originalProcessMouseUp.call(this, ...args);
                if (!current())
                    return result;
                lifecycle.#isolate(() => {
                    if (committed?.group && committed?.bounds) {
                        writeCanonicalBounds({
                            group: committed.group,
                            metadata: committed.metadata,
                            bounds: committed.bounds,
                        });
                    }
                    manager.scheduleBoundsReconcile(this.graph);
                });
                return result;
            }, originalProcessMouseUp);
        }
        this.wrapGraphCallbacks(canvas.graph);
        if (this.proximity.isProximityEnabled()) {
            this.proximity.schedulePreview({ immediate: true, verbose: true, graph: canvas.graph });
        }
    }
    /** Reconcile managed groups and refresh SugarCubes state after the host finished a change. */
    #afterGraphChange(canvas, before) {
        const manager = this.target;
        const graph = canvas.graph;
        const postCommit = manager.commitSelectedGroupBounds(graph, canvas);
        const committedSet = new Map();
        const recordCommitted = (entry) => {
            const instanceId = entry?.metadata?.instance_id;
            if (!instanceId) {
                return;
            }
            committedSet.set(String(instanceId), entry);
        };
        recordCommitted(before?.committed ?? null);
        recordCommitted(postCommit);
        for (const entry of manager.commitManagedGroupBoundsChanges(graph, before?.managed ?? null)) {
            recordCommitted(entry);
        }
        if (committedSet.size && this.containmentService && this.collisionService && graph) {
            const index = this.containmentService.buildIndex(graph);
            for (const instanceId of committedSet.keys()) {
                this.collisionService.resolveCollisions({
                    graph,
                    activeInstanceId: instanceId,
                    index,
                });
            }
        }
        manager.ensureOverlayHook();
        manager.enqueueNodeMove(graph, null, canvas);
        manager.flushNodeMoves(graph);
        this.proximity.schedulePreview({ verbose: true, graph });
        manager.scheduleBoundsReconcile(graph);
        this.events?.emit?.('cube:instances:refresh', { graph, reason: 'graph-change' });
        this.requestDirtyRefresh?.({ graph, reason: 'graph-change' });
    }
    /** Deliver legacy dirty notifications from the same callbacks as proximity changes. */
    wrapGraphCallbacks(graph) {
        if (!graph)
            return;
        this.proximityGraphMutations.attach(graph, this.requestDirtyRefresh, (active) => {
            graph.__sugarcubes_dirty_wrapped = active;
        });
    }
}
