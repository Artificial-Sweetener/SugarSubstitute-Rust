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
/** Lay out the shared overview grid over cells that the native host paints. */

import { CanvasImageBudget } from '../application/CanvasImageBudget.js';
import type { MemoryBudgetRegistry } from '../../core/memory/MemoryBudgetRegistry.js';
import type {
  CanvasSurfaceCapabilities,
  CanvasSurfaceHost,
  CanvasSurfaceOverviewCell,
} from '../../../../../integrations/contracts/CanvasSurface.js';
import {
  CANVAS_SURFACE_OVERVIEW_CELLS,
  LEGACY_CANVAS_OVERVIEW_CELLS,
  fittingCanvasSurfaceOverviewCells,
  MAX_CANVAS_IMAGE_BYTES,
} from '../../core/embedded/CanvasRuntime.js';
import { nativeCanvasItemId } from './NativeCanvasItemIdentity.js';
import type { WorkflowOutputItem } from '../../execution/domain/WorkflowOutput.js';
import type { WorkflowPreview } from '../../execution/domain/WorkflowPreview.js';
import type { OutputSourceId } from '../../execution/domain/ExecutionIdentity.js';
import type { CanvasFrameClock } from '../application/CanvasCameraTransition.js';
import {
  canvasOverviewCellStatus,
  type CanvasOverviewCell,
  type CanvasOverviewPlacement,
} from '../application/CanvasOverviewWindow.js';
import { canvasBatchGridCatalog } from '../application/CanvasContentSelection.js';
import type { CanvasCatalogSnapshot } from '../domain/CanvasCatalog.js';
import type { CanvasAttachmentAddress } from '../domain/CanvasIdentity.js';
import type { CanvasSurfaceGeometry } from '../domain/CanvasViewPort.js';
import type { CanvasViewState } from '../domain/CanvasViewState.js';
import {
  CanvasOverviewGrid,
  type CanvasOverviewBounds,
  type CanvasOverviewGridCell,
} from '../presentation/CanvasOverviewGrid.js';
import {
  CanvasOutputDrag,
  type CanvasOutputDragPayload,
  type CanvasOutputDragSubject,
} from '../presentation/CanvasOutputDrag.js';

/** The schema's overview-cell result identity ceiling, in Unicode code points. */
const MAX_OVERVIEW_ITEM_ID = 1024;
const FORMAT_EXTENSIONS: Readonly<
  Record<CanvasSurfaceCapabilities['imageFormats'][number], readonly string[]>
> = { png: ['.png'], jpeg: ['.jpg', '.jpeg'], webp: ['.webp'] };

/** Collaborators supplied by the native attachment that owns this overview. */
export interface NativeCanvasOverviewOptions {
  readonly frames: CanvasFrameClock;
  readonly memory?: MemoryBudgetRegistry;
  readonly address: CanvasAttachmentAddress;
  readonly host: CanvasSurfaceHost;
  /** The latest surface allocation; painted rects are relative to its origin. */
  geometry(): CanvasSurfaceGeometry | null;
  select(cell: CanvasOverviewCell): void;
  /** Notify the attachment that the natively painted cells changed. */
  changed(): void;
  /** Fence the fixed attachment before outbound drags. */
  accepts(): boolean;
  /** Read the current encoded frame from the execution owner. */
  previewFrame(preview: WorkflowPreview): Blob | null;
  /** Prepare one painted image for the page's outbound drag. */
  drag?(item: WorkflowOutputItem, signal: AbortSignal): Promise<CanvasOutputDragPayload | null>;
  report(error: unknown): void;
}

/**
 * Report whether the native surface can paint a saved or temporary result in a negotiated format.
 *
 * The host admits Comfy result storage independently of editable input documents. Other media
 * stays in the grid as selectable controls instead of failing the whole grid.
 */
function paintable(item: WorkflowOutputItem, capabilities: CanvasSurfaceCapabilities): boolean {
  const filename = item.file.filename.toLowerCase();
  return (
    item.mediaKind === 'image' &&
    (item.file.type === 'output' || item.file.type === 'temp') &&
    Array.from(nativeCanvasItemId(item.id)).length <= MAX_OVERVIEW_ITEM_ID &&
    capabilities.imageFormats.some((format) =>
      FORMAT_EXTENSIONS[format].some((extension) => filename.endsWith(extension)),
    )
  );
}

/**
 * Express a laid-out cell's full rect relative to the surface origin.
 *
 * The host fits each image into its whole rect and clips to the viewport, so a partially
 * scrolled cell keeps its complete rect, including a negative origin; a cell entirely outside
 * the viewport is not painted.
 */
