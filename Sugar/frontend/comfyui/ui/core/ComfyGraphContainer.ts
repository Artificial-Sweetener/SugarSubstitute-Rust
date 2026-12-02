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
/** Resolve the native graph container while preserving its independent ID and pointer-layer class. */
const graphContainerId = 'graph-canvas-container';

/** Identify the native container by document ID, ID selector or pointer-layer class. */
export const COMFY_GRAPH_CONTAINER = Object.freeze({
  id: graphContainerId,
  byId: `#${graphContainerId}`,
  byClass: '.graph-canvas-container',
} as const);

/** The drawing surface inside the graph container, distinct from its chrome and pointer layers. */
export const COMFY_GRAPH_CANVAS = '#graph-canvas';

/** Find the native container in the calling document. */
export function findComfyGraphContainer(document: Document): HTMLElement | null {
  return document.getElementById(COMFY_GRAPH_CONTAINER.id);
}

/** Return the closest ID-matched container in this element's tree, including the element itself. */
export function closestComfyGraphContainer(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>(COMFY_GRAPH_CONTAINER.byId);
}

/** The mounted PrimeVue panel containing graph toolbar and layout slots. */
export const COMFY_SPLITTER_PANEL = '.p-splitterpanel';

/** Splitter landmarks shared by graph, toolbar, dock and frame styles. */
export const comfySplitter = Object.freeze({
  root: '.p-splitter',
  // PrimeVue's gutter before Comfy 1.57; the resize handle of Comfy's own splitter from then on.
  gutter: ':is(.p-splitter-gutter,[data-panel-resize-handle-id])',
  overlay: '.splitter-overlay',
  bottomOverlay: '.splitter-overlay-bottom',
});
