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
/** Answer a right-click on a card for the Cube that shows it. */
import { comfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import { comfyWidgetElement } from '../graph/ComfyWidgetPresentation.js';
import { containMenuGesture, menuSurface } from '../menus/MenuDispatcher.js';
import type { ComfyNode } from '../types/graph.js';

/**
 * Comfy looks for a card's node in the graph on screen. The node of a Cube's card is inside the
 * Cube, so Comfy finds none and opens the menu of whatever happens to be selected. The card answers
 * in its place, after its title, its text fields and the widgets node packs draw themselves.
 */
export class NativeCardMenu {
  readonly #open: (event: MouseEvent) => void;
  readonly #release: () => void;
  readonly #widgets = new Map<HTMLElement, () => void>();

  /** Own the right-clicks of one mounted card until it is disposed. */
  constructor(target: HTMLElement, open: (event: MouseEvent) => void) {
    this.#open = (event) => {
      event.preventDefault();
      open(event);
    };
    this.#release = menuSurface(target, this.#open);
  }

  /** Let the elements node packs supply for these nodes answer before the card does. */
  reconcile(nodes: readonly ComfyNode[]): void {
    const supplied = new Set(
      nodes.flatMap((node) =>
        (comfyNodeWidgets(node) ?? []).flatMap((widget) => {
          const element = comfyWidgetElement(widget);
          return element instanceof HTMLElement ? [element] : [];
        }),
      ),
    );
    for (const [element, release] of this.#widgets) {
      if (supplied.has(element)) continue;
      release();
      this.#widgets.delete(element);
    }
    for (const element of supplied)
      if (!this.#widgets.has(element))
        this.#widgets.set(element, containMenuGesture(element, this.#open));
  }

  /** Give the card's right-clicks back when it leaves. */
  dispose(): void {
    this.#release();
    for (const release of this.#widgets.values()) release();
    this.#widgets.clear();
  }
}
