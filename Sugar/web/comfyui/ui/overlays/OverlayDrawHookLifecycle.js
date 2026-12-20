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
 * Own installation and watchdog lifecycle for canvas overlay draw hooks.
 */
import { displayedComfyCanvasGraph } from '../graph/ComfyActiveGraph.js';
import { currentComfyApplicationCanvas, } from '../core/ComfyApplicationCanvas.js';
import { paintGraphForeground } from './GraphForegroundPainters.js';
function drawingCanvas(canvas) {
    return !!displayedComfyCanvasGraph(canvas);
}
/** Maintain the active host canvas draw hook across renderer replacement. */
export class OverlayDrawHookLifecycle {
    adapter;
    scheduler;
    proximity;
    chrome;
    proximityGraphMutations;
    nativePass = null;
    hookedCanvas = null;
    hookedPrototype = null;
    overlayWatchdog = { timerId: null, attempts: 0 };
    /** Set once the overlay is disposed: every installed wrapper then only calls what it wrapped. */
    released = false;
    /** Puts back each host callback this lifecycle replaced, where its wrapper is still installed. */
    restorers = [];
    canvasReleases = [];
    graphVersions = new WeakMap();
    /** Called on every canvas draw, so graph hooks follow a canvas the host replaced. */
    onCanvasDraw = null;
    constructor(adapter, scheduler, proximity, chrome, proximityGraphMutations) {
        this.adapter = adapter;
        this.scheduler = scheduler;
        this.proximity = proximity;
        this.chrome = chrome;
        this.proximityGraphMutations = proximityGraphMutations;
    }
    dispose() {
        if (this.overlayWatchdog.timerId != null) {
            this.adapter?.getWindow?.()?.clearInterval?.(this.overlayWatchdog.timerId);
            this.overlayWatchdog.timerId = null;
        }
        this.released = true;
        this.releaseCanvas();
        for (const restore of this.restorers.splice(0).reverse())
            restore();
        this.hookedPrototype = null;
    }
    /** Retire instance callbacks before configuration can reuse this canvas. */
    releaseCanvas() {
        this.hookedCanvas = null;
        for (const restore of this.canvasReleases.splice(0).reverse())
            restore();
    }
    currentCanvas() {
        const canvas = currentComfyApplicationCanvas(this.adapter?.getApp?.());
        return drawingCanvas(canvas) ? canvas : null;
    }
    isOverlayHookActive(canvas) {
        return !!canvas && this.hookedCanvas === canvas;
    }
    /** Run the foreground painters, reporting one that fails without stopping the rest. */
    paintForeground(canvas, ctx) {
        paintGraphForeground(canvas, ctx, (error) => this.adapter?.getConsole?.()?.error?.('SugarCubes: foreground painter failed', error));
    }
    ensureOverlayHook(attempt = 0) {
        if (this.released)
            return;
        const canvas = this.currentCanvas();
        if (this.hookedCanvas !== canvas)
            this.releaseCanvas();
        if (!canvas) {
            if (attempt < 60)
                this.scheduler?.timeout?.(() => this.ensureOverlayHook(attempt + 1), 250);
            return;
        }
        const manager = this;
        const liteGraph = this.adapter?.getLiteGraph?.();
        const proto = liteGraph?.LGraphCanvas?.prototype;
        if (proto !== this.hookedPrototype) {
            for (const restore of this.restorers.splice(0).reverse())
                restore();
            this.hookedPrototype = proto ?? null;
        }
        if (proto && typeof proto.drawForeground === 'function' && !proto.__sugarcubes_overlay_hooked) {
            const previous = proto.drawForeground;
            const own = Object.hasOwn(proto, 'drawForeground');
            const wrapped = function (ctx, ...args) {
                const graph = this.graph;
                const outer = manager.nativePass;
                manager.nativePass = this;
                let result;
                try {
                    result = previous.call(this, ctx, ...args);
                }
                finally {
                    manager.nativePass = outer;
                }
                if (outer !== this &&
                    graph === this.graph &&
                    !manager.released &&
                    manager.hookedPrototype === proto &&
                    manager.currentCanvas() === this) {
                    manager.ensureOverlayHook();
                    manager.paint(this, ctx, true);
                }
                return result;
            };
            proto.drawForeground = wrapped;
            proto.__sugarcubes_overlay_hooked = true;
            this.restorers.push(() => {
                if (proto.drawForeground === wrapped) {
                    if (own)
                        proto.drawForeground = previous;
                    else
                        delete proto.drawForeground;
                }
                delete proto.__sugarcubes_overlay_hooked;
            });
        }
        if (this.isOverlayHookActive(canvas))
            return;
        this.hookedCanvas = canvas;
        const bind = (key) => {
            const own = Object.hasOwn(canvas, key);
            const read = key === 'onDrawForeground' ? () => canvas.onDrawForeground : () => canvas.onDrawBackground;
            const previous = read();
            if (key === 'onDrawForeground' && typeof previous !== 'function')
                return;
            let active = true;
            const wrapped = function (ctx, ...args) {
                const graph = this.graph;
                const result = typeof previous === 'function' ? previous.call(this, ctx, ...args) : undefined;
                if (active &&
                    (key === 'onDrawBackground' || manager.nativePass !== canvas) &&
                    this === canvas &&
                    manager.currentCanvas() === canvas &&
                    graph === canvas.graph) {
                    manager.paint(canvas, ctx, key === 'onDrawForeground');
                }
                return result;
            };
            if (key === 'onDrawForeground')
                canvas.onDrawForeground = wrapped;
            else
                canvas.onDrawBackground = wrapped;
            this.canvasReleases.push(() => {
                active = false;
                if (read() !== wrapped)
                    return;
                if (own)
                    Reflect.set(canvas, key, previous);
                else
                    Reflect.deleteProperty(canvas, key);
            });
        };
        bind('onDrawForeground');
        bind('onDrawBackground');
    }
    paint(canvas, ctx, foreground) {
        try {
            this.onCanvasDraw?.();
            if (foreground) {
                this.paintForeground(canvas, ctx);
                this.chrome.render(ctx, canvas);
            }
            else {
                this.proximityGraphMutations.attach(canvas.graph);
                this.proximity.ensurePreview(canvas.graph);
                this.refreshProximityAfterGraphChange(canvas.graph);
                this.proximity.render(ctx, canvas);
            }
        }
        catch (error) {
            this.adapter?.getConsole?.()?.error?.('SugarCubes: canvas overlays failed', error);
        }
    }
    /**
     * Recompute the proximity preview when the graph's version moved since the last draw. The host
     * redraws after every change, including a disconnect, which calls no graph callback.
     */
    refreshProximityAfterGraphChange(graph) {
        if (!graph)
            return;
        const version = Reflect.get(graph, '_version');
        if (!this.graphVersions.has(graph)) {
            this.graphVersions.set(graph, version);
            return;
        }
        if (Object.is(this.graphVersions.get(graph), version))
            return;
        this.graphVersions.set(graph, version);
        this.proximity.schedulePreview({ graph });
    }
    startOverlayWatchdog() {
        if (this.released || this.overlayWatchdog.timerId != null) {
            return;
        }
        this.overlayWatchdog.attempts = 0;
        const windowRef = this.adapter?.getWindow?.() || null;
        if (!windowRef) {
            return;
        }
        this.overlayWatchdog.timerId = windowRef.setInterval(() => {
            this.overlayWatchdog.attempts += 1;
            this.ensureOverlayHook();
            const canvas = this.currentCanvas();
            if (canvas && this.isOverlayHookActive(canvas)) {
                windowRef.clearInterval(this.overlayWatchdog.timerId ?? undefined);
                this.overlayWatchdog.timerId = null;
                return;
            }
            if (this.overlayWatchdog.attempts >= 20) {
                windowRef.clearInterval(this.overlayWatchdog.timerId ?? undefined);
                this.overlayWatchdog.timerId = null;
            }
        }, 500);
    }
}
