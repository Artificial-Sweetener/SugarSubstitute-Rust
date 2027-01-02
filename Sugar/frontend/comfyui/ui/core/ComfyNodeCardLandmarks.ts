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
/** Native content inside a card, shared by media replacement and masonry visibility. */
export const COMFY_NODE_CONTENT = '.lg-node-content';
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
/** The editable text wrapper inside the current native title, which carries its weight. */
export const COMFY_NODE_TITLE_LABEL = `${COMFY_NODE_TITLE} .editable-text`;
/**
 * The resting title text: a span inside the editable text wrapper, or the editable text span
 * itself on a host that renders no wrapper. The input shown while editing is neither.
 */
export const COMFY_NODE_TITLE_TEXT = `${COMFY_NODE_TITLE} :is(.editable-text > span, span.editable-text)`;

const innerWrapper = 'node-inner-wrapper';

/** Match the native card body, inner border and field labels within each consumer's own root. */
export const COMFY_CARD_FIELDS = Object.freeze({
  label: '[data-testid="widget-layout-field-label"]',
  /** A label Comfy renders inside the field's own frame, beside its value. */
  inlineLabel: '[data-part="widget-label"]',
  /** The value Comfy renders beside an inline label, inside the same frame. */
  inlineValue: '[data-part="widget-value"]',
  list: '[data-testid="node-widgets"]',
  /** A field list holding a field that grows to fill the card. */
  expandingList: '[data-expands="true"]',
  row: '[data-testid="node-widget"]',
  /** Graph-only drag affordance whose handler requires a canonical node identity. */
  regionHandle: '[data-testid="growable-region-handle"]',
  body: '[data-testid^="node-body-"]',
  innerWrapper: `[data-testid="${innerWrapper}"]`,
  innerWrapperPrefix: `[data-testid^="${innerWrapper}"]`,
} as const);

/** The layer a newer host wraps a card's frame, chin and resize handles in. */
export const COMFY_CARD_FRAME_LAYER = `:has(> ${COMFY_CARD_FIELDS.innerWrapper})`;

/**
 * The steps from a card to the element holding its frame and chin as direct children: none, or
 * the frame layer a newer host puts between them, the only child of a card that holds a frame.
 * Each step stays a plain compound so it also reads inside `:has()`.
 */
export const COMFY_CARD_FRAME_PATHS = Object.freeze(['', '* > '] as const);

/**
 * A card's chin: the element right after its frame. It holds the card's footer actions, or is
 * itself the one footer action on a newer host.
 */
export const COMFY_CARD_CHIN = `${COMFY_CARD_FIELDS.innerWrapper} + *`;

/** A chin's buttons from the frame holder: inside the chin, or the chin itself on a newer host. */
export const COMFY_CARD_CHIN_BUTTONS = Object.freeze([
  `${COMFY_CARD_CHIN} > button`,
  `${COMFY_CARD_FIELDS.innerWrapper} + button`,
] as const);

/** The chin holding or forming one footer action, never a frame layer around the whole card. */
export function comfyCardChinOf(action: Element): HTMLElement | null {
  return action.closest<HTMLElement>(COMFY_CARD_CHIN);
}

/** Select `part` beside the frame and chin of the cards `card` selects, in every host form. */
export function comfyCardFramePart(card: string, part: string): string {
  return COMFY_CARD_FRAME_PATHS.map((path) => `${card} > ${path}${part}`).join(', ');
}

/** Whether a card draws a chin button of its own, not one of a card nested in it. */
export function hasComfyCardChin(card: HTMLElement): boolean {
  return COMFY_CARD_CHIN_BUTTONS.some((button) =>
    [...card.querySelectorAll(button)].some((element) => element.closest(COMFY_NODE_CARD) === card),
  );
}

/** A number field whose own frame holds its label, steppers and value. */
export const COMFY_NUMBER_FIELD = '[data-part="widget-number"]';

/** A field's own step button, beside a number's value or a choice's options. */
export const COMFY_FIELD_STEPPER = '[data-part="widget-stepper"]';

/** A corner resize handle of a native card, directly in the card or in its inner wrapper. */
export const COMFY_CARD_RESIZE_HANDLE = '[role="button"][data-corner]';

/** The resize handles that belong to `card` itself; a nested card's handles are its own. */
export function comfyCardResizeHandles(card: HTMLElement): HTMLElement[] {
  return [...card.querySelectorAll<HTMLElement>(COMFY_CARD_RESIZE_HANDLE)].filter(
    (handle) => handle.closest(COMFY_NODE_CARD) === card,
  );
}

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

/** The class that draws a running card's outline on its state overlay from Comfy 1.58 on. */
export const COMFY_NODE_RUNNING_OUTLINE = '.border-primary';

/** Recognize edits on native widgets and projected workflow cards, excluding transient searches. */
export function isWorkflowEditTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest(
      `${COMFY_NODE_CARD},.dom-widget,[data-cube-node-id],[data-masonry-card],[data-sc-prompt-editor]`,
    ) &&
    !target.closest('[role="listbox"],.sc-field-relation,.sc-model-popup')
  );
}
