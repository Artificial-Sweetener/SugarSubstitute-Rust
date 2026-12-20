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
import type { UnknownRecord } from '../types/common.js';
import type { ComfyCanvas, ComfyGraph, ComfyNode } from '../types/graph.js';
import type { ProximityOverlay } from './ProximityOverlay.js';
import type { CubeChromeOverlay } from './CubeChromeOverlay.js';
import type { CubeContainmentService } from '../layout/CubeContainmentService.js';
import type { CubeCollisionService } from '../layout/CubeCollisionService.js';
import type { ProximityPointerMoveTracker } from './proximity/ProximityPointerMoveTracker.js';
import type { ProximityGraphMutationTracker } from './proximity/ProximityGraphMutationTracker.js';
import type { CommittedGroupEntry } from './OverlayGroupBoundsController.js';

interface HookAdapter {
  getApp?(): { canvas?: ComfyCanvas | null; clean?: HostCallback } | null;
  getLiteGraph?(): LiteGraphHost | null;
  getConsole?(): Pick<Console, 'error'> | null;
}
interface HookScheduler {
  timeout?(callback: () => void, delayMs: number): number | null;
}
interface HookEvents {
  emit?<T>(name: string, detail: T): void;
}
export interface GraphHookCanvas extends ComfyCanvas {
  graph: ComfyGraph;
  selectedItems?: { values(): Iterable<unknown> };
  onAfterChange?: (this: GraphHookCanvas, ...args: unknown[]) => unknown;
  onNodeMoved?: (this: GraphHookCanvas, node: unknown, ...args: unknown[]) => unknown;
  processMouseDown?: (
    this: GraphHookCanvas,
    event: MouseEvent | PointerEvent,
    ...args: unknown[]
  ) => unknown;
  processMouseUp?: (this: GraphHookCanvas, ...args: unknown[]) => unknown;
}
interface HookedCanvasElement extends HTMLCanvasElement {
  __sugarcubes_chrome_listener?: (event: MouseEvent | PointerEvent) => boolean;
  __sugarcubes_chrome_move_listener?: (event: MouseEvent | PointerEvent) => void;
}
interface MutablePrototype extends UnknownRecord {
  collapse?: HostCallback;
}
type HostCallback = (this: UnknownRecord, ...args: unknown[]) => unknown;
type DirtyRefreshRequest = (options: { graph: ComfyGraph; reason: string }) => void;

interface GraphHookTarget {
  snapshotManagedGroupBounds(
    graph: ComfyGraph,
  ): Map<string, import('../types/common.js').RectBounds>;
  commitSelectedGroupBounds(graph: ComfyGraph, canvas: GraphHookCanvas): CommittedGroupEntry | null;
  commitManagedGroupBoundsChanges(
    graph: ComfyGraph,
    previous: ReadonlyMap<string, import('../types/common.js').RectBounds> | null,
  ): CommittedGroupEntry[];
  ensureOverlayHook(): void;
  enqueueNodeMove(graph: ComfyGraph, node: unknown, canvas: GraphHookCanvas): void;
  flushNodeMoves(graph: ComfyGraph): void;
  scheduleBoundsReconcile(graph: ComfyGraph): void;
  clearGroupDragState(): void;
  captureGroupDragState(canvas: GraphHookCanvas): void;
  commitGroupDrag(graph: ComfyGraph, canvas: GraphHookCanvas): CommittedGroupEntry | null;
  onNodeCollapseToggled(options: {
    node?: ComfyNode;
    wasCollapsed?: boolean;
    isCollapsed?: boolean;
  }): void;
}

interface HookOptions {
  adapter: HookAdapter | null;
  scheduler: HookScheduler | null;
  target: GraphHookTarget;
  releaseMoves?: () => void;
  proximity: ProximityOverlay;
  chrome: CubeChromeOverlay;
  proximityPointerMoves: ProximityPointerMoveTracker;
  proximityGraphMutations: ProximityGraphMutationTracker;
  events: HookEvents | null;
  requestDirtyRefresh: DirtyRefreshRequest | null;
  containmentService: CubeContainmentService | null;
  collisionService: CubeCollisionService | null;
}

/**
 * Install host callbacks while delegating behavior to focused owners.
 *
 * Every host member it wraps is released by {@link dispose}, newest first, and put back only while
 * its wrapper is still the installed one: a wrapper another extension built on top of it keeps
 * its chain, and this wrapper then forwards straight to the host. A SugarCubes failure inside a
 * wrapper is reported and the host callback still runs; the host's own errors pass through.
 */
