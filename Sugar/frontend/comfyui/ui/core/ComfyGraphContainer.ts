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

/** Native workspace grid that directly contains the graph and frame extension slots. */
export const COMFY_WORKSPACE_GRID = '.comfyui-body';

/** Identify the native container by document ID, ID selector or pointer-layer class. */
export const COMFY_GRAPH_CONTAINER = Object.freeze({
  id: graphContainerId,
  byId: `#${graphContainerId}`,
  byClass: '.graph-canvas-container',
} as const);

/** The drawing surface inside the graph container, distinct from its chrome and pointer layers. */
export const COMFY_GRAPH_CANVAS = '#graph-canvas';

/**
 * The drawing surface in place: a direct child of the container, or of the drawing layer newer
 * frontends wrap it in beside the chrome layer.
 */
export const COMFY_GRAPH_VIEWPORT = [
  `${COMFY_GRAPH_CONTAINER.byId} > ${COMFY_GRAPH_CANVAS}`,
  `${COMFY_GRAPH_CONTAINER.byId} > * > ${COMFY_GRAPH_CANVAS}`,
].join(',');

/**
 * Select the layers matching `layer` that sit beside the drawing surface: in the container itself,
 * or in the drawing layer newer frontends wrap the canvas in. Comfy's DOM-widget layer and
 * SugarCubes' Cube face widgets are such layers.
 *
 * Every `:has()` stays on the selected layer: a `:has()` on the container makes the browser restyle
 * everything the container holds whenever one of its children changes, and on frontends that keep
 * the canvas in the container that is the whole workspace chrome.
 */
export function besideGraphCanvas(layer: string): string {
  const beside = `:is(${COMFY_GRAPH_CANVAS} ~ *, :has(~ ${COMFY_GRAPH_CANVAS}))`;
  return [
    `${COMFY_GRAPH_CONTAINER.byId} > ${layer}${beside}`,
    `${COMFY_GRAPH_CONTAINER.byId} > * > ${layer}${beside}`,
  ].join(',');
}

/**
 * Comfy's Nodes 1.0 DOM-widget layer: the element beside the graph canvas that holds each
 * `.dom-widget`. The widgets are fixed in the window, so only this layer can clip them.
 */
export const COMFY_GRAPH_DOM_WIDGET_LAYER = besideGraphCanvas(':has(> .dom-widget)');

/** The drawing surface of the container `root`, in either placement. */
export function graphCanvasOf(root: Element): HTMLCanvasElement | null {
  return root.querySelector<HTMLCanvasElement>(
    `:scope > ${COMFY_GRAPH_CANVAS}, :scope > * > ${COMFY_GRAPH_CANVAS}`,
  );
}

/** Find the native container in the calling document. */
export function findComfyGraphContainer(document: Document): HTMLElement | null {
  return document.getElementById(COMFY_GRAPH_CONTAINER.id);
}

/** Return the closest ID-matched container in this element's tree, including the element itself. */
export function closestComfyGraphContainer(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>(COMFY_GRAPH_CONTAINER.byId);
}

const PRIME_SPLITTER_PANEL = '.p-splitterpanel';
const REKA_SPLITTER_PANEL = '[data-panel]';
/**
 * The mounted layout panel containing graph toolbar and layout slots: PrimeVue's splitter panel
 * before Comfy 1.57, a panel of Comfy's own Reka splitter from then on.
 */
export const COMFY_SPLITTER_PANEL = `:is(${PRIME_SPLITTER_PANEL},${REKA_SPLITTER_PANEL})`;

/** Splitter landmarks shared by graph, toolbar, dock and frame styles, in both splitter forms. */
export const comfySplitter = Object.freeze({
  root: ':is(.p-splitter,[data-panel-group])',
  gutter: ':is(.p-splitter-gutter,[data-panel-resize-handle-id])',
  // A class only an older host's outer splitter carried; the frame hides that splitter's gutters.
  overlay: '.splitter-overlay',
  // The vertical splitter holding the graph panel above the bottom panel.
  bottomOverlay: ':is(.splitter-overlay-bottom,[data-testid="graph-canvas-gutter"])',
  // Appended to `overlay` to leave that vertical splitter out.
  exceptBottomOverlay: ':not(.splitter-overlay-bottom):not([data-testid="graph-canvas-gutter"])',
});
