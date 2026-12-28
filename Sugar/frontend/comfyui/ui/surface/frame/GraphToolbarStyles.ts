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
 * In the SugarSubstitute frame, ComfyUI's graph toolbar (select mode, fit, zoom, minimap, links)
 * mirrors the output canvas tab bar across the divider: the same 40 px height from 4 px padding
 * around 30 px controls, the same 8 px corners, border, surface and shadow, and the same 8 px inset
 * from its outer edge and from the graph's bottom (`.sc-output-tabstrip`). The toolbar over a
 * selected node takes the same border and corners, flat on the graph. Outside the frame both are
 * left exactly as ComfyUI draws them.
 */

import { COMFY_GRAPH_CANVAS_PANEL } from '../../core/ComfyGraphChromeLayer.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { COMFY_MINIMAP, COMFY_SELECTION_TOOLBOX } from '../../core/ComfyToolbarLandmarks.js';

/** The tab bar's geometry the graph toolbar mirrors; a contract test pins it to the tab bar. */
export const GRAPH_TOOLBAR_MIRROR = { inset: 8, padding: 4, control: 30, radius: 8 } as const;

/**
 * ComfyUI's minimap states its own width (its 250 px drawing plus padding and border) and draws to
 * that width, so the toolbar beneath it takes the minimap's width and the two share one right edge,
 * corner, border, surface and shadow.
 */
export const GRAPH_MINIMAP_WIDTH = 253;
/** The gap between the toolbar's top and the minimap's bottom. */
export const GRAPH_MINIMAP_GAP = 6;

const MINIMAP = `:root[data-sc-substitute-frame] ${COMFY_GRAPH_CANVAS_PANEL} > ${COMFY_MINIMAP}`;

const TOOLBAR_LAYER = `:root[data-sc-substitute-frame] ${COMFY_GRAPH_CANVAS_PANEL} > .pointer-events-auto`;
// PrimeVue's button group sits directly in the pointer layer; Comfy's own toolbar, from 1.57, sits
// in a bottom row the host positions.
const TOOLBAR_ROW = `${TOOLBAR_LAYER} > :has(> [role="toolbar"])`;
/** The toolbar in either form, with `part` appended to each. */
const toolbar = (part = ''): string =>
  `${TOOLBAR_LAYER} > [role="toolbar"][data-pc-name="buttongroup"]${part}, ${TOOLBAR_LAYER} > * > [role="toolbar"]${part}`;

/** Restyle ComfyUI's graph toolbar only under the SugarSubstitute frame. */
export const graphToolbarCss = (() => {
  const { inset, padding, control, radius } = GRAPH_TOOLBAR_MIRROR;
  return `
  ${toolbar()} {
    right:${String(inset)}px; bottom:${String(inset)}px;
    height:${String(control + 2 * padding + 2)}px; padding:${String(padding)}px; gap:4px; box-sizing:border-box;
    align-items:center; border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545); border-radius:${String(radius)}px;
    background:var(--sugarcubes-card-surface,var(${comfyStyleProperty.menuBackground},#202020)); box-shadow:0 2px 8px #0003; }
  ${toolbar(' button')} { height:${String(control)}px; min-height:${String(control)}px; border-radius:5px; }
  ${toolbar()} { width:${String(GRAPH_MINIMAP_WIDTH)}px; justify-content:space-between; }
  ${TOOLBAR_ROW} { left:auto; right:${String(inset)}px; bottom:${String(inset)}px; }
  ${MINIMAP} {
    right:${String(inset)}px; bottom:${String(inset + control + 2 * padding + 2 + GRAPH_MINIMAP_GAP)}px; }
  ${MINIMAP} > .litegraph-minimap { box-sizing:border-box; border-radius:${String(radius)}px !important;
    border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545) !important;
    background:var(--sugarcubes-card-surface,var(${comfyStyleProperty.menuBackground},#202020)); box-shadow:0 2px 8px #0003; }
  :root[data-sc-substitute-frame] ${COMFY_SELECTION_TOOLBOX} {
    border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545); border-radius:${String(radius)}px; box-shadow:none; }`;
})();
