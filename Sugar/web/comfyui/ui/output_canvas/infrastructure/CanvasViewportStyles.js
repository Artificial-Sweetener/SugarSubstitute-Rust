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
/** Style the shared viewport allocation independently of its pixel presenter. */
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
/**
 * Install the geometry and native transparency rules shared by output surfaces. The viewport sets
 * no cursor: a native host chooses every cursor over its canvas from the canvas's own interaction
 * state, and the browser canvas styles only its own viewport. The viewport never draws a focus
 * outline: it takes keyboard focus whenever the canvas is used, and a ring around the whole
 * canvas would mark it as highlighted.
 */
export function ensureCanvasViewportStyles(document) {
    if (document.getElementById('sugarcubes-output-viewport-styles'))
        return;
    const style = document.createElement('style');
    style.id = 'sugarcubes-output-viewport-styles';
    style.textContent = `
    .sc-output-viewport, .sc-output-overview-over-final {
      background:var(--sugarcubes-canvas-background,var(--sugarcubes-masonry-surface,var(${comfyStyleProperty.menuBackground},#202020))); }
    .sc-output-viewport { position:absolute; inset:0; overflow:hidden; touch-action:none; outline:none;
      overscroll-behavior:contain; user-select:none; }
    .sc-output-workspace-pane:has(.sc-output-viewport.sc-output-native),
    .sc-output-viewport.sc-output-native { background:transparent; }
  `;
    document.head.append(style);
}
