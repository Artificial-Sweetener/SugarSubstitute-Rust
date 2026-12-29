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
 * Lay out a themed card's field rows as the workspace shows them, on the graph as in the
 * workspace: the caption at the row's start and the value at its own size against the row's end.
 */
import { COMFY_CARD_FIELDS, COMFY_NODE_CARD } from '../../core/ComfyNodeCardLandmarks.js';
import { FIELD_SOCKET_INSET, nativeFieldLayoutCss } from './NativeFieldLayoutStyles.js';
import { GROWING_LIST, GROWING_ROW, GROWING_ROW_SHARE } from './NativeGrowingRows.js';

/** A card projected into the workspace. */
const WORKSPACE_CARD = '.sugarcubes-cube-face__node-card';

/**
 * Where a themed card's fields are laid out: a workspace card, or a card's field list on the
 * graph. It weighs one class, so a theme's own field rules weigh the same on either surface.
 */
export const CARD_FIELD_SCOPE = `:is(${WORKSPACE_CARD}, [data-sc-style-fields])`;

/**
 * A field row of a card's field list in the workspace or on the graph. A widget a theme mounts
 * outside the list, such as an override toolbar's, is not one. Both forms weigh the same.
 */
const ROW_FORMS = `${WORKSPACE_CARD} [data-sc-style-row], [data-sc-style-fields] > [data-sc-style-row]`;
const ROW = `:is(${ROW_FORMS})`;

/** A choice that fills a field's value: it lies in the value's own cell, not in the row's columns. */
const VALUE_CHOICE = '[data-sc-choice-inline]';

/** A row that is itself its field's layout, holding its socket, caption and value. */
const LAYOUT_ROW = `${ROW}[data-sc-style-layout]`;

/**
 * The field lists and rows of a card on the graph, which keep their input sockets at its edge.
 * A Cube on the graph is itself such a card, and the cards on its face are workspace cards.
 */
const GRAPH_FIELDS = `${COMFY_NODE_CARD} [data-sc-style-fields]:not(${WORKSPACE_CARD} *)`;
const GRAPH_ROW = `${GRAPH_FIELDS} > [data-sc-style-row]`;

/** A text box's row, and the host's own grid inside it on a host that puts one there. */
const TEXT_ROW = '[data-sc-style-row][data-sc-style-kind="multiline"]';
const NESTED_FIELD = `> ${COMFY_CARD_FIELDS.row}`;

/** The least height a field takes in its row, inside the row's padding. */
const FIELD_MIN_HEIGHT = '33px';
/** The width of a row's socket column on the graph, where the card's edge holds the socket. */
const GRAPH_SOCKET_COLUMN = '30px';
/** The width of a row's socket column in the workspace, beside the row's own inset. */
const WORKSPACE_SOCKET_COLUMN = '20px';

/**
 * Give each field row its socket column, then its caption and value, with the value at its own
 * width against the row's end rather than stretched across the card. A host that lays a row
 * out as a grid of its own, nested or as the row itself, gets the same columns.
 */
export function nativeFieldRowCss(): string {
  return `
    ${ROW} {
      display:grid; grid-template-columns:${WORKSPACE_SOCKET_COLUMN} minmax(0,1fr);
      min-width:0; margin-right:0; padding-left:10px; padding-right:30px;
      font-family:var(--sc-font-family); font-size:12px; gap:0;
    }
    ${ROW}[data-sc-style-kind="multiline"] { padding-right:10px; }
    /* A workspace card shows no sockets, so its text boxes take the whole row. The workspace
       sizes a text box by its text, not by the height the host states for its node. */
    ${WORKSPACE_CARD} ${TEXT_ROW} { display:block; height:auto !important; }
    ${WORKSPACE_CARD} ${TEXT_ROW} ${NESTED_FIELD} { display:block; }
    ${WORKSPACE_CARD} ${TEXT_ROW} > :first-child:not(${COMFY_CARD_FIELDS.row}),
    ${WORKSPACE_CARD} ${TEXT_ROW} ${NESTED_FIELD} > :first-child { display:none; }
    ${ROW} > [data-sc-style-control], ${ROW} [data-sc-style-layout]:where(:not([data-sc-style-row], ${VALUE_CHOICE})) {
      min-width:0; width:100%; height:auto; min-height:${FIELD_MIN_HEIGHT};
      grid-column:2;
    }
    /* A host that wraps the layout in a grid of its own puts the wrapper beside the socket. */
    :where(${ROW_FORMS}) :not([data-sc-style-row]):has(> [data-sc-style-layout]:not(${VALUE_CHOICE})) {
      display:block; grid-column:2 / -1; grid-row:1; min-width:0;
    }
    /* Such a host wraps a text box twice; the box itself takes the wrapper's place. */
    ${ROW}[data-sc-style-kind="multiline"] ${NESTED_FIELD} > :has(> [data-sc-style-control]) { display:contents; }
    ${ROW}[data-sc-style-kind="multiline"] ${NESTED_FIELD} > * > [data-sc-style-control] { grid-column:2 / -1; }
    /* A row that is its own layout holds the field's height in its socket column, inside the
       row's padding, as the layout inside a row holds it elsewhere. */
    ${LAYOUT_ROW} { ${FIELD_SOCKET_INSET}:${WORKSPACE_SOCKET_COLUMN}; }
    ${LAYOUT_ROW} > :first-child:not([data-sc-style-caption], [data-sc-field-caption], [data-sc-style-value]) {
      flex:0 0 ${WORKSPACE_SOCKET_COLUMN}; min-height:${FIELD_MIN_HEIGHT};
    }
    ${nativeFieldLayoutCss(CARD_FIELD_SCOPE)}
    ${ROW} [data-sc-style-control] input,
    ${ROW} [data-sc-style-control] textarea,
    ${ROW} [data-sc-style-control] button {
      font-family:var(--sc-font-family); font-size:12px;
    }
    ${ROW}[data-sc-style-kind="multiline"] [data-sc-style-control] textarea {
      border:var(--sc-field-border-width) solid var(--sc-control-stroke); border-bottom-color:var(--sc-control-bottom-stroke);
      border-radius:var(--sc-field-radius);
      min-height:33px; padding:6px 8px; line-height:19px;
    }
    ${ROW}[data-sc-style-kind="multiline"] [data-sc-style-control] > :first-child { display:none; }
    /* A host may state a least height on the box itself, for its own larger one. */
    ${ROW}[data-sc-style-kind="multiline"] [data-sc-style-control] { min-height:${FIELD_MIN_HEIGHT} !important; }
    ${GRAPH_FIELDS} { grid-template-columns:minmax(0,1fr); padding-right:0; }
    ${GRAPH_ROW} {
      grid-template-columns:${GRAPH_SOCKET_COLUMN} minmax(0,1fr); padding-left:0;
    }
    /* A row whose height the host states in pixels takes its share of the space left instead. */
    ${GRAPH_FIELDS}[${GROWING_LIST}] { display:flex; flex-direction:column; flex:1 1 auto; }
    ${GRAPH_FIELDS} > [${GROWING_ROW}] {
      flex:var(${GROWING_ROW_SHARE}) 1 0% !important; height:auto !important;
    }
    ${GRAPH_ROW}[data-sc-style-layout] { ${FIELD_SOCKET_INSET}:${GRAPH_SOCKET_COLUMN}; }
    ${GRAPH_ROW}[data-sc-style-layout] > :first-child:not([data-sc-style-caption], [data-sc-field-caption], [data-sc-style-value]) {
      flex-basis:${GRAPH_SOCKET_COLUMN};
    }
  `;
}
