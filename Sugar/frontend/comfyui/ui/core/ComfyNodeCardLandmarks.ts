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
/** Identify a native Comfy Vue node card within the caller's renderer and search root. */
export const COMFY_NODE_CARD = '.lg-node';
/** Native observer attribute for the canonical graph node. */
export const COMFY_NODE_ID_ATTRIBUTE = 'data-node-id';
/** Select an element carrying a native graph node identity. */
export const COMFY_NODE_ID_SELECTOR = `[${COMFY_NODE_ID_ATTRIBUTE}]`;
/** Native resize observer key for the node’s widget grid. */
export const COMFY_WIDGET_GRID_ID_ATTRIBUTE = 'data-widgets-grid-node-id';
/** Select mounted widget grids whose native identities may need suspension. */
export const COMFY_WIDGET_GRID_ID_SELECTOR = `[${COMFY_WIDGET_GRID_ID_ATTRIBUTE}]`;
/** Native header class used for title interaction and toolbar placement. */
export const COMFY_NODE_HEADER_CLASS = '.lg-node-header';

/** Read the live identity exposed by the native card's DOM dataset. */
export function comfyCardNodeId(element: HTMLElement): string | undefined {
  return element.dataset.nodeId;
}

/** Return the nearest identified element's exact attribute, including an empty value. */
export function closestComfyNodeIdAttribute(element: Element): string | null | undefined {
  return element.closest(COMFY_NODE_ID_SELECTOR)?.getAttribute(COMFY_NODE_ID_ATTRIBUTE);
}

/** Require Comfy's mounted node identity when resolving a live card to a graph node. */
export const COMFY_IDENTIFIED_NODE_CARD = `${COMFY_NODE_CARD}${COMFY_NODE_ID_SELECTOR}`;

/** Identify a native Nodes 2 header in both interaction and appearance rules. */
export const COMFY_NODE_HEADER = '[data-testid^="node-header-"]';
/** Address the title inside the current native header. */
export const COMFY_NODE_TITLE = '[data-testid="node-title"]';

const innerWrapper = 'node-inner-wrapper';

/** Match the native card body, inner border and field labels within each consumer's own root. */
export const COMFY_CARD_FIELDS = Object.freeze({
  label: '[data-testid="widget-layout-field-label"]',
  list: '[data-testid="node-widgets"]',
  row: '[data-testid="node-widget"]',
  body: '[data-testid^="node-body-"]',
  innerWrapper: `[data-testid="${innerWrapper}"]`,
  innerWrapperPrefix: `[data-testid^="${innerWrapper}"]`,
} as const);

/** Locate native card actions within the header, footer or projected card chosen by the caller. */
export const COMFY_CARD_ACTIONS = Object.freeze({
  collapse: '[data-testid="node-collapse-button"]',
  advancedInputs: '[data-testid="advanced-inputs-button"]',
  enterSubgraph: '[data-testid="subgraph-enter-button"]',
} as const);

const HEADER_ID_PREFIX = 'node-header-';

/** Format a native header identity using the ID representation chosen by its caller. */
export function comfyNodeHeaderTestId(id: string): string {
  return HEADER_ID_PREFIX + id;
}

/** Return the enclosing native header's node ID, including the empty suffix. */
export function closestComfyHeaderNodeId(element: Element): string | undefined {
  return element
    .closest<HTMLElement>(COMFY_NODE_HEADER)
    ?.dataset.testid?.slice(HEADER_ID_PREFIX.length);
}

/** Match the exact native ID within a card even when a projected child header comes first. */
export function findComfyNodeHeader(
  root: HTMLElement,
  id = comfyCardNodeId(root) ?? '',
): HTMLElement | null {
  const expected = comfyNodeHeaderTestId(id);
  for (const header of root.querySelectorAll<HTMLElement>(COMFY_NODE_HEADER)) {
    if (header.getAttribute('data-testid') === expected) return header;
  }
  return null;
}

/** Native widget wrapper shared by prompt labels and Cube socket-row styling. */
export const COMFY_NODE_WIDGET = '.lg-node-widget';

/** The native widget control used to open the seed mode menu. */
export const COMFY_VALUE_CONTROL = '[data-testid="value-control"]';

/** Native card outline shared by graph and masonry appearance rules. */
export const COMFY_NODE_OUTLINE = '[data-testid="node-state-outline-overlay"]';

/**
 * The classes that draw a selected card's outline, on the card and on its state overlay: named
 * for the node outline token before Comfy 1.58, for the foreground token from then on.
 */
export const COMFY_NODE_SELECTED_OUTLINE = Object.freeze({
  card: ':is(.outline-node-component-outline,.outline-foreground)',
  overlay: ':is(.border-node-component-outline,.border-foreground)',
});
