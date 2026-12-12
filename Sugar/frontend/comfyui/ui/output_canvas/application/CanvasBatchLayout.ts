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
): CanvasBatchLayout {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > CANVAS_OVERVIEW_VISIBLE_LIMIT ||
    ![viewport.width, viewport.height, reference.width, reference.height, density].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  )
    throw new RangeError('Canvas packed batch geometry is invalid.');
  const physicalWidth = Math.floor(viewport.width * density);
  const physicalHeight = Math.floor(viewport.height * density);
  const gutter = Math.max(1, Math.round(CANVAS_OVERVIEW_GUTTER * density));
  const candidates: CanvasBatchLayout[] = [];
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const horizontal = physicalWidth - (columns - 1) * gutter;
    const vertical = physicalHeight - (rows - 1) * gutter;
    const scale = Math.min(
      horizontal / (columns * reference.width),
      vertical / (rows * reference.height),
    );
    const cellWidth = Math.floor(reference.width * scale + 1e-9);
    const cellHeight = Math.floor(reference.height * scale + 1e-9);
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
      top: Math.round((physicalHeight - height) / 2) / density,
    });
  }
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
