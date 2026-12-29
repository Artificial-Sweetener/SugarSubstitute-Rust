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
 * Let a themed card's growing rows share the height the card really has left.
 *
 * From frontend 1.61 Comfy gives a row that grows with its node, such as a prompt, a height in
 * pixels, worked out from the sizes of its own header, sockets and fields. A SugarCubes style
 * draws those at other sizes, so the stated heights no longer fit and would push the card past
 * its node. A row the user dragged to a height of its own keeps exactly that height.
 */

import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';

/** State on a row whose height Comfy states. */
export const GROWING_ROW = 'data-sc-style-grows';
/** State on a field list holding such a row: the list fills the card so its rows can share it. */
export const GROWING_LIST = 'data-sc-style-growing';
/** The height Comfy states for the row, as its share of the height that is left. */
export const GROWING_ROW_SHARE = '--sc-row-share';

/** One row, and the height its user gave it, read again whenever the row's height changes. */
export interface GrowingRow {
  readonly element: HTMLElement;
  userHeight(): number | null;
}

/** Own the marks of growing rows and follow the heights Comfy states for them. */
export class NativeGrowingRows {
  readonly #rows = new Map<HTMLElement, GrowingRow>();
  readonly #lists = new Map<HTMLElement, HostSurfaceObserver>();

  /** Follow the rows of one card's field list, reading each through its present field. */
  follow(list: HTMLElement, rows: Iterable<GrowingRow>): void {
    if (!this.#lists.has(list)) this.#lists.set(list, this.#observe(list));
    for (const row of rows) {
      this.#rows.set(row.element, row);
      share(row);
    }
  }

  /** Forget lists and rows whose cards were retired. */
  prune(): void {
    for (const row of this.#rows.keys()) if (!row.isConnected) this.#rows.delete(row);
    for (const [list, observer] of this.#lists) {
      if (list.isConnected) continue;
      observer.disconnect();
      this.#lists.delete(list);
    }
  }

  /** Give every row back the height Comfy states when themed presentation ends. */
  clear(): void {
    for (const observer of this.#lists.values()) observer.disconnect();
    this.#lists.clear();
    for (const row of this.#rows.keys()) release(row);
    this.#rows.clear();
  }

  /** Comfy states a height as the row's own style; the card's fields arrive through `follow`. */
  #observe(list: HTMLElement): HostSurfaceObserver {
    return new HostSurfaceObserver(
      list,
      `[${GROWING_ROW}]`,
      (changes) => {
        for (const { element } of changes) {
          const row = this.#rows.get(element);
          if (row) share(row);
        }
      },
      {
        attributes: ['style'],
        attributeSurface: (target) =>
          target instanceof HTMLElement && this.#rows.has(target) ? target : null,
      },
    );
  }
}

/** State one row's share from its present height, unless it has none or its user chose it. */
function share({ element: row, userHeight }: GrowingRow): void {
  const height = Number.parseFloat(row.style.height);
  if (!(height > 0) || userHeight() !== null) return release(row);
  const value = String(height);
  if (row.style.getPropertyValue(GROWING_ROW_SHARE) !== value)
    row.style.setProperty(GROWING_ROW_SHARE, value);
  if (row.hasAttribute(GROWING_ROW)) return;
  row.setAttribute(GROWING_ROW, '');
  row.parentElement?.setAttribute(GROWING_LIST, '');
}

function release(row: HTMLElement): void {
  if (!row.hasAttribute(GROWING_ROW)) return;
  row.removeAttribute(GROWING_ROW);
  row.style.removeProperty(GROWING_ROW_SHARE);
  const list = row.parentElement;
  if (!list || Array.from(list.children).some((other) => other.hasAttribute(GROWING_ROW))) return;
  list.removeAttribute(GROWING_LIST);
}
