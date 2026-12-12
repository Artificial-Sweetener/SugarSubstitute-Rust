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
/** Pack a finite batch into native-aspect frames using the Output canvas reference policy. */

import type { ImageDimensions } from '../../execution/domain/WorkflowOutput.js';
import { CANVAS_OVERVIEW_VISIBLE_LIMIT } from '../domain/CanvasCatalog.js';

/** Reserve the same visual seam before fitting tiles at every source resolution. */
export const CANVAS_OVERVIEW_GUTTER = 2;

export interface CanvasBatchLayout {
  readonly columns: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly gap: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

/** Maximize reference image area and retain a settled topology within the reference's 2% hysteresis. */
export function canvasBatchLayout(
  count: number,
  viewport: ImageDimensions,
  reference: ImageDimensions,
  previousColumns: number | null,
  density = 1,
  limit = CANVAS_OVERVIEW_VISIBLE_LIMIT,
): CanvasBatchLayout {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Number.isInteger(limit) ||
    limit < 2 ||
    limit > CANVAS_OVERVIEW_VISIBLE_LIMIT ||
    ![viewport.width, viewport.height, reference.width, reference.height, density].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  )
    throw new RangeError('Canvas packed batch geometry is invalid.');
  const physicalWidth = Math.floor(viewport.width * density);
  const physicalHeight = Math.floor(viewport.height * density);
  const gutter = Math.max(1, Math.round(CANVAS_OVERVIEW_GUTTER * density));
  const candidates: CanvasBatchLayout[] = [];
  const scrolling = count > limit;
  const maxColumns = scrolling ? Math.floor(limit / 2) : count;
  for (let columns = 1; columns <= maxColumns; columns++) {
    // A scroll can expose a partial row at each edge. Reserve one extra row of slots.
    const rows = scrolling ? Math.floor(limit / columns) - 1 : Math.ceil(count / columns);
    const horizontal = physicalWidth - (columns - 1) * gutter;
    const vertical = physicalHeight - (rows - 1) * gutter;
    const scale = scrolling
      ? horizontal / (columns * reference.width)
      : Math.min(horizontal / (columns * reference.width), vertical / (rows * reference.height));
    const cellWidth = Math.floor(reference.width * scale + 1e-9);
    const naturalHeight = Math.floor(reference.height * scale + 1e-9);
    const minimumHeight = scrolling
      ? Math.max(1, Math.ceil((viewport.height * density) / rows) - gutter)
      : 1;
    if (scrolling && columns > 1 && naturalHeight < minimumHeight) continue;
    const cellHeight = scrolling ? Math.max(minimumHeight, naturalHeight) : naturalHeight;
    if (cellWidth < 1 || cellHeight < 1) continue;
    const width = columns * cellWidth + (columns - 1) * gutter;
    const height = rows * cellHeight + (rows - 1) * gutter;
    candidates.push({
      columns,
      cellWidth: cellWidth / density,
      cellHeight: cellHeight / density,
      gap: gutter / density,
      width: width / density,
      left: Math.round((physicalWidth - width) / 2) / density,
      top: scrolling ? 0 : Math.round((physicalHeight - height) / 2) / density,
    });
  }
  // The densest width-filling arrangement that keeps every intersecting row in budget.
  const densest = candidates.at(-1);
  if (scrolling && densest) return Object.freeze(densest);
  let best = candidates[0];
  if (!best)
    return Object.freeze({
      columns: 1,
      cellWidth: 0,
      cellHeight: 0,
      gap: gutter / density,
      width: 0,
      left: 0,
      top: 0,
    });
  for (const candidate of candidates.slice(1)) {
    const area = candidate.cellWidth * candidate.cellHeight;
    const bestArea = best.cellWidth * best.cellHeight;
    const empty = Math.ceil(count / candidate.columns) * candidate.columns - count;
    const bestEmpty = Math.ceil(count / best.columns) * best.columns - count;
    if (area > bestArea + 1e-9 || (Math.abs(area - bestArea) < 1e-9 && empty < bestEmpty))
      best = candidate;
  }
  const previous = candidates.find((candidate) => candidate.columns === previousColumns);
  if (
    previous &&
    best.cellWidth * best.cellHeight < previous.cellWidth * previous.cellHeight * 1.02
  )
    best = previous;
  return Object.freeze(best);
}