export class OverlayGraphHookLifecycle {
  private cleanHooked = false;
  #bound: { canvas: GraphHookCanvas; graph: ComfyGraph } | null = null;
  readonly #canvasReleases: (() => void)[] = [];
  readonly #releases: (() => void)[] = [];
  #disposed = false;
  private readonly adapter: HookAdapter | null;
  private readonly scheduler: HookScheduler | null;
  private readonly target: GraphHookTarget;
  private readonly releaseMoves: (() => void) | undefined;
  private readonly proximity: ProximityOverlay;
  private readonly chrome: CubeChromeOverlay;
  private readonly proximityPointerMoves: ProximityPointerMoveTracker;
  private readonly proximityGraphMutations: ProximityGraphMutationTracker;
  private readonly events: HookEvents | null;
  private readonly requestDirtyRefresh: DirtyRefreshRequest | null;
  private readonly containmentService: CubeContainmentService | null;
  private readonly collisionService: CubeCollisionService | null;

  constructor(options: HookOptions) {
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
  releaseGraph(): void {
    const bound = this.#bound;
    this.#bound = null;
    if (bound) this.#isolate(() => this.proximityGraphMutations.detach(bound.graph));
    for (const release of this.#canvasReleases.splice(0).reverse()) this.#isolate(release);
    this.releaseMoves?.();
  }

  /** Release every hook this lifecycle installed, newest first. */
  dispose(): void {
    this.#disposed = true;
    for (const release of this.#releases.splice(0).reverse()) this.#isolate(release);
    this.releaseGraph();
    this.cleanHooked = false;
  }

  /** Whether a wrapper still adds SugarCubes behavior; after disposal it only forwards. */
  get #active(): boolean {
    return !this.#disposed;
  }

  /** Log a SugarCubes failure that a host callback absorbed, through the adapter's console. */
  #report(error: unknown): void {
    (this.adapter?.getConsole?.() ?? console).error(
      'SugarCubes could not follow a ComfyUI canvas change.',
      error,
    );
  }

  /** Run SugarCubes work inside a host callback without letting its failure stop the host. */
  #isolate<T>(work: () => T): T | undefined {
    try {
      return work();
    } catch (error: unknown) {
      this.#report(error);
      return undefined;
    }
  }

