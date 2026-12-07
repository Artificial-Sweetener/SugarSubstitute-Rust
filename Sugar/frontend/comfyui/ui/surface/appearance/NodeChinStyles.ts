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
 * The chin of a node card: the button row under its body that Comfy draws for "Show advanced
 * inputs", "Enter subgraph" and any other footer action.
 *
 * Comfy tucks the chin 20 px up behind the node body and lets the opaque body cover that part.
 * Our card bodies are see-through, so a tucked chin would show through them. Here the body's inner
 * wrapper draws the one divider as its lower edge, rounded at both ends by the card's corner radius,
 * in every presentation (a compact masonry wrapper has no border of its own). The chin tucks up
 * only by that radius, and a mask keeps that strip to the two corners outside the curve, so the
 * chin's fill, hover and pressed colour meet the curved divider and never reach inside the body.
 * The visible height is Comfy's: 24 px, its label centred where Comfy places it.
 *
 * Every chin button is styled by these rules alone; a visual style changes only their tokens.
 */

import {
  COMFY_CARD_CHIN,
  COMFY_CARD_FIELDS,
  COMFY_CARD_FRAME_PATHS,
  comfyCardFramePart,
} from '../../core/ComfyNodeCardLandmarks.js';

/** A node card SugarCubes styles. */
const STYLED_CARD = '[data-sc-style-node]';
/** A chin button from the frame holder: inside the chin, or the chin itself on a newer host. */
const CHIN_BUTTONS = [`${COMFY_CARD_CHIN} > button`, `${COMFY_CARD_FIELDS.innerWrapper} + button`];
/** Any chin button of a styled node card, with an optional state suffix. */
const chinButton = (state = ''): string =>
  CHIN_BUTTONS.map((button) => comfyCardFramePart(STYLED_CARD, button + state)).join(', ');
/** For each host form, `rest` (given that form's path to the frame) inside a card with a chin. */
const withChin = (rest: (path: string) => string, scope = ''): string =>
  COMFY_CARD_FRAME_PATHS.flatMap((path) =>
    CHIN_BUTTONS.map((button) => `${scope}${STYLED_CARD}:has(> ${path}${button})${rest(path)}`),
  ).join(', ');
/** The inner wrapper of a card with a chin, which draws the divider. */
const dividedFrame = (scope = ''): string =>
  withChin((path) => ` > ${path}${COMFY_CARD_FIELDS.innerWrapper}`, scope);
/** Comfy's visible chin height: its 44 px button less the 20 px tucked under the body. */
const CHIN_HEIGHT = 24;
/** The card's corner radius, which rounds the divider and sets how far the chin tucks up. */
const RADIUS = 'var(--sc-node-card-radius)';
/** The chin's corner tiles: whole outside the divider's curve, empty inside it. */
const outsideCurve = (centre: string): string =>
  `radial-gradient(circle at ${centre}, transparent calc(${RADIUS} - .5px), #000 ${RADIUS})`;

/** Geometry, fill and states of every chin button. */
export function nodeChinCss(): string {
  return `
    ${comfyCardFramePart(STYLED_CARD, COMFY_CARD_CHIN)} { margin-top:calc(0px - ${RADIUS}) !important; z-index:auto; }
    ${chinButton()} {
      box-sizing:border-box;
      height:calc(${String(CHIN_HEIGHT)}px + ${RADIUS}); min-height:calc(${String(CHIN_HEIGHT)}px + ${RADIUS});
      padding-top:calc(${String(CHIN_HEIGHT / 2)}px + ${RADIUS}); padding-bottom:${String(CHIN_HEIGHT / 2)}px;
      border:0; border-radius:0 0 ${RADIUS} ${RADIUS};
      background-color:var(--sc-card-fill);
      mask:linear-gradient(#000,#000) 0 100% / 100% calc(100% - ${RADIUS}) no-repeat,
        ${outsideCurve('100% 0')} 0 0 / ${RADIUS} ${RADIUS} no-repeat,
        ${outsideCurve('0 0')} 100% 0 / ${RADIUS} ${RADIUS} no-repeat;
      font-family:var(--sc-font-family); cursor:pointer;
      transition:background-color var(--sc-motion-fast) var(--sc-motion-ease);
    }
    ${chinButton(':is(:hover,:focus-visible)')} { background-color:var(--sc-chin-hover, var(--sc-surface-hover)); }
    ${chinButton(':active')} { background-color:var(--sc-chin-pressed, var(--sc-surface-pressed)); }
    ${dividedFrame()} {
      border-bottom:1px solid var(--sc-row-stroke);
      border-bottom-left-radius:${RADIUS}; border-bottom-right-radius:${RADIUS};
    }
    /* A compact masonry card's wrapper draws no border, but the divider stays. */
    ${dividedFrame('html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card ')} {
      border-bottom:1px solid var(--sc-row-stroke) !important;
    }
    ${withChin(() => ` ${COMFY_CARD_FIELDS.body}`)} {
      border-radius:0 0 calc(${RADIUS} - 1px) calc(${RADIUS} - 1px);
    }
    ${withChin(() => ` ${COMFY_CARD_FIELDS.body}:has(> [data-sc-style-fields])`)} { padding-bottom:0; }
    @media (prefers-reduced-motion:reduce) { ${chinButton()} { transition:none; } }
  `;
}
