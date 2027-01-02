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
/** Project a bounded window of the packed scene or batch catalog. */

import {
  CANVAS_OVERVIEW_VISIBLE_LIMIT,
  type CanvasCatalogSnapshot,
} from '../domain/CanvasCatalog.js';
import type { CanvasSelection } from '../domain/CanvasViewState.js';
import type { WorkflowOutputItem } from '../../execution/domain/WorkflowOutput.js';
import type { ImageDimensions } from '../../execution/domain/WorkflowOutput.js';
import { canvasBatchLayout } from './CanvasBatchLayout.js';
import type { CanvasCommand } from '../domain/CanvasViewPort.js';
import type { CanvasImageFrame } from '../domain/CanvasImageResource.js';

export interface CanvasOverviewCell {
  readonly key: string;
  readonly selection: CanvasSelection;
  readonly label: string;
  readonly item: WorkflowOutputItem | null;
  readonly preview: boolean;
  readonly availability?: 'pending' | 'missing' | 'failed' | 'cancelled' | 'incomplete';
  /** A scene slot may be reused by later stages of this prompt only. */
  readonly sceneRunOrder?: number | null;
  /** The scene a cell of the every-scene overview opens. */
  readonly scene?: string;
}

/** Match an outgoing image in the same scoped scene slot and prompt. */
export function canvasSceneHandoff(
  cell: CanvasOverviewCell,
  frame: CanvasImageFrame<unknown> | null | undefined,
): boolean {
  return cell.scene !== undefined && !!frame && cell.sceneRunOrder === frame.runOrder;
}

/** Open the scene of an every-scene overview cell; other cells select their own image. */
export function canvasOverviewSceneCommand(cell: CanvasOverviewCell): CanvasCommand | null {
  return cell.scene === undefined ? null : { type: 'select-scene', scene: cell.scene };
}

export interface CanvasOverviewWindow {
  readonly first: number;
  readonly density: number;
  readonly columns: number;
  readonly rowHeight: number;
  readonly offset: number;
  readonly totalHeight: number;
  readonly count: number;
  readonly cells: readonly CanvasOverviewCell[];
  readonly left: number;
  readonly width: number;
  readonly cellHeight: number;
  readonly gap: number;
  /** The scroll position the window was laid out for, clamped to its finite track. */
  readonly scroll: number;
}

/** Locate one laid-out cell in the overview's visible box, in CSS pixels. */
export interface CanvasOverviewPlacement {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Horizontal offset centering a partial final packed row, already included in `x`. */
  readonly shift: number;
}

/**
 * Place each window cell exactly as the overview grid lays it out.
 *
 * Cells fill rows of equal-width columns separated by the window gap; the incomplete final row
 * is centered. Coordinates are relative to the overview's visible top-left, so a
 * partially scrolled row can start above zero.
 */
export function canvasOverviewPlacements(
  window: CanvasOverviewWindow,
): readonly CanvasOverviewPlacement[] {
  const columnWidth = (window.width - (window.columns - 1) * window.gap) / window.columns;
  const finalCount = window.count % window.columns;
  return Object.freeze(
    window.cells.map((_, index) => {
      const finalRow = finalCount > 0 && window.first + index >= window.count - finalCount;
      const shift = finalRow
        ? Math.round(
            ((window.columns - finalCount) * (columnWidth + window.gap) * window.density) / 2,
          ) / window.density
        : 0;
      return Object.freeze({
        x: window.left + (index % window.columns) * (columnWidth + window.gap) + shift,
        y:
          window.offset -
          window.scroll +
          Math.floor(index / window.columns) * (window.cellHeight + window.gap),
        width: columnWidth,
        height: window.cellHeight,
        shift,
      });
    }),
  );
}

