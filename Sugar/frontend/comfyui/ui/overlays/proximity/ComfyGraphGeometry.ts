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
/** Adapt Comfy graph links and exact boundary-slot geometry for proximity policy. */

import {
  comfySocketLink,
  comfySocketLinks,
  hasComfySocketLinkArray,
} from '../../graph/ComfySocketLinks.js';
import { comfyNodePosition } from '../../graph/ComfyNodePosition.js';
import { comfyNodeSize } from '../../graph/ComfyNodeSize.js';
import { comfyNodeId } from '../../graph/ComfyNodeIdentity.js';
import { resolvePublicGraphLink } from '../../graph/GraphQuery.js';
import type { Vec2 } from '../../types/common.js';
import type {
  ComfyGraph,
  ComfyInput,
  ComfyLink,
  ComfyNode,
  ComfyOutput,
  GraphId,
} from '../../types/graph.js';

type LinkSlot = ComfyInput | ComfyOutput;

/** Own link resolution and surface-slot positions at the Comfy adapter boundary. */
export class ComfyGraphGeometry {
  readonly #logger: Pick<Console, 'warn'>;
  readonly #slotPositionBuffer = new Float32Array(2);

  /** Bind actionable logging for dynamic host failures. */
  constructor(logger: Pick<Console, 'warn'>) {
    this.#logger = logger;
  }

  /** Return the first live link on one input or output slot. */
  firstLiveLink(
    graph: ComfyGraph | null | undefined,
    slot: LinkSlot | undefined,
  ): ComfyLink | null {
    for (const linkId of readLinkIds(slot)) {
      const link = resolvePublicGraphLink(graph, linkId);
      if (link) return link;
    }
    return null;
  }

  /** Read Comfy's exact connection position for any boundary slot index. */
  slotPosition(node: ComfyNode, isOutput: boolean, slot: number): Vec2 {
    try {
      if (typeof node.getSlotPosition === 'function') {
        const value = node.getSlotPosition(slot, !isOutput);
        if (isFinitePoint(value)) return [Number(value[0]), Number(value[1])];
      }
      if (typeof node.getConnectionPos === 'function') {
        const isInput = !isOutput;
        const value = node.getConnectionPos(isInput, slot, this.#slotPositionBuffer);
        if (isFinitePoint(this.#slotPositionBuffer)) {
          return [this.#slotPositionBuffer[0] ?? 0, this.#slotPositionBuffer[1] ?? 0];
        }
        if (isFinitePoint(value)) return [Number(value[0]), Number(value[1])];
      }
    } catch (error: unknown) {
      this.#logger.warn('SugarCubes failed to read a Cube boundary position.', {
        nodeId: comfyNodeId(node),
        slot,
        direction: isOutput ? 'output' : 'input',
        error,
      });
    }
    const x = Number(comfyNodePosition(node)?.[0]) || 0;
    const y = Number(comfyNodePosition(node)?.[1]) || 0;
    const width = Number(comfyNodeSize(node)?.[0]) || 0;
    const height = Number(comfyNodeSize(node)?.[1]) || 0;
    return [isOutput ? x + width : x, y + height / 2];
  }
}

/** Normalize every usable link id stored by LiteGraph slots. */
function readLinkIds(slot: LinkSlot | undefined): GraphId[] {
  if (!slot) return [];
  const values = [
    ...(hasComfySocketLinkArray(slot) ? comfySocketLinks(slot) : []),
    comfySocketLink(slot),
  ];
  return values.filter((value): value is GraphId => {
    if (typeof value === 'string') return value.trim().length > 0;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  });
}

/** Narrow arrays and typed arrays to a finite two-dimensional point. */
function isFinitePoint(value: unknown): value is ArrayLike<number> {
  if (
    !Array.isArray(value) &&
    !(value instanceof Float32Array) &&
    !(value instanceof Float64Array)
  ) {
    return false;
  }
  return Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]));
}
