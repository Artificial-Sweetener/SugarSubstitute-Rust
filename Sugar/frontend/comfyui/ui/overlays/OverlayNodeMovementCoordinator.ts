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
 * Own node-movement queues, containment enforcement, and bounds reconciliation.
 */

import { availableComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
import { activeComfyGraph } from '../graph/ComfyActiveGraph.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { checkedComfyNodeCollapsed } from '../graph/ComfyNodeFlags.js';
import { comfySelectedItems, legacyComfySelectedNodes } from '../graph/ComfyCanvasSelection.js';
import { redrawAttachedComfyGraph } from '../graph/ComfyGraphRedraw.js';
import { comfyNodeSize } from '../graph/ComfyNodeSize.js';
import { comfyNodePosition } from '../graph/ComfyNodePosition.js';
import { comfyNodeId, liveNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { isComfyCoordinateBuffer } from '../graph/VectorUtils.js';
import { isRecord } from '../types/common.js';
import type { ComfyApplication, ComfyCanvas, ComfyGraph, ComfyNode } from '../types/graph.js';
import type { CubeContainmentService } from '../layout/CubeContainmentService.js';
import type { CubeCollisionService } from '../layout/CubeCollisionService.js';
import type { CubeBoundsReconciler } from '../layout/CubeBoundsReconciler.js';

interface MovementAdapter {
  getApp?(): ComfyApplication | null;
}
interface MovementScheduler {
  raf?(callback: FrameRequestCallback): number | null;
}
interface MovementCanvas extends ComfyCanvas {
  selectedItems?: { values(): Iterable<unknown> };
}
type DirtyRefreshRequest = (options: { graph: ComfyGraph; reason: string }) => void;

/** Coordinate moved-node containment and post-layout reconciliation. */
export class OverlayNodeMovementCoordinator {
  private readonly nodeMoveQueue = new Map<string, ComfyNode[]>();
  private epoch = 0;
  private queuedGraph: ComfyGraph | null = null;
  private nodeMoveScheduled = false;
  private reconcileScheduled = false;
  private readonly expandContainmentRevisionByNodeId = new Map<string, number>();

  constructor(
    private readonly adapter: MovementAdapter | null,
    private readonly scheduler: MovementScheduler | null,
    private readonly containmentService: CubeContainmentService | null,
    private readonly collisionService: CubeCollisionService | null,
    private readonly boundsReconciler: CubeBoundsReconciler | null,
    private readonly requestDirtyRefresh: DirtyRefreshRequest | null,
  ) {}

  scheduleAfterFrames(callback: () => void, frames: number): void {
    const remaining = Number.isFinite(frames) ? Math.max(0, Math.floor(frames)) : 0;
    if (remaining <= 0 || typeof this.scheduler?.raf !== 'function') {
      callback();
      return;
    }
    this.scheduler.raf(() => this.scheduleAfterFrames(callback, remaining - 1));
  }

  /** Retire queued work before the same canvas or graph starts another workflow. */
  reset(): void {
    this.epoch++;
    this.queuedGraph = null;
    this.nodeMoveQueue.clear();
    this.expandContainmentRevisionByNodeId.clear();
    this.nodeMoveScheduled = false;
    this.reconcileScheduled = false;
  }

  private acceptGraph(graph: ComfyGraph): boolean {
    if (this.adapter?.getApp && activeComfyGraph(this.adapter.getApp()) !== graph) return false;
    if (this.queuedGraph && this.queuedGraph !== graph) this.reset();
    this.queuedGraph = graph;
    return true;
  }

  onNodeCollapseToggled({
    node,
    wasCollapsed,
    isCollapsed,
  }: {
    node?: ComfyNode;
    wasCollapsed?: boolean;
    isCollapsed?: boolean;
  } = {}): void {
    if (!this.containmentService || !node || !wasCollapsed || isCollapsed) {
      return;
    }
    const graph = comfyNodeGraph(node) || availableComfyApplicationGraph(this.adapter?.getApp?.());
    if (!graph || !this.acceptGraph(graph)) {
      return;
    }
    const nodeId = liveNodeIdText(node);
    if (!nodeId) {
      return;
    }
    const revision = (this.expandContainmentRevisionByNodeId.get(nodeId) || 0) + 1;
    this.expandContainmentRevisionByNodeId.set(nodeId, revision);
    const epoch = this.epoch;
    this.scheduleAfterFrames(() => {
      if (this.epoch !== epoch) return;
      if (!this.acceptGraph(graph)) {
        this.reset();
        return;
      }
      if (this.expandContainmentRevisionByNodeId.get(nodeId) !== revision) {
        return;
      }
      if (checkedComfyNodeCollapsed(node) || !this.isMovableNodeCandidate(node)) {
        return;
      }
      this.enqueueNodes(graph, [node], { schedule: false });
      this.flushNodeMoves(graph);
      this.scheduleBoundsReconcile(graph);
      this.requestDirtyRefresh?.({ graph, reason: 'node-expand' });
      redrawAttachedComfyGraph(graph);
    }, 2);
  }

  isMovableNodeCandidate(node: unknown): node is ComfyNode & { id: string | number } {
    if (!isRecord(node) || comfyNodeId(node) == null) {
      return false;
    }
    const pos = comfyNodePosition(node);
    const size = comfyNodeSize(node);
    // Comfy lends a node's position and size as guarded views of its own buffers.
    return (
      isComfyCoordinateBuffer(pos) &&
      pos.length >= 2 &&
      isComfyCoordinateBuffer(size) &&
      size.length >= 2
    );
  }

  collectMovedNodes(node: unknown, canvas: MovementCanvas | null | undefined): ComfyNode[] {
    const movedById = new Map<string, ComfyNode>();
    const addNode = (candidate: unknown): void => {
      if (!this.isMovableNodeCandidate(candidate)) {
        return;
      }
      const candidateId = String(comfyNodeId(candidate));
      if (!movedById.has(candidateId)) {
        movedById.set(candidateId, candidate);
      }
    };

    const selectedItems = comfySelectedItems(canvas);
    if (selectedItems?.values && typeof selectedItems.values === 'function') {
      for (const item of selectedItems.values()) {
        addNode(item);
      }
    }

    const legacySelected = legacyComfySelectedNodes(canvas);
    if (legacySelected && typeof legacySelected === 'object') {
      for (const item of Object.values(legacySelected)) {
        addNode(item);
      }
    }

    if (movedById.size === 0) {
      addNode(node);
    }
    return Array.from(movedById.values());
  }

  enqueueNodeMove(
    graph: ComfyGraph,
    node: unknown,
    canvas: MovementCanvas | null | undefined,
  ): void {
    if (!this.containmentService) {
      return;
    }
    const movedNodes = this.collectMovedNodes(node, canvas);
    this.enqueueNodes(graph, movedNodes);
  }

  enqueueNodes(
    graph: ComfyGraph,
    movedNodes: readonly ComfyNode[],
    { schedule = true }: { schedule?: boolean } = {},
  ): void {
    if (!this.containmentService || !Array.isArray(movedNodes) || movedNodes.length === 0) {
      return;
    }
    if (!this.acceptGraph(graph)) return;
    for (const movedNode of movedNodes) {
      const nodeId = String(comfyNodeId(movedNode));
      const entry = this.nodeMoveQueue.get(nodeId) || [];
      entry.push(movedNode);
      this.nodeMoveQueue.set(nodeId, entry);
    }
    if (!schedule || this.nodeMoveScheduled) {
      return;
    }
    this.nodeMoveScheduled = true;
    const epoch = this.epoch;
    this.scheduler?.raf?.(() => {
      if (this.epoch !== epoch) return;
      if (!this.acceptGraph(graph)) {
        this.reset();
        return;
      }
      this.nodeMoveScheduled = false;
      this.flushNodeMoves(graph);
    });
  }

  flushNodeMoves(graph: ComfyGraph): void {
    if (!this.acceptGraph(graph)) return;
    if (!this.containmentService || !this.collisionService) {
      this.nodeMoveQueue.clear();
      return;
    }
    const nodes: ComfyNode[] = [];
    for (const entries of this.nodeMoveQueue.values()) {
      nodes.push(...entries);
    }
    this.nodeMoveQueue.clear();
    if (!nodes.length) {
      return;
    }
    const index = this.containmentService.buildIndex(graph);
    const { instances } = this.containmentService.enforceForNodes({ graph, nodes, index });
    if (!instances || instances.size === 0) {
      return;
    }
    for (const instanceId of instances) {
      this.collisionService.resolveCollisions({ graph, activeInstanceId: instanceId, index });
    }
  }

  scheduleBoundsReconcile(graph: ComfyGraph): void {
    const boundsReconciler = this.boundsReconciler;
    if (!boundsReconciler || !this.acceptGraph(graph) || this.reconcileScheduled) {
      return;
    }
    this.reconcileScheduled = true;
    const epoch = this.epoch;
    this.scheduler?.raf?.(() => {
      if (this.epoch !== epoch) return;
      if (!this.acceptGraph(graph)) {
        this.reset();
        return;
      }
      this.reconcileScheduled = false;
      const { changed, index } = boundsReconciler.reconcileAll({ graph });
      if (!changed || changed.size === 0 || !this.collisionService) {
        return;
      }
      for (const instanceId of changed) {
        this.collisionService.resolveCollisions({ graph, activeInstanceId: instanceId, index });
      }
    });
  }
}
