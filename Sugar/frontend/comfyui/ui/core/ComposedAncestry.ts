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
/** Walk the boxes that lay out an element, through slots and shadow hosts. */

const MAX_ANCESTORS = 128;

/** The element and every composed ancestor, innermost first, with the shadow roots crossed. */
export interface ComposedAncestry {
  readonly elements: readonly Element[];
  readonly roots: readonly ShadowRoot[];
}

/** Follow composed ancestry so a shadow host cannot conceal an ancestor that moves or clips. */
export function composedAncestry(element: Element): ComposedAncestry | null {
  const ancestors: Element[] = [];
  const roots: ShadowRoot[] = [];
  let current: Element | null = element;
  while (current) {
    if (ancestors.length === MAX_ANCESTORS) return null;
    ancestors.push(current);
    if (current.assignedSlot) {
      current = current.assignedSlot;
      continue;
    }
    if (current.parentElement) {
      current = current.parentElement;
      continue;
    }
    const root = current.getRootNode();
    const Shadow: typeof ShadowRoot | undefined = current.ownerDocument.defaultView?.ShadowRoot;
    if (Shadow && root instanceof Shadow) {
      roots.push(root);
      current = root.host;
    } else current = null;
  }
  return { elements: ancestors, roots };
}
