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
/** Read current and legacy native canvas selections at the time of use. */
import type { ComfyCanvas } from '../types/graph.js';

/** Selection storage supplied by the native graph canvas. */
export interface ComfyCanvasSelection<T = Set<unknown>> {
  readonly selectedItems: T;
}

/** Read the live collection at the point of use. Some host surfaces replace the set. */
export function comfySelectedItems<T>(canvas: ComfyCanvasSelection<T>): T;
/** Preserve an optional selection and the value type exposed by movement trackers. */
export function comfySelectedItems<T>(
  canvas: { readonly selectedItems?: T } | null | undefined,
): T | undefined;
/** Let installation guards validate a structurally unknown native canvas. */
export function comfySelectedItems(canvas: object): unknown;
/** Read the installed getter once, with its canvas as receiver. */
export function comfySelectedItems(canvas: object | null | undefined): unknown {
  const host = canvas as Partial<ComfyCanvasSelection<unknown>> | null | undefined;
  return host?.selectedItems;
}

/**
 * Give services that keep the selection for their lifetime a set that is always the current one.
 *
 * Before Comfy 1.57 the canvas keeps one mutable set. From 1.57 it derives a new set from its
 * selection store whenever the selection changes, so a set captured once goes stale; every read
 * and command here goes to the set the canvas holds at that moment.
 */
export function requireComfySelectionSet(canvas: object): Set<unknown> {
  const current = (): Set<unknown> => {
    const selection = comfySelectedItems(canvas);
    if (!(selection instanceof Set))
      throw new TypeError('LGraphCanvas.selectedItems is unavailable.');
    return selection;
  };
  return new Proxy(current(), {
    get: (_captured, key) => {
      const live = current();
      const value: unknown = Reflect.get(live, key, live);
      return typeof value === 'function'
        ? (...args: unknown[]): unknown => Reflect.apply(value, live, args)
        : value;
    },
  });
}

/** The canvas command hook also accepts historical iterable selection collections. */
export function iterableComfySelection(canvas: unknown): unknown[] {
  if (!canvas || typeof canvas !== 'object') return [];
  const items = comfySelectedItems(canvas);
  if (!items || typeof items !== 'object') return [];
  const iterator = Reflect.get(items, Symbol.iterator);
  return typeof iterator === 'function' ? Array.from(items as Iterable<unknown>) : [];
}

/** Read the canvas selection map exposed alongside the native selection set. */
export function legacyComfySelectedNodes(
  canvas: ComfyCanvas | null | undefined,
): ComfyCanvas['selected_nodes'] {
  return canvas?.selected_nodes;
}
