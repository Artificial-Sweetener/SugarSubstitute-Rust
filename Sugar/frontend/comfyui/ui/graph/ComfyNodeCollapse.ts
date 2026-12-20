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
/** Own native collapse methods on projected and presentation-only nodes. */
import type { ComfyNode } from '../types/graph.js';

/** Keep the installed method identity so a pending gesture can check it before invoking it. */
export function comfyNodeCollapse(node: ComfyNode): ComfyNode['collapse'] {
  return node.collapsible === false ? undefined : node.collapse;
}

/** Keep a newly constructed presentation node expanded throughout its native lifetime. */
export function preventComfyNodeCollapse(node: ComfyNode): void {
  Object.defineProperty(node, 'collapsible', { value: false, configurable: true });
  node.collapse = preventCollapse;
}

function preventCollapse(): void {}