/** Fit a complete overview when it fits the presentation limit and window larger catalogs. */
export function canvasOverviewWindow(
  catalog: CanvasCatalogSnapshot,
  width: number,
  height: number,
  scrollTop: number,
  reference: ImageDimensions | null = null,
  previousColumns: number | null = null,
  density = 1,
  packedLimit = CANVAS_OVERVIEW_VISIBLE_LIMIT,
): CanvasOverviewWindow {
  if (![width, height, scrollTop].every((value) => Number.isFinite(value) && value >= 0))
    throw new RangeError('Canvas overview viewport is invalid.');
  const count = catalog.entries.reduce(
    (sum, entry) => sum + Math.max(entry.summary.batchCount, entry.preview ? 1 : 0),
    0,
  );
  if (!Number.isSafeInteger(count)) throw new RangeError('Canvas overview catalog is too large.');
  const dimensions = reference ??
    catalog.entries[0]?.items[0]?.dimensions ??
    catalog.entries[0]?.preview?.dimensions ?? { width: 512, height: 512 };
  const scrolling = count > packedLimit;
  const layout =
    count > 0 && width > 0 && height > 0
      ? canvasBatchLayout(
          count,
          { width, height },
          dimensions,
          previousColumns,
          density,
          packedLimit,
        )
      : null;
  const { columns = 1, gap = 0, cellHeight = 0 } = layout ?? {};
  const rowHeight = cellHeight + gap;
  const logicalHeight = Math.max(0, Math.ceil(count / columns) * rowHeight - gap);
  if (!Number.isFinite(logicalHeight) || logicalHeight > Number.MAX_SAFE_INTEGER)
    throw new RangeError('Canvas overview extent is invalid.');
  // Browser scroll extents have finite pixel limits; map large logical catalogs onto a safe track.
  const totalHeight = Math.min(8_000_000, logicalHeight);
  const scroll = !scrolling ? 0 : Math.min(scrollTop, Math.max(0, totalHeight - height));
  const track = Math.max(0, totalHeight - height);
  const logicalScroll = track > 0 ? (scroll * Math.max(0, logicalHeight - height)) / track : 0;
  const firstRow = rowHeight > 0 ? Math.floor(logicalScroll / rowHeight) : 0;
  const first = firstRow * columns;
  const end =
    !layout?.cellWidth || !cellHeight
      ? first
      : scrolling
        ? Math.min(
            count,
            first + packedLimit,
            Math.ceil((logicalScroll + height) / rowHeight) * columns,
          )
        : count;
  const cells: CanvasOverviewCell[] = [];
  let preceding = 0;
  for (const entry of catalog.entries) {
    const batchCount = Math.max(entry.summary.batchCount, entry.preview ? 1 : 0);
    if (preceding >= end) break;
    if (preceding + batchCount > first) {
      const start = Math.max(0, first - preceding);
      const stop = Math.min(batchCount, end - preceding);
      for (let index = start; index < stop; index++) {
        const item =
          (entry.scene === undefined
            ? entry.items.find((item) => item.batchIndex === index)
            : entry.items[0]) ?? null;
        const preview = entry.preview !== null && index === 0;
        const running = ['queued', 'running'].includes(catalog.result.runStatus);
        const returned = entry.items.some(
          (output) =>
            output.provenance.runOrder >= (entry.preview?.runOrder ?? catalog.result.runOrder),
        );
        const availability =
          entry.sceneEmptyReason === 'failed' ||
          entry.sceneEmptyReason === 'cancelled' ||
          entry.sceneEmptyReason === 'incomplete'
            ? entry.sceneEmptyReason
            : preview || item
              ? undefined
              : (entry.sceneEmptyReason ?? (running && !returned ? 'pending' : 'missing'));
        const selection = Object.freeze({
          sourceId: preview ? entry.source.id : (item?.provenance.sourceId ?? entry.source.id),
          batchIndex: index,
        });
        cells.push(
          Object.freeze({
            key: JSON.stringify(
              entry.scene === undefined
                ? [selection.sourceId, index]
                : [
                    'scene',
                    catalog.sessionId,
                    catalog.generation,
                    catalog.result.scenes?.id,
                    entry.scene,
                  ],
            ),
            selection,
            label:
              entry.scene === undefined
                ? `${entry.summary.label} · ${preview ? 'Source preview' : `${item?.mediaKind === 'model' ? '3D model' : item?.mediaKind === 'video' ? 'Video' : item?.mediaKind === 'animated' ? 'Animation' : 'Image'} ${index + 1}`}`
                : entry.summary.label,
            item,
            preview,
            ...(availability ? { availability } : {}),
            ...(entry.scene === undefined
              ? {}
              : {
                  scene: entry.scene,
                  sceneRunOrder: entry.preview?.runOrder ?? item?.provenance.runOrder ?? null,
                }),
          }),
        );
      }
    }
    preceding += batchCount;
  }
  return Object.freeze({
    first,
    density,
    columns,
    rowHeight,
    offset: scrolling ? scroll + firstRow * rowHeight - logicalScroll : (layout?.top ?? 0),
    totalHeight: scrolling ? totalHeight : height,
    count,
    cells: Object.freeze(cells),
    left: layout?.left ?? 0,
    width: layout?.width ?? 0,
    cellHeight,
    gap,
    scroll,
  });
}

/** Keep the last good frame visibly distinct from a successful result after an interruption. */
export function canvasSceneNotice(cell: CanvasOverviewCell): string {
  if (cell.availability === 'failed') return 'Generation failed.';
  if (cell.availability === 'cancelled') return 'Generation cancelled.';
  if (cell.availability === 'incomplete') return 'Final image missing.';
  return '';
}

/** Explain an unpainted cell consistently in both presenters. */
export function canvasOverviewCellStatus(cell: CanvasOverviewCell): string {
  if (cell.item?.unavailable) return cell.item.unavailable.message;
  const notice = canvasSceneNotice(cell);
  if (notice) return notice;
  if (cell.preview) return 'Waiting for preview.';
  if (cell.availability === 'pending') return 'Waiting for this image.';
  if (!cell.item) return 'This image is missing.';
  if (cell.item.mediaKind === 'unsupported') return 'This media format is unsupported.';
  return cell.item.mediaKind === 'image' ? '' : 'Select to open this media.';
}
