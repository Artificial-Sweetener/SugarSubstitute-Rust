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

import type { ExecutionClock } from '../../execution/domain/WorkflowExecutionEvent.js';
import type { BrowserCanvasPreviewTiles } from './BrowserCanvasPreviewTiles.js';
import type { MemoryBudgetRegistry } from '../../core/memory/MemoryBudgetRegistry.js';
import type {
  CanvasSurfaceHost,
  CanvasSurfaceOverviewCell,
} from '../../../../../integrations/contracts/CanvasSurface.js';
import {
  CANVAS_SURFACE_OVERVIEW_CELLS,
  LEGACY_CANVAS_OVERVIEW_CELLS,
  fittingCanvasSurfaceOverviewCells,
  MAX_CANVAS_IMAGE_BYTES,
} from '../../core/embedded/CanvasRuntime.js';
import { nativeCanvasImage, nativeCanvasItemId } from './NativeCanvasItemIdentity.js';
import type { WorkflowOutputItem } from '../../execution/domain/WorkflowOutput.js';
import type { WorkflowPreview } from '../../execution/domain/WorkflowPreview.js';
import type { OutputSourceId } from '../../execution/domain/ExecutionIdentity.js';
import type { CanvasFrameClock } from '../application/CanvasCameraTransition.js';
import {
  canvasOverviewCellStatus,
  canvasSceneNotice,
  type CanvasOverviewCell,
  type CanvasOverviewPlacement,
} from '../application/CanvasOverviewWindow.js';
import type { CanvasCatalogSnapshot } from '../domain/CanvasCatalog.js';
import type { CanvasAttachmentAddress } from '../domain/CanvasIdentity.js';
import type { CanvasSurfaceGeometry } from '../domain/CanvasViewPort.js';
import {
  CanvasOverviewGrid,
  type CanvasOverviewBounds,
  type CanvasOverviewGridCell,
  type CanvasOverviewLayout,
} from '../presentation/CanvasOverviewGrid.js';
import {
  CanvasOutputDrag,
  type CanvasOutputDragPayload,
  type CanvasOutputDragSubject,
} from '../presentation/CanvasOutputDrag.js';

/** Collaborators supplied by the native attachment that owns this overview. */
export interface NativeCanvasOverviewOptions {
  readonly frames: CanvasFrameClock;
  readonly clock: ExecutionClock;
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
  #previewCell: CanvasOverviewCell | null = null;
  // WebView and native commits are independent. Keep the painted base until the next native
  // final replaces it, even after the WebView reports a decoded preview.
  #underlay: WorkflowOutputItem | null = null;
  #previews: BrowserCanvasPreviewTiles | null = null;
  #loading = false;
  #pending: { readonly preview: WorkflowPreview; readonly blob: Blob } | null = null;
  readonly #layouts = new WeakMap<readonly CanvasSurfaceOverviewCell[], CanvasOverviewLayout>();
  #shown: readonly CanvasSurfaceOverviewCell[] = [];
  #ready = false;
  #handoff: { key: string; itemId: string; count: number; growing: boolean } | null = null;
  #growthFrame: (() => void) | null = null;

