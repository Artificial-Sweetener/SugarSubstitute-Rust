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
/** Pack section runs into one continuous masonry coordinate system. */
import {
  computeCubeMasonry,
  type CubeMasonryCard,
  type CubeMasonryOptions,
  type CubeMasonryPlacement,
} from '../CubeMasonryLayout.js';
import { cubeStackReservedWidth } from '../stack/CubeStackMetrics.js';

/** Align sections and navigation below the panel edge; native toolbars occupy separate flow. */
export const WORKFLOW_MASONRY_TOP_INSET = 12;
/** Minimum card column width of the native appearance, in CSS pixels. */
export const WORKFLOW_MASONRY_COLUMN_WIDTH = 400;
/** Gap between native-appearance card columns, in CSS pixels. */
export const WORKFLOW_MASONRY_GAP = 8;
/** Default padding on each side of the masonry content, in CSS pixels. */
export const WORKFLOW_MASONRY_INLINE_PADDING = 20;
/**
 * Size the editor beside the output canvas to the expanded cube stack plus two card columns.
 *
 * This is the editor width of every workflow whose divider the user has not moved.
 */
export const WORKFLOW_MASONRY_DEFAULT_EDITOR_WIDTH =
  cubeStackReservedWidth(false, false, false) +
  2 * WORKFLOW_MASONRY_INLINE_PADDING +
  2 * WORKFLOW_MASONRY_COLUMN_WIDTH +
  WORKFLOW_MASONRY_GAP;

export interface WorkflowMasonryLayoutSection {
  id: string;
  cards: readonly CubeMasonryCard[];
}

export interface WorkflowMasonryLayoutResult {
  height: number;
  sections: { id: string; y: number; height: number }[];
  placements: CubeMasonryPlacement[];
}

interface PackedWorkflow extends WorkflowMasonryLayoutResult {
  resize(heights: ReadonlyMap<string, number>): WorkflowMasonryLayoutResult;
}

/** Retain each section's local grid until a width, membership or ordering change. */
export function computeWorkflowMasonry(
  sections: readonly WorkflowMasonryLayoutSection[],
  options: CubeMasonryOptions,
): PackedWorkflow {
  const headerHeight = options.gap === 0 ? 36 : 44;
  const sectionGap = options.gap === 0 ? 0 : 24;
  const cards = new Map<string, { card: CubeMasonryCard; section: number }>();
  const runs = sections.map(({ id, cards: inputs }, section) => {
    const local = inputs.map((input) => {
      const card = { ...input };
      cards.set(card.id, { card, section });
      return card;
    });
    return { id, local, grid: computeCubeMasonry(local, options), y: -1 };
  });

  /** Repack changed grids once and translate later sections only if their origin moved. */
  function resize(heights: ReadonlyMap<string, number>): WorkflowMasonryLayoutResult {
    const dirty = new Set<number>();
    for (const [id, height] of heights) {
      const item = cards.get(id);
      if (!item || Math.abs(item.card.height - height) < 0.5) continue;
      item.card.height = height;
      dirty.add(item.section);
    }
    const result: WorkflowMasonryLayoutResult = { height: 0, sections: [], placements: [] };
    for (const [index, run] of runs.entries()) {
      const changed = dirty.has(index);
      if (changed) run.grid = computeCubeMasonry(run.local, options);
      const height = run.grid.height + headerHeight;
      if (changed || run.y !== result.height) {
        run.y = result.height;
        result.sections.push({ id: run.id, y: run.y, height });
        for (const card of run.grid.placements)
          result.placements.push({ ...card, y: run.y + headerHeight + card.y });
      }
      result.height += height + sectionGap;
    }
    return result;
  }
  return { ...resize(new Map()), resize };
}