function surfaceRect(
  placement: CanvasOverviewPlacement,
  bounds: CanvasOverviewBounds,
  geometry: CanvasSurfaceGeometry,
): CanvasSurfaceOverviewCell['rect'] | null {
  const x = bounds.left - geometry.origin.x + placement.x;
  const y = bounds.top - geometry.origin.y + placement.y;
  const { width, height } = placement;
  const visible =
    x < geometry.viewport.width && y < geometry.viewport.height && x + width > 0 && y + height > 0;
  return visible &&
    [x, y, width, height].every((value) => Number.isFinite(value) && Math.abs(value) <= 1e6) &&
    width > 0 &&
    height > 0
    ? Object.freeze({ x, y, width, height })
    : null;
}

/** Present one live preview in its grid cell while the host paints the completed cells. */
export class NativeCanvasOverview {
  readonly element: HTMLDivElement;
  readonly #grid: CanvasOverviewGrid;
  readonly #packedLimit: number;
  readonly #drag: CanvasOutputDrag;
  #cells: readonly CanvasSurfaceOverviewCell[] = Object.freeze([]);
  #key = '[]';
  #interest: WorkflowPreview | null = null;
  #previewCell: CanvasOverviewGridCell | null = null;
  readonly #budget = new CanvasImageBudget();
  readonly #unregisterMemory: (() => void) | undefined;
  #frame: { token: string; image: HTMLImageElement; release: () => void; failed: boolean } | null =
    null;