  /** Mount shared grid controls and borrow only the visible live preview. */
  constructor(
    parent: HTMLElement,
    private readonly options: NativeCanvasOverviewOptions,
  ) {
    this.#packedLimit = options.host.packedOverview
      ? CANVAS_SURFACE_OVERVIEW_CELLS
      : LEGACY_CANVAS_OVERVIEW_CELLS;
    this.#grid = new CanvasOverviewGrid(parent, {
      packedLimit: this.#packedLimit,
      frames: options.frames,
      select: (cell) => options.select(cell),
      painter: {
        request: (layout) => this.#request(layout),
        clear: () => {
          this.#growthFrame?.();
          this.#growthFrame = null;
          this.#handoff = null;
          this.#previewCell = null;
          this.#underlay = null;
          this.#pending = null;
          this.#previews?.reconcile([], null);
          this.#shown = [];
          this.#cells = [];
          this.#key = '[]';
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

  /** Use the same ordered grid projection as the browser attachment. */
  reconcile(catalog: CanvasCatalogSnapshot, active: boolean): void {
    this.#interest = active
      ? (catalog.entries.find((entry) => entry.preview)?.preview ?? null)
      : null;
    this.#grid.reconcile(catalog, active);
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
      blob.size < 1 ||
      blob.size > MAX_CANVAS_IMAGE_BYTES ||
      !['image/jpeg', 'image/png'].includes(blob.type)
    )
      return;
    if (this.#previews) this.#previews.receive(cell, preview, blob);
    else this.#pending = { preview, blob };
  }

  /** Account for transient browser allocations independently of native finals. */
  diagnostics() {
    return this.#previews?.diagnostics();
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
    this.#previews?.dispose();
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
    if (!this.#shown.some((cell) => cell.itemId === wire)) return null;
    const item = this.#grid.cellElements.find(({ cell }) => cell.item?.id === id)?.cell.item;
    return item?.mediaKind === 'image' ? item : null;
  }

  /** Admit visible preview bytes before the first scene picture owns any screen area. */
  #request(layout: CanvasOverviewLayout): void {
    const visible = this.options.geometry()?.visible === true ? layout.window.cells : [];
    const next = visible.find((cell) => cell.preview) ?? null;
    if (
      !next ||
      next.scene === undefined ||
      this.#previewCell?.key !== next.key ||
      this.#previewCell.sceneRunOrder !== next.sceneRunOrder
    ) {
      const previous =
        next?.scene === undefined
          ? null
          : this.#grid.cellElements.find(
              ({ cell }) => cell.key === next.key && cell.sceneRunOrder === next.sceneRunOrder,
            )?.cell.item;
      this.#underlay = previous ? this.#paintedItem(previous.id) : null;
    }
    this.#previewCell = next;
    const preview = this.#previewCell && this.#interest;
    if (this.#pending?.preview.token !== preview?.token) this.#pending = null;
    this.#previews?.reconcile(visible, preview);
    if (preview) {
      if (!this.#previews && !this.#loading) void this.#loadPreviews();
      const blob = this.options.previewFrame(preview);
      if (blob) this.receive(preview, blob);
    }
    this.#prepare();
  }

  /** Keep the browser decode stack deferred until a visible overview requests a preview. */
  async #loadPreviews(): Promise<void> {
    this.#loading = true;
    try {
      const { BrowserCanvasPreviewTiles } = await import('./BrowserCanvasPreviewTiles.js');
      if (!this.#grid.active || !this.#previewCell || !this.#interest) return;
      const options = this.options;
      this.#previews = new BrowserCanvasPreviewTiles(
        this.element.ownerDocument,
        options.clock,
        options.address.attachmentId,
        options.memory,
        () => this.#frameChanged(),
        options.report,
      );
      this.#previews.reconcile([this.#previewCell], this.#interest);
      if (this.#pending) this.receive(this.#pending.preview, this.#pending.blob);
    } catch (error: unknown) {
      this.options.report(error);
    } finally {
      this.#pending = null;
      this.#loading = false;
    }
  }

  /** Replace subsequent preview frames without measuring or submitting the grid again. */
  #frameChanged(): void {
    if (!this.#grid.active || !this.#previewCell) return;
    const target = this.#grid.cellElements.find(
      ({ cell }) => cell.preview && cell.key === this.#previewCell?.key,
    );
    if (target) this.#paintPreview(target);
    if (!this.#ready) this.#prepare();
  }

  /** Submit only the final cells of a ready layout, keeping its controls staged until acceptance. */
  #prepare(): void {
    this.#ready =
      !!this.#underlay ||
      (!!this.#previewCell &&
        !!this.#previews &&
        (!!this.#previews.image(this.#previewCell.key) || this.#previews.failed));
    if (this.#growthFrame) return;
    const layout = this.#grid.ready((cell) => !cell.preview || this.#ready);
    if (!layout) return;
    // Keep the in-flight final at the outgoing overlay's size. Decode the next scene now,
    // but let the host cover that overlay before the next layout moves its neighbours.
    const handoff = this.#handoff;
    if (handoff) {
      handoff.growing =
        layout.window.count > handoff.count &&
        layout.window.cells.some(
          (cell) => cell.key === handoff.key && cell.item?.id === handoff.itemId,
        );
      if (handoff.growing) return;
    }
    const { placements, bounds } = layout;
    const geometry = this.options.geometry();
    const candidates: CanvasSurfaceOverviewCell[] = [];
    const identities = new Set<string>();
    for (const [index, cell] of layout.window.cells.entries()) {
      const placement = placements[index];
      const item = cell.preview ? this.#underlay : cell.item;
      if (!geometry || !placement || !item || item.unavailable || identities.has(item.id)) continue;
      if (!nativeCanvasImage(item, this.options.host.capabilities.imageFormats, true)) continue;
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
    const key = JSON.stringify(painted);
    const changed = key !== this.#key;
    if (changed) {
      this.#cells = Object.freeze(painted);
      this.#key = key;
      this.#trackHandoff(layout);
    }
    this.#layouts.set(this.#cells, layout);
    if (!painted.length || this.#shown === this.#cells) this.presented(this.#cells);
    if (changed) this.options.changed();
  }

  /** Track only a visible preview whose matching final is actually in this host request. */
  #trackHandoff(layout: CanvasOverviewLayout): void {
    this.#handoff = null;
    if (!layout.sceneRun) return;
    const overlay = this.#grid.cellElements.find(
      ({ cell, image }) => cell.preview && image.firstChild,
    );
    if (!overlay) return;
    const { key, sceneRunOrder } = overlay.cell;
    const item = layout.window.cells.find(
      (cell) => cell.key === key && cell.sceneRunOrder === sceneRunOrder,
    )?.item;
    if (!item) return;
    const wire = nativeCanvasItemId(item.id);
    if (this.#cells.some((cell) => cell.itemId === wire))
      this.#handoff = { key, itemId: item.id, count: layout.window.count, growing: false };
  }

  /** Bind controls, previews and drag identities to the exact operation the host committed. */
  presented(cells: readonly CanvasSurfaceOverviewCell[]): void {
    const layout = this.#layouts.get(cells);
    if (!layout || !this.#grid.active || cells !== this.#cells) return;
    const grow = this.#handoff?.growing;
    this.#handoff = null;
    this.#shown = cells;
    const shown = new Set(cells.map((cell) => cell.itemId));
    for (const elements of this.#grid.present(layout)) {
      const { cell, status } = elements;
      if (cell.preview) {
        this.#paintPreview(elements);
        continue;
      }
      if (elements.image.firstChild) elements.image.replaceChildren();
      this.#previews?.release(cell.key);
      const painted = cell.item && shown.has(nativeCanvasItemId(cell.item.id));
      status.classList.toggle('sc-output-overview-on-image', !!painted);
      const message = painted
        ? canvasSceneNotice(cell)
        : canvasOverviewCellStatus(cell) || 'Select to view this image.';
      if (status.textContent !== message) status.textContent = message;
    }
    this.#drag.reconcile();
    if (grow) {
      // Give WebView a paint between removing the old overlay and moving the native grid.
      this.#growthFrame = this.options.frames.request(() => {
        this.#growthFrame = this.options.frames.request(() => {
          this.#growthFrame = null;
          this.#prepare();
        });
      });
    }
  }

  /** A rejected final cannot hold back a newer ready scene. */
  rejected(): void {
    const grow = this.#handoff?.growing;
    this.#handoff = null;
    if (grow) this.#prepare();
  }

  /** Attach only decoded pixels and leave the prior image untouched during replacement. */
  #paintPreview({ cell, image, status }: CanvasOverviewGridCell): void {
    const frame = this.#previews?.image(cell.key);
    if (frame && image.firstChild !== frame) {
      frame.className = 'sc-output-overview-thumbnail';
      frame.classList.toggle('sc-output-overview-over-final', !!this.#underlay);
      image.replaceChildren(frame);
      this.#previews?.painted(cell.key);
    }
    status.classList.toggle('sc-output-overview-on-image', !!this.#underlay);
    const message =
      frame || this.#underlay
        ? canvasSceneNotice(cell)
        : this.#previews?.failed
          ? 'The preview could not be loaded.'
          : canvasOverviewCellStatus(cell);
    if (status.textContent !== message) status.textContent = message;
  }
}
