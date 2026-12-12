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
/** Lay out, scroll and select overview cells independently of how their images are painted. */

import {
  canvasOverviewPlacements,
  canvasOverviewWindow,
  type CanvasOverviewCell,
  type CanvasOverviewPlacement,
} from '../application/CanvasOverviewWindow.js';
import type { CanvasFrameClock } from '../application/CanvasCameraTransition.js';
import type { CanvasCatalogSnapshot } from '../domain/CanvasCatalog.js';
import { ensureCanvasOverviewStyles } from './CanvasOverviewStyles.js';

/** The controls of one visible cell; the grid creates, orders and retires them. */
export interface CanvasOverviewGridCell {
  readonly cell: CanvasOverviewCell;
  readonly button: HTMLButtonElement;
  readonly image: HTMLDivElement;
  readonly status: HTMLSpanElement;
}

/** The visible box a paint pass was laid out in, in client CSS pixels. */
export interface CanvasOverviewBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Fill the grid's visible cells; layout, controls, scrolling and selection stay grid-owned. */
export interface CanvasOverviewPainter {
  /** Paint after each layout pass; `placements` align with `cells` by index. */
  paint(
    cells: readonly CanvasOverviewGridCell[],
    placements: readonly CanvasOverviewPlacement[],
    bounds: CanvasOverviewBounds,
  ): void;
  /** Drop paint state when the grid leaves overview mode. */
  clear(): void;
}

/** Collaborators supplied by the attachment that owns this grid. */
export interface CanvasOverviewGridOptions {
  readonly frames: CanvasFrameClock;
  readonly painter: CanvasOverviewPainter;
  readonly packedLimit?: number;
  /** Notify resource admission when the visible logical cells change. */
  visible?(cells: readonly CanvasOverviewCell[]): void;
  select(cell: CanvasOverviewCell): void;
}

/** Keep only the visible window's controls, batching scroll and resize bursts per frame. */
export class CanvasOverviewGrid {
  readonly element: HTMLDivElement;
  readonly #track: HTMLDivElement;
  readonly #window: HTMLDivElement;
  readonly #resize: ResizeObserver | null;
  readonly #cells = new Map<string, CanvasOverviewGridCell>();
  #catalog: CanvasCatalogSnapshot | null = null;
  #frame: (() => void) | null = null;
  #active = false;
  #signature = '';
  #disposed = false;
  #columns: number | null = null;