  /** Mount shared grid controls and borrow at most one live preview while they are visible. */
  constructor(
    parent: HTMLElement,
    private readonly options: NativeCanvasOverviewOptions,
  ) {
    this.#unregisterMemory = options.memory?.register(
      this.#budget.memoryConsumer(`output-canvas-overview-preview:${options.address.attachmentId}`),
    );
    this.#packedLimit = options.host.packedOverview
      ? CANVAS_SURFACE_OVERVIEW_CELLS
      : LEGACY_CANVAS_OVERVIEW_CELLS;
    this.#grid = new CanvasOverviewGrid(parent, {
      packedLimit: this.#packedLimit,
      frames: options.frames,
      select: (cell) => options.select(cell),
      painter: {
        paint: (cells, placements, bounds) => this.#paint(cells, placements, bounds),
        clear: () => {
          this.#previewCell = null;
          this.#releasePreview();
          this.#publish(Object.freeze([]));
        },
      },
    });
    this.element = this.#grid.element;
    // The host routes overview input to the page, so painted cells reuse the page's drag source.
    this.#drag = new CanvasOutputDrag(this.element, {
      resolve: (target) => this.#dragSubject(target),
      prepare: (key, signal) => {
        const item = this.#paintedItem(key);
        return item && options.drag ? options.drag(item, signal) : Promise.resolve(null);
      },
      accepts: () => this.#grid.active && options.accepts() && !!options.drag,
      report: (error) => options.report(error),
    });
  }

  /** Read the cells the host should currently paint, in grid order. */
  get cells(): readonly CanvasSurfaceOverviewCell[] {
    return this.#cells;
  }

  /** Retain the shared grid's preview, pending and final cells in the same positions. */
  reconcile(catalog: CanvasCatalogSnapshot, view: CanvasViewState, active: boolean): void {
    const projected = canvasBatchGridCatalog(catalog, view.selection, view.follow === 'auto');
    this.#interest = active
      ? (projected.entries.find((entry) => entry.preview)?.preview ?? null)
      : null;
    this.#grid.reconcile(projected, active);
    this.#drag.reconcile();
  }

  /** Admit bytes only when the matching preview has an intersecting cell on this attachment. */
  wants(source: OutputSourceId): boolean {
    return (
      this.options.accepts() &&
      this.options.geometry()?.visible === true &&
      !!this.#previewCell &&
      this.#interest?.sourceId === source
    );
  }

  /** Replace only the named transient cell and fence retired image callbacks. */
  receive(preview: WorkflowPreview, blob: Blob): void {
    const cell = this.#previewCell;
    if (
      !cell ||
      !this.wants(preview.sourceId) ||
      this.#interest?.token !== preview.token ||
      this.#frame?.token === preview.token ||
      blob.size < 1 ||
      blob.size > MAX_CANVAS_IMAGE_BYTES ||
      !['image/jpeg', 'image/png'].includes(blob.type)
    )
      return;
    this.#releasePreview();
    const reservation = this.#budget.reserve(preview.dimensions, true);
    if (!reservation) return;
    const image = this.element.ownerDocument.createElement('img');
    image.alt = '';
    image.hidden = true;
    image.className = 'sc-output-overview-thumbnail';
    const url = URL.createObjectURL(blob);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      image.removeAttribute('src');
      image.remove();
      URL.revokeObjectURL(url);
      this.#budget.release(reservation);
      this.options.memory?.reconcile();
    };
    const frame = { token: preview.token, image, release, failed: false };
    const failed = (): void => {
      if (this.#frame !== frame) return;
      frame.failed = true;
      release();
      this.#grid.render(false);
    };
    this.#frame = frame;
    image.addEventListener(
      'load',
      () => {
        if (this.#frame !== frame) return;
        try {
          const measured = this.#budget.measure(reservation, {
            width: image.naturalWidth,
            height: image.naturalHeight,
          });
          if (!measured) return failed();
        } catch {
          return failed();
        }
        image.hidden = false;
        this.options.memory?.reconcile();
        this.#grid.render(false);
      },
      { once: true },
    );
    image.addEventListener('error', failed, { once: true });
    image.src = url;
    cell.image.replaceChildren(image);
    this.options.memory?.reconcile();
  }

  /** Report the single browser allocation made by the native overview. */
  diagnostics() {
    const frame = this.#frame;
    return {
      displayed: Number(!!frame && !frame.image.hidden),
      pendingDecodes: Number(!!frame && frame.image.hidden && !frame.failed),
      unknownLoads: this.#budget.unknownLoads,
    };
  }

  /** Drop the URL and pixels as soon as the preview leaves its visible cell. */
  #releasePreview(): void {
    const frame = this.#frame;
    this.#frame = null;
    frame?.release();
  }

  /** Discard a prepared drag after shared transfer preferences change. */
  invalidateDrag(): void {
    this.#drag.invalidate();
  }

  /** Re-measure after the surface allocation moves or resizes. */
  resize(): void {
    this.#grid.render(false);
  }

  /** Detach the grid's controls and release any prepared drag. */
  dispose(): void {
    this.#drag.dispose();
    this.#grid.dispose();
    this.#releasePreview();
    this.#unregisterMemory?.();
  }

  /** Resolve a pointer target to its cell only while the host paints that cell's image. */
  #dragSubject(target: EventTarget | null): CanvasOutputDragSubject | null {
    if (!(target instanceof Node)) return null;
    for (const { cell, button } of this.#grid.cellElements) {
      const item = cell.item;
      if (item && button.contains(target) && this.#paintedItem(item.id))
        return { key: item.id, element: button };
    }
    return null;
  }

  /** Find a currently painted image cell's item by identity. */
  #paintedItem(id: string): WorkflowOutputItem | null {
    const wire = nativeCanvasItemId(id);
    if (!this.#cells.some((cell) => cell.itemId === wire)) return null;
    const item = this.#grid.cellElements.find(({ cell }) => cell.item?.id === id)?.cell.item;
    return item?.mediaKind === 'image' ? item : null;
  }

  /** Admit paintable cells, explain the others, and publish only a changed layout. */
  #paint(
    cells: readonly CanvasOverviewGridCell[],
    placements: readonly CanvasOverviewPlacement[],
    bounds: CanvasOverviewBounds,
  ): void {
    const geometry = this.options.geometry();
    const candidates: CanvasSurfaceOverviewCell[] = [];
    const identities = new Set<string>();
    for (const [index, { cell }] of cells.entries()) {
      const placement = placements[index];
      const item = cell.item;
      if (
        !geometry ||
        !placement ||
        !item ||
        cell.preview ||
        item.unavailable ||
        identities.has(item.id)
      )
        continue;
      if (!paintable(item, this.options.host.capabilities)) continue;
      const rect = surfaceRect(placement, bounds, geometry);
      if (!rect) continue;
      identities.add(item.id);
      candidates.push(
        Object.freeze({ itemId: nativeCanvasItemId(item.id), file: item.file, rect }),
      );
    }
    const painted = fittingCanvasSurfaceOverviewCells(
      this.options.address,
      candidates,
      this.#packedLimit,
    );
    const shown = new Set<string>(painted.map((cell) => cell.itemId));
    this.#previewCell = cells.find(({ cell }) => cell.preview) ?? null;
    const interest = this.#interest;
    if (!geometry?.visible || !this.#previewCell || this.#frame?.token !== interest?.token)
      this.#releasePreview();
    if (this.#previewCell && interest && !this.#frame) {
      const blob = this.options.previewFrame(interest);
      if (blob) this.receive(interest, blob);
    }
    for (const elements of cells) {
      const { cell, status } = elements;
      const item = cell.item;
      const frame = elements === this.#previewCell ? this.#frame : null;
      if (frame && !frame.failed && frame.image.parentElement !== elements.image)
        elements.image.replaceChildren(frame.image);
      status.textContent = frame?.failed
        ? 'The preview could not be loaded.'
        : frame && !frame.image.hidden
          ? ''
          : cell.preview
            ? canvasOverviewCellStatus(cell)
            : item && shown.has(nativeCanvasItemId(item.id))
              ? ''
              : canvasOverviewCellStatus(cell) || 'Select to view this image.';
    }
    this.#publish(Object.freeze(painted));
  }

  /** Notify the attachment only when the painted layout actually changed. */
  #publish(cells: readonly CanvasSurfaceOverviewCell[]): void {
    const key = JSON.stringify(cells);
    if (key === this.#key) return;
    this.#key = key;
    this.#cells = cells;
    this.#drag.reconcile();
    this.options.changed();
  }
}