  /** Install `wrapper` as `owner[key]` and register its release. */
  #install(owner: object, key: string, wrapper: unknown, original: unknown): void {
    const own = Object.prototype.hasOwnProperty.call(owner, key);
    const releases = owner === this.#bound?.canvas ? this.#canvasReleases : this.#releases;
    const restore = () => {
      if (Reflect.get(owner, key) !== wrapper) return;
      if (own) Reflect.set(owner, key, original);
      else Reflect.deleteProperty(owner, key);
    };
    try {
      if (!Reflect.set(owner, key, wrapper))
        throw new TypeError(`Comfy callback ${key} is not writable.`);
    } catch (error: unknown) {
      this.#isolate(restore);
      throw error;
    }
    releases.push(restore);
  }

  ensureCleanHook(attempt = 0): void {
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
    const originalClean = appRef.clean as HostCallback;
    this.#install(
      appRef,
      'clean',
      function sugarcubesPatchedClean(this: UnknownRecord, ...args: unknown[]) {
        if (lifecycle.#active) lifecycle.#isolate(() => lifecycle.proximity?.resetOverlayState?.());
        return originalClean.call(this, ...args);
      },
      originalClean,
    );
    this.cleanHooked = true;
  }

  ensureCollapseHook(attempt = 0): void {
    if (this.#disposed) return;
    const liteGraph = this.adapter?.getLiteGraph?.() || null;
    const nodeProto = (liteGraph?.LGraphNode?.prototype as MutablePrototype | undefined) ?? null;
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
        if (nodeProto.collapse === originalCollapse) delete nodeProto.__sugarcubes_collapse_hooked;
      });
      const report = (error: unknown): void => this.#report(error);
      this.#install(
        nodeProto,
        'collapse',
        function sugarcubesPatchedCollapse(this: UnknownRecord, ...args: unknown[]) {
          const collapseManager = nodeProto.__sugarcubes_collapse_manager as
            | GraphHookTarget
            | undefined;
          if (!collapseManager) return originalCollapse.call(this, ...args);
          let wasCollapsed: boolean | undefined;
          try {
            wasCollapsed = checkedComfyNodeCollapsed(this);
          } catch (error: unknown) {
            report(error);
          }
          const result = originalCollapse.call(this, ...args);
          try {
            const isCollapsed = checkedComfyNodeCollapsed(this);
            if (wasCollapsed !== undefined && wasCollapsed !== isCollapsed)
              collapseManager.onNodeCollapseToggled?.({ node: this, wasCollapsed, isCollapsed });
          } catch (error: unknown) {
            report(error);
          }
          return result;
        },
        originalCollapse,
      );
      nodeProto.__sugarcubes_collapse_hooked = true;
    }
    nodeProto.__sugarcubes_collapse_manager = this.target;
    const target = this.target;
    this.#releases.push(() => {
      if (nodeProto.__sugarcubes_collapse_manager === target)
        delete nodeProto.__sugarcubes_collapse_manager;
    });
  }

  ensureGraphHooks(attempt = 0): void {
    if (this.#disposed) return;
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
    if (this.#bound) return;
    const canvas = hostCanvas as GraphHookCanvas;
    const bound = { canvas, graph };
    this.#bound = bound;
    try {
      this.#installGraphHooks(bound);
    } catch (error: unknown) {
      if (this.#bound === bound) this.releaseGraph();
      throw error;
    }
  }

  /** Keep partially installed canvas hooks releasable if a later native write fails. */
  #installGraphHooks(bound: { canvas: GraphHookCanvas; graph: ComfyGraph }): void {
    const { canvas, graph } = bound;
    const current = () =>
      !this.#disposed &&
      this.#bound === bound &&
      this.adapter?.getApp?.()?.canvas === canvas &&
      displayedComfyCanvasGraph(canvas) === graph;
    const manager = this.target;
    const lifecycle = this;

    const canvasElement = (comfyDrawingElement(canvas) as HookedCanvasElement | undefined) ?? null;
    if (canvasElement) {
      const release = this.proximityPointerMoves.attach(canvasElement, canvas, current);
      if (release) this.#canvasReleases.push(release);
    }
    if (canvasElement && !canvasElement.__sugarcubes_chrome_listener) {
      const handler = (event: MouseEvent | PointerEvent): boolean => {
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
      const moveHandler = (event: MouseEvent | PointerEvent): void => {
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
    this.#canvasReleases.push(
      completion.install(function onAfterChange(this: unknown, ...args: unknown[]) {
        if (this !== canvas || !current()) return completion.original?.apply(this, args);
        const before = lifecycle.#isolate(() => ({
          managed: manager.snapshotManagedGroupBounds(canvas.graph),
          committed: manager.commitSelectedGroupBounds(canvas.graph, canvas),
        }));
        const result = completion.original?.apply(this, args);
        if (current())
          lifecycle.#isolate(() => lifecycle.#afterGraphChange(canvas, before ?? null));
        return result;
      }),
    );

    const originalNodeMoved = canvas.onNodeMoved;
    this.#install(
      canvas,
      'onNodeMoved',
      function onNodeMoved(this: GraphHookCanvas, node: unknown, ...args: unknown[]) {
        const response =
          typeof originalNodeMoved === 'function'
            ? originalNodeMoved.call(this, node, ...args)
            : undefined;
        if (this === canvas && current())
          lifecycle.#isolate(() => manager.enqueueNodeMove(this.graph, node, this));
        return response;
      },
      originalNodeMoved,
    );

    const originalProcessMouseDown = canvas.processMouseDown;
    if (typeof originalProcessMouseDown === 'function') {
      this.#install(
        canvas,
        'processMouseDown',
        function processMouseDown(
          this: GraphHookCanvas,
          event: MouseEvent | PointerEvent,
          ...args: unknown[]
        ) {
          if (this !== canvas || !current())
            return originalProcessMouseDown.call(this, event, ...args);
          if (lifecycle.#isolate(() => lifecycle.chrome?.handleMouseDown?.(event, this)) === true) {
            lifecycle.#isolate(() => manager.clearGroupDragState());
            return true;
          }
          const result = originalProcessMouseDown.call(this, event, ...args);
          if (current()) lifecycle.#isolate(() => manager.captureGroupDragState(this));
          return result;
        },
        originalProcessMouseDown,
      );
    }

    const originalProcessMouseUp = canvas.processMouseUp;
    if (typeof originalProcessMouseUp === 'function') {
      this.#install(
        canvas,
        'processMouseUp',
        function processMouseUp(this: GraphHookCanvas, ...args: unknown[]) {
          if (this !== canvas || !current()) return originalProcessMouseUp.call(this, ...args);
          const committed = lifecycle.#isolate(
            () =>
              manager.commitGroupDrag(this.graph, this) ||
              manager.commitSelectedGroupBounds(this.graph, this),
          );
          const result = originalProcessMouseUp.call(this, ...args);
          if (!current()) return result;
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
        },
        originalProcessMouseUp,
      );
    }

    this.wrapGraphCallbacks(canvas.graph);

    if (this.proximity.isProximityEnabled()) {
      this.proximity.schedulePreview({ immediate: true, verbose: true, graph: canvas.graph });
    }
  }

  /** Reconcile managed groups and refresh SugarCubes state after the host finished a change. */
  #afterGraphChange(
    canvas: GraphHookCanvas,
    before: {
      managed: Map<string, import('../types/common.js').RectBounds>;
      committed: CommittedGroupEntry | null;
    } | null,
  ): void {
    const manager = this.target;
    const graph = canvas.graph;
    const postCommit = manager.commitSelectedGroupBounds(graph, canvas);
    const committedSet = new Map<string, CommittedGroupEntry>();
    const recordCommitted = (entry: CommittedGroupEntry | null): void => {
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
  private wrapGraphCallbacks(graph: ComfyGraph | null | undefined): void {
    if (!graph) return;
    this.proximityGraphMutations.attach(graph, this.requestDirtyRefresh, (active) => {
      graph.__sugarcubes_dirty_wrapped = active;
    });
  }
}
