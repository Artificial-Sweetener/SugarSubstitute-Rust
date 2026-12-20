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
import {
  currentComfyApplicationCanvas,
  type ComfyApplicationCanvasHost,
} from '../core/ComfyApplicationCanvas.js';
import type { ProximityOverlay } from './ProximityOverlay.js';
import type { CubeChromeOverlay } from './CubeChromeOverlay.js';
import type { ProximityGraphMutationTracker } from './proximity/ProximityGraphMutationTracker.js';
import type { ComfyCanvas, ComfyGraph } from '../types/graph.js';
import type { UnknownRecord } from '../types/common.js';
import { paintGraphForeground } from './GraphForegroundPainters.js';

interface DrawHookAdapter {
  getApp?(): ComfyApplicationCanvasHost | null;
  getWindow?(): Window | null;
  getLiteGraph?(): LiteGraphHost | null;
  getConsole?(): Console | null;
}
interface DrawHookScheduler {
  timeout?(callback: () => void, delayMs: number): number | null;
}
export interface DrawHookCanvas extends ComfyCanvas {
  graph: ComfyGraph;
  onDrawForeground?: HookedDrawCallback | null;
  onDrawBackground?: HookedDrawCallback | null;
}

type HookedDrawCallback = (
  this: DrawHookCanvas,
  ctx: CanvasRenderingContext2D,
  ...args: unknown[]
) => unknown;
interface MutablePrototype extends UnknownRecord {
  drawForeground?: HookedDrawCallback;
}

function drawingCanvas(canvas: ComfyCanvas | null): canvas is DrawHookCanvas {
  return !!displayedComfyCanvasGraph(canvas);
}

/** Maintain the active host canvas draw hook across renderer replacement. */
export class OverlayDrawHookLifecycle {
  private nativePass: DrawHookCanvas | null = null;
  private hookedCanvas: DrawHookCanvas | null = null;
  private hookedPrototype: MutablePrototype | null = null;
  private readonly overlayWatchdog = { timerId: null as number | null, attempts: 0 };
  /** Set once the overlay is disposed: every installed wrapper then only calls what it wrapped. */
  private released = false;
  /** Puts back each host callback this lifecycle replaced, where its wrapper is still installed. */
  private readonly restorers: (() => void)[] = [];
  private readonly canvasReleases: (() => void)[] = [];
  private readonly graphVersions = new WeakMap<object, unknown>();
  /** Called on every canvas draw, so graph hooks follow a canvas the host replaced. */
  onCanvasDraw: (() => void) | null = null;

  constructor(
    private readonly adapter: DrawHookAdapter | null,
    private readonly scheduler: DrawHookScheduler | null,
    readonly proximity: ProximityOverlay,
    readonly chrome: CubeChromeOverlay,
    readonly proximityGraphMutations: ProximityGraphMutationTracker,
  ) {}

  dispose(): void {
    if (this.overlayWatchdog.timerId != null) {
      this.adapter?.getWindow?.()?.clearInterval?.(this.overlayWatchdog.timerId);
      this.overlayWatchdog.timerId = null;
    }
    this.released = true;

    this.releaseCanvas();
    for (const restore of this.restorers.splice(0).reverse()) restore();
    this.hookedPrototype = null;
  }

  /** Retire instance callbacks before configuration can reuse this canvas. */
  releaseCanvas(): void {
    this.hookedCanvas = null;
    for (const restore of this.canvasReleases.splice(0).reverse()) restore();
  }

  private currentCanvas(): DrawHookCanvas | null {
    const canvas = currentComfyApplicationCanvas(this.adapter?.getApp?.());
    return drawingCanvas(canvas) ? canvas : null;
  }

  isOverlayHookActive(canvas: DrawHookCanvas | null | undefined): boolean {
    return !!canvas && this.hookedCanvas === canvas;
  }

  /** Run the foreground painters, reporting one that fails without stopping the rest. */
  paintForeground(canvas: object, ctx: CanvasRenderingContext2D): void {
    paintGraphForeground(canvas, ctx, (error) =>
      this.adapter?.getConsole?.()?.error?.('SugarCubes: foreground painter failed', error),
    );
  }