  /** Mount a hidden region under the attachment root without accessing the Comfy host. */
  constructor(
    parent: HTMLElement,
    private readonly options: CanvasOverviewGridOptions,
  ) {
    const document = parent.ownerDocument;
    ensureCanvasOverviewStyles(document);
    this.element = document.createElement('div');
    this.element.className = 'sc-output-overview';
    this.element.tabIndex = 0;
    this.element.setAttribute('role', 'region');
    this.element.setAttribute('aria-label', 'Workflow output overview');
    this.element.hidden = true;
    this.#track = document.createElement('div');
    this.#track.className = 'sc-output-overview-track';
    this.#window = document.createElement('div');
    this.#window.className = 'sc-output-overview-window';
    this.#track.append(this.#window);
    this.element.append(this.#track);
    parent.append(this.element);
    this.element.addEventListener('scroll', this.#schedule);
    const Observer = document.defaultView?.ResizeObserver;
    this.#resize = Observer ? new Observer(this.#schedule) : null;
    this.#resize?.observe(this.element);
  }

  /** Report whether the grid currently presents overview mode. */
  get active(): boolean {
    return this.#active && !this.#disposed;
  }

  /** Expose the rendered cells' controls in window order for painter-specific hit testing. */
  get cellElements(): readonly CanvasOverviewGridCell[] {
    return [...this.#cells.values()];
  }

  /** Refresh light catalog descriptors, retaining controls whose logical cells remain visible. */
  reconcile(catalog: CanvasCatalogSnapshot, active: boolean): void {
    const entered = active && !this.#active;
    this.#catalog = catalog;
    this.#active = active;
    this.element.hidden = !active;
    if (active) this.render(entered);
    else {
      this.#frame?.();
      this.#frame = null;
      this.#signature = '';
      this.#columns = null;
      this.options.painter.clear();
      this.#cells.clear();
      this.#window.replaceChildren();
    }
  }

  /** Project a pending source's visible cells without replacing the current gallery. */
  cells(catalog: CanvasCatalogSnapshot): readonly CanvasOverviewCell[] {
    const bounds = this.#bounds();
    return canvasOverviewWindow(
      catalog,
      bounds.width,
      bounds.height,
      this.element.scrollTop,
      null,
      this.#columns,
      this.element.ownerDocument.defaultView?.devicePixelRatio ?? 1,
      this.options.packedLimit,
    ).cells;
  }

  /** Lay out the visible window; `force` re-announces visible cells after suspension or entry. */
  render(force: boolean): void {
    if (!this.#catalog || !this.#active || this.#disposed) return;
    const bounds = this.#bounds();
    const window = canvasOverviewWindow(
      this.#catalog,
      bounds.width,
      bounds.height,
      this.element.scrollTop,
      null,
      this.#columns,
      this.element.ownerDocument.defaultView?.devicePixelRatio ?? 1,
      this.options.packedLimit,
    );
    const placements = canvasOverviewPlacements(window);
    this.#columns = window.columns;
    this.#track.style.height = `${window.totalHeight}px`;
    this.#window.style.top = `${window.offset}px`;
    this.#window.style.left = `${window.left}px`;
    this.#window.style.width = `${window.width}px`;
    this.#window.style.gridTemplateColumns = `repeat(${window.columns},minmax(0,1fr))`;
    this.#window.style.gridAutoRows = `${window.cellHeight}px`;
    this.#window.style.gap = `${window.gap}px`;
    const keys = new Set(window.cells.map((cell) => cell.key));
    for (const [key, elements] of this.#cells)
      if (!keys.has(key)) {
        elements.button.remove();
        this.#cells.delete(key);
      }
    const rendered: CanvasOverviewGridCell[] = [];
    for (const [index, cell] of window.cells.entries()) {
      let elements = this.#cells.get(cell.key);
      if (
        !elements ||
        elements.cell.item?.id !== cell.item?.id ||
        elements.cell.label !== cell.label ||
        elements.cell.preview !== cell.preview ||
        elements.cell.availability !== cell.availability ||
        elements.cell.item?.unavailable?.message !== cell.item?.unavailable?.message
      ) {
        const replacement = this.#cell(cell);
        if (elements) elements.button.replaceWith(replacement.button);
        elements = replacement;
        this.#cells.set(cell.key, elements);
      }
      if (this.#window.children[index] !== elements.button)
        this.#window.insertBefore(elements.button, this.#window.children[index] ?? null);
      const shift = placements[index]?.shift ?? 0;
      elements.button.style.transform = shift ? `translateX(${shift}px)` : '';
      rendered.push(elements);
    }
    const signature = JSON.stringify(
      window.cells.map((cell) => [cell.key, cell.item?.id, cell.preview]),
    );
    if (force || signature !== this.#signature) {
      this.#signature = signature;
      this.options.visible?.(window.cells);
    }
    this.options.painter.paint(rendered, placements, bounds);
  }

  #bounds(): CanvasOverviewBounds {
    const { left, top, width, height } = this.element.getBoundingClientRect();
    return {
      left,
      top,
      width: this.element.clientWidth || width,
      height: this.element.clientHeight || height,
    };
  }

  /** Stop finite scroll/resize work and detach this grid's controls. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#frame?.();
    this.#frame = null;
    this.#resize?.disconnect();
    this.element.removeEventListener('scroll', this.#schedule);
    this.options.painter.clear();
    this.#cells.clear();
    this.element.remove();
  }

  /** Coalesce a scroll/resize burst into one layout and paint pass, with no idle work. */
  readonly #schedule = (): void => {
    if (this.#frame || !this.#active || this.#disposed) return;
    this.#frame = this.options.frames.request(() => {
      this.#frame = null;
      this.render(false);
    });
  };

  /** Keep source descriptions accessible without placing captions over the batch images. */
  #cell(cell: CanvasOverviewCell): CanvasOverviewGridCell {
    const document = this.element.ownerDocument;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sc-output-overview-cell';
    button.setAttribute('aria-label', cell.label);
    const image = document.createElement('div');
    image.className = 'sc-output-overview-image';
    const status = document.createElement('span');
    status.className = 'sc-output-overview-cell-status';
    button.append(image, status);
    if (cell.item && cell.item.mediaKind !== 'image' && cell.item.mediaKind !== 'unsupported') {
      const badge = document.createElement('span');
      badge.className = 'sc-output-media-badge';
      badge.textContent =
        cell.item.mediaKind === 'model'
          ? '3D'
          : cell.item.mediaKind === 'video'
            ? 'Video'
            : 'Animation';
      button.append(badge);
    }
    button.addEventListener('click', () => this.options.select(cell));
    return { cell, button, image, status };
  }
}
