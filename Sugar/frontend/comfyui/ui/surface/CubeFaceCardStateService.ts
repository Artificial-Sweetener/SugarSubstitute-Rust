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
/** Persist shared card visibility and activation through native workflow history. */
import {
  checkedComfyGraphExtra,
  comfyGraphExtraField,
  setComfyGraphExtra,
} from '../graph/ComfyGraphExtra.js';
import { establishedComfyNodeProperties } from '../graph/ComfyNodeProperties.js';
import { comfyNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { nativeNodeSubgraph } from '../graph/ComfyNodeSubgraph.js';
import { nativeGraphNodes, preferredGraphNodes } from '../graph/GraphQuery.js';
import {
  isCubeNode,
  requireCubeSurface,
  type CubeNode,
} from '../cube/node/ComfyCubeNodeFactory.js';
import type { CubeNodeCatalog } from '../cube/node/CubeNodeCatalog.js';
import { replaceRecordContents } from '../types/common.js';
import type { ComfyGraph, ComfyNode } from '../types/graph.js';
import {
  resolveCubeFaceCardPresentation,
  type CubeFaceCardMenuEntry,
} from './CubeFaceCardPolicy.js';
import {
  setCubeFaceCardRevealed,
  setCubeFaceNodeEnabled,
  setCubeFaceNodeExecutionMode,
} from './CubeFaceCardStateController.js';
import {
  parseCubeSurfaceState,
  serializeCubeSurfaceState,
  type CubeSurfaceState,
} from './CubeSurfaceState.js';

export type CubeFaceCardTarget = CubeNode | ComfyGraph;

interface CardHistory {
  beforeChange?(): void;
  afterChange?(): void;
  setDirtyCanvas?(foreground?: boolean, background?: boolean): void;
}

/** Read the same presentation schema from a Cube or loose-node workflow without mutating it. */
export function readCubeFaceCardState(target: CubeFaceCardTarget): CubeSurfaceState {
  return parseCubeSurfaceState(
    isCubeNode(target)
      ? establishedComfyNodeProperties(target).sugarcubes_surface
      : comfyGraphExtraField(target, 'sugarcubes_surface', undefined),
  );
}

/** Save the output rail's width of a Cube face without announcing it, for the face being drawn. */
export function saveCubePreviewWidth(cube: CubeNode, width: number): void {
  const state = readCubeFaceCardState(cube);
  state.preview.width = width;
  replaceRecordContents(requireCubeSurface(cube), serializeCubeSurfaceState(state));
}

/** The one writer of persisted card and output-rail choices, for Cube faces and workflow sections. */
export class CubeFaceCardStateService {
  readonly #nodes: CubeNodeCatalog;
  readonly #history: CardHistory;
  readonly #listeners = new Set<() => void>();

  /** Bind shared card transitions to workflow history and Cube invalidation. */
  constructor(options: { nodes: CubeNodeCatalog; history: CardHistory }) {
    this.#nodes = options.nodes;
    this.#history = options.history;
  }

  /** Observe changes from either native Cube faces or loose-node presentation controls. */
  subscribe(listener: () => void): () => void {
    const unsubscribe = this.#nodes.subscribe(listener);
    this.#listeners.add(listener);
    return () => {
      unsubscribe();
      this.#listeners.delete(listener);
    };
  }

  /** Return optional-card choices from the authoritative renderer-neutral policy. */
  list(target: CubeFaceCardTarget): CubeFaceCardMenuEntry[] {
    const graph = isCubeNode(target) ? nativeNodeSubgraph(target) : target;
    return resolveCubeFaceCardPresentation(cardNodes(target), readCubeFaceCardState(target), graph)
      .menuEntries;
  }

  /** Persist a reveal choice while preserving its independent activation choice. */
  setRevealed(target: CubeFaceCardTarget, nodeId: string, revealed: boolean): void {
    this.#change(target, nodeId, (state, node) => setCubeFaceCardRevealed(state, node, revealed));
  }

  /** Persist activation without changing whether the card is optional or revealed. */
  setEnabled(target: CubeFaceCardTarget, nodeId: string, enabled: boolean): void {
    this.#change(target, nodeId, (state, node) => setCubeFaceNodeEnabled(state, node, enabled));
  }

  /** Persist a linked execution mode through the same activation and reveal transition owner. */
  setExecutionMode(target: CubeFaceCardTarget, nodeId: string, mode: number): void {
    this.#change(target, nodeId, (state, node) => setCubeFaceNodeExecutionMode(state, node, mode));
  }

  /** Record a finished drag of a Cube face's output rail as one undo step. */
  resizePreview(cube: CubeNode, width: number): void {
    this.#history.beforeChange?.();
    this.fitPreview(cube, width);
    this.#history.setDirtyCanvas?.(true, true);
    this.#history.afterChange?.();
  }

  /** Keep the output rail's width in step with a running gesture, which owns the undo step. */
  fitPreview(cube: CubeNode, width: number): void {
    saveCubePreviewWidth(cube, width);
    this.#nodes.changed(cube);
  }

  /** Apply one shared policy transition and notify the presentation after persistence. */
  #change(
    target: CubeFaceCardTarget,
    nodeId: string,
    change: (state: CubeSurfaceState, node: ComfyNode) => void,
  ): void {
    const node = cardNodes(target).find((candidate) => comfyNodeIdText(candidate) === nodeId);
    if (!node) return;
    const state = readCubeFaceCardState(target);
    this.#history.beforeChange?.();
    change(state, node);
    const serialized = serializeCubeSurfaceState(state);
    if (isCubeNode(target)) {
      replaceRecordContents(requireCubeSurface(target), serialized);
      this.#nodes.changed(target);
    } else {
      const extra = checkedComfyGraphExtra(target, {});
      setComfyGraphExtra(target, extra);
      extra.sugarcubes_surface = serialized;
      for (const listener of this.#listeners) listener();
    }
    this.#history.setDirtyCanvas?.(true, true);
    this.#history.afterChange?.();
  }
}

/** Exclude Cube wrappers from the workflow's loose-card state. */
function cardNodes(target: CubeFaceCardTarget): readonly ComfyNode[] {
  return isCubeNode(target)
    ? nativeGraphNodes(nativeNodeSubgraph(target))
    : (preferredGraphNodes(target) ?? []).filter((node) => !isCubeNode(node));
}