  ensureOverlayHook(attempt = 0): void {
    if (this.released) return;
    const canvas = this.currentCanvas();
    if (this.hookedCanvas !== canvas) this.releaseCanvas();
    if (!canvas) {
      if (attempt < 60) this.scheduler?.timeout?.(() => this.ensureOverlayHook(attempt + 1), 250);
      return;
    }
    const manager = this;
    const liteGraph = this.adapter?.getLiteGraph?.();
    const proto = liteGraph?.LGraphCanvas?.prototype as MutablePrototype | undefined;
    if (proto !== this.hookedPrototype) {
      for (const restore of this.restorers.splice(0).reverse()) restore();
      this.hookedPrototype = proto ?? null;
    }
    if (proto && typeof proto.drawForeground === 'function' && !proto.__sugarcubes_overlay_hooked) {
      const previous = proto.drawForeground;
      const own = Object.hasOwn(proto, 'drawForeground');
      const wrapped: HookedDrawCallback = function (ctx, ...args) {
        const graph = this.graph;
        const outer = manager.nativePass;
        manager.nativePass = this;
        let result: unknown;
        try {
          result = previous.call(this, ctx, ...args);
        } finally {
          manager.nativePass = outer;
        }
        if (
          outer !== this &&
          graph === this.graph &&
          !manager.released &&
          manager.hookedPrototype === proto &&
          manager.currentCanvas() === this
        ) {
          manager.ensureOverlayHook();
          manager.paint(this, ctx, true);
        }
        return result;
      };
      proto.drawForeground = wrapped;
      proto.__sugarcubes_overlay_hooked = true;
      this.restorers.push(() => {
        if (proto.drawForeground === wrapped) {
          if (own) proto.drawForeground = previous;
          else delete proto.drawForeground;
        }
        delete proto.__sugarcubes_overlay_hooked;
      });
    }
    if (this.isOverlayHookActive(canvas)) return;
    this.hookedCanvas = canvas;
    const bind = (key: 'onDrawForeground' | 'onDrawBackground'): void => {
      const own = Object.hasOwn(canvas, key);
      const read =
        key === 'onDrawForeground' ? () => canvas.onDrawForeground : () => canvas.onDrawBackground;
      const previous = read();
      if (key === 'onDrawForeground' && typeof previous !== 'function') return;
      let active = true;
      const wrapped: HookedDrawCallback = function (ctx, ...args) {
        const graph = this.graph;
        const result =
          typeof previous === 'function' ? previous.call(this, ctx, ...args) : undefined;
        if (
          active &&
          (key === 'onDrawBackground' || manager.nativePass !== canvas) &&
          this === canvas &&
          manager.currentCanvas() === canvas &&
          graph === canvas.graph
        ) {
          manager.paint(canvas, ctx, key === 'onDrawForeground');
        }
        return result;
      };
      if (key === 'onDrawForeground') canvas.onDrawForeground = wrapped;
      else canvas.onDrawBackground = wrapped;
      this.canvasReleases.push(() => {
        active = false;
        if (read() !== wrapped) return;
        if (own) Reflect.set(canvas, key, previous);
        else Reflect.deleteProperty(canvas, key);
      });
    };
    bind('onDrawForeground');
    bind('onDrawBackground');
  }

  private paint(canvas: DrawHookCanvas, ctx: CanvasRenderingContext2D, foreground: boolean): void {
    try {
      this.onCanvasDraw?.();
      if (foreground) {
        this.paintForeground(canvas, ctx);
        this.chrome.render(ctx, canvas);
      } else {
        this.proximityGraphMutations.attach(canvas.graph);
        this.proximity.ensurePreview(canvas.graph);
        this.refreshProximityAfterGraphChange(canvas.graph);
        this.proximity.render(ctx, canvas);
      }
    } catch (error) {
      this.adapter?.getConsole?.()?.error?.('SugarCubes: canvas overlays failed', error);
    }
  }

  /**
   * Recompute the proximity preview when the graph's version moved since the last draw. The host
   * redraws after every change, including a disconnect, which calls no graph callback.
   */
  private refreshProximityAfterGraphChange(graph: ComfyGraph): void {
    if (!graph) return;
    const version: unknown = Reflect.get(graph, '_version');
    if (!this.graphVersions.has(graph)) {
      this.graphVersions.set(graph, version);
      return;
    }
    if (Object.is(this.graphVersions.get(graph), version)) return;
    this.graphVersions.set(graph, version);
    this.proximity.schedulePreview({ graph });
  }

  startOverlayWatchdog(): void {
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
