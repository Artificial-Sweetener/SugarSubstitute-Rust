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
/** Refresh proximity geometry only when pointer interaction changes node geometry. */

import { comfySelectedItems } from '../../graph/ComfyCanvasSelection.js';
import { COMFY_GRAPH_CONTAINER } from '../../core/ComfyGraphContainer.js';
import { comfyNodeCoordinateOrZero } from '../../graph/ComfyNodePosition.js';
import { coordinateOrZero } from '../../graph/VectorUtils.js';
import { comfyNodeSize } from '../../graph/ComfyNodeSize.js';
import { comfyCardNodeId, COMFY_IDENTIFIED_NODE_CARD } from '../../core/ComfyNodeCardLandmarks.js';
import { findComfyGraphNode, getGraphNodes } from '../../graph/GraphQuery.js';
import type { ComfyGraph, ComfyNode } from '../../types/graph.js';

interface ProximityPreview {
  isProximityEnabled(): boolean;
  schedulePreview(options: { graph: ComfyGraph }): void;
}

interface FrameScheduler {
  raf?(callback: FrameRequestCallback): number | null;
}

interface GraphSurface {
  graph: ComfyGraph;
  node_dragged?: ComfyNode | null;
  selectedItems?: {
    values(): Iterable<unknown>;
  };
  state?: {
    draggingItems?: boolean;
  };
}

interface NodeGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Own the DOM movement signal that LiteGraph canvas callbacks do not receive. */
export class ProximityPointerMoveTracker {
  readonly #proximity: ProximityPreview;
  readonly #scheduler: FrameScheduler | null;
  readonly #attached = new WeakSet<EventTarget>();
  readonly #geometry = new WeakMap<ComfyNode, NodeGeometry>();

  /** Bind the renderer-neutral proximity preview owner. */
  constructor(proximity: ProximityPreview, scheduler: FrameScheduler | null = null) {
    this.#proximity = proximity;
    this.#scheduler = scheduler;
  }

  /** Attach one idempotent movement listener to the active graph surface. */
  attach(
    element: HTMLCanvasElement,
    surface: GraphSurface,
    current: () => boolean = () => true,
  ): (() => void) | undefined {
    const eventTarget =
      element.closest(COMFY_GRAPH_CONTAINER.byClass) ?? element.parentElement ?? element;
    if (this.#attached.has(eventTarget)) return;
    const graph = surface.graph;
    this.#snapshot(graph);
    let active = true,
      moved = false,
      settling = false;
    const live = () => active && current() && graph === surface.graph;

    const refresh = (event: Event): void => {
      if (!live() || !this.#proximity.isProximityEnabled()) return;
      let movedNode: ComfyNode | null = null;
      for (const node of resolveMovedNodes(event, surface)) {
        if (this.#geometryChanged(node)) movedNode ??= node;
      }
      if (!movedNode) return;
      moved = true;
      this.#proximity.schedulePreview({ graph: surface.graph });
    };
    const settle = (): void => {
      if (!live() || !this.#proximity.isProximityEnabled() || !moved || settling) return;
      settling = true;
      this.#afterFrames(() => {
        settling = false;
        moved = false;
        if (live()) this.#proximity.schedulePreview({ graph });
      }, 2);
    };
    eventTarget.addEventListener('pointermove', refresh);
    eventTarget.addEventListener('mousemove', refresh);
    eventTarget.addEventListener('pointerup', settle);
    eventTarget.addEventListener('mouseup', settle);
    this.#attached.add(eventTarget);
    return () => {
      if (!active) return;
      active = false;
      this.#attached.delete(eventTarget);
      eventTarget.removeEventListener('mouseup', settle);
      eventTarget.removeEventListener('pointerup', settle);
      eventTarget.removeEventListener('mousemove', refresh);
      eventTarget.removeEventListener('pointermove', refresh);
    };
  }

  /** Refresh after DOM and canvas drag owners commit their final graph position. */
  #afterFrames(callback: () => void, remainingFrames: number): void {
    if (remainingFrames <= 0 || typeof this.#scheduler?.raf !== 'function') {
      callback();
      return;
    }
    this.#scheduler.raf(() => this.#afterFrames(callback, remainingFrames - 1));
  }

  /** Record the graph's initial geometry once so ordinary hovering remains free. */
  #snapshot(graph: ComfyGraph): void {
    for (const node of getGraphNodes(graph)) {
      this.#geometry.set(node, readGeometry(node));
    }
  }

  /** Return true only for a real position or size transition. */
  #geometryChanged(node: ComfyNode): boolean {
    const next = readGeometry(node);
    const previous = this.#geometry.get(node);
    this.#geometry.set(node, next);
    return (
      !previous ||
      previous.x !== next.x ||
      previous.y !== next.y ||
      previous.width !== next.width ||
      previous.height !== next.height
    );
  }
}

/** Resolve every graph node owned by the active canvas or DOM drag event. */
function resolveMovedNodes(event: Event, surface: GraphSurface): ComfyNode[] {
  if (surface.node_dragged) return [surface.node_dragged];
  const target = event.target;
  if (target instanceof Element) {
    const nodeRoot = target.closest<HTMLElement>(COMFY_IDENTIFIED_NODE_CARD);
    const nodeId = nodeRoot ? comfyCardNodeId(nodeRoot) : undefined;
    const node = nodeId ? findComfyGraphNode(surface.graph, nodeId, 'capture') : null;
    if (node) return [node];
  }
  if (surface.state?.draggingItems !== true) return [];
  const graphNodes = getGraphNodes(surface.graph);
  const selectedItems = new Set(comfySelectedItems(surface)?.values() ?? []);
  const selectedNodes = graphNodes.filter((node) => selectedItems.has(node));
  return selectedNodes.length > 0 ? selectedNodes : graphNodes;
}

/** Normalize external vector values into a stable comparison record. */
function readGeometry(node: ComfyNode): NodeGeometry {
  return {
    x: comfyNodeCoordinateOrZero(node, 0),
    y: comfyNodeCoordinateOrZero(node, 1),
    width: coordinateOrZero(comfyNodeSize(node)?.[0]),
    height: coordinateOrZero(comfyNodeSize(node)?.[1]),
  };
}
