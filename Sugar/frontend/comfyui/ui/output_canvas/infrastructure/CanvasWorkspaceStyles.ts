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
/** Style output workspace regions while inheriting Fluent and Comfy appearance tokens. */

import { COMFY_SELECTION_TOOLBOX } from '../../core/ComfyToolbarLandmarks.js';
import {
  COMFY_GRAPH_CONTAINER,
  COMFY_GRAPH_DRAWING_LAYERS,
} from '../../core/ComfyGraphContainer.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { MASONRY_STACK_Z_INDEX } from '../../core/OverlayStacking.js';
import { GRAPH_LAYER_CLIP_PROPERTY } from './ComfyCanvasFrameAllocation.js';

/** Where the canvas pane's left edge sits in the window, published while the pane is shown. */
export const CANVAS_PANE_LEFT_PROPERTY = '--sc-output-pane-left';

/** Comfy's Nodes 1.0 DOM-widget layer, beside the graph canvas in either placement. */
const DOM_WIDGET_LAYER = COMFY_GRAPH_DRAWING_LAYERS.map(
  (layer) => `${layer} > :has(> .dom-widget)`,
).join(',');

/**
 * Install scoped allocation rules for owned regions and qualified native chrome.
 *
 * The owned frame is fixed in client space, so the graph root's clip never reaches the pane in the
 * reserved strip. Nodes 1.0 DOM widgets are fixed too, so their container applies the graph clip.
 */
export function ensureCanvasWorkspaceStyles(document: Document): void {
  if (document.getElementById('sugarcubes-output-workspace-styles')) return;
  const style = document.createElement('style');
  style.id = 'sugarcubes-output-workspace-styles';
  style.textContent = `
    .sc-output-canvas-toggle { display:inline-flex; align-items:center; justify-content:center; flex-shrink:0;
      width:32px; height:32px; padding:0; border:0; border-radius:6px; cursor:pointer;
      color:var(${comfyStyleProperty.foregroundColor},#ddd); background:var(${comfyStyleProperty.secondaryBackground},var(${comfyStyleProperty.menuBackground},#202020)); }
    .sc-output-canvas-toggle[hidden] { display:none !important; }
    .sc-output-canvas-toggle:hover { background:var(${comfyStyleProperty.secondaryBackgroundHover},#404040); }
    .sc-output-canvas-toggle:focus-visible { outline:2px solid var(${comfyStyleProperty.ring},currentColor); outline-offset:2px; }
    .sc-output-canvas-toggle:disabled { opacity:.5; cursor:default; }
    .sc-output-canvas-toggle span { width:20px; height:20px; background:currentColor; pointer-events:none;
      mask:var(--sc-output-icon) center / contain no-repeat; }
    .sc-output-workspace-frame { position:fixed; z-index:998; isolation:isolate; pointer-events:none; }
    ${DOM_WIDGET_LAYER} { clip-path:var(${GRAPH_LAYER_CLIP_PROPERTY},none); }
    /* ComfyUI centres a selected node's toolbar on ${comfyStyleProperty.tbX}. The canvas pane shows the native image
       through the page, so a toolbar reaching past the pane's edge is cut off there. */
    ${COMFY_GRAPH_CONTAINER.byId} ${COMFY_SELECTION_TOOLBOX} {
      clip-path:inset(0 max(0px,calc(var(${comfyStyleProperty.tbX},0px) + 50% - var(${CANVAS_PANE_LEFT_PROPERTY},100000px))) 0 0); }
    [data-sc-masonry-error][popover] {
      position:fixed; inset:min(96px, 15vh) 12px auto auto; margin:0;
      min-width:min(20rem, 90vw); max-width:min(30rem, 90vw); max-height:80vh; overflow:auto;
    }
    .sc-output-workspace-topmenu { height:var(--sc-output-toolbar-height); flex-shrink:0; overflow:visible; }
    .sc-output-workspace-topmenu > * { flex-shrink:0; }
    .sc-output-workspace-content { position:absolute; inset:0; pointer-events:none; }
    .sc-output-workspace-pane { position:absolute; right:0; top:0; bottom:0; z-index:${MASONRY_STACK_Z_INDEX + 2};
      display:flex; flex-direction:column; box-sizing:border-box; pointer-events:auto;
      color:var(${comfyStyleProperty.foregroundColor},#ddd);
      background:var(--sugarcubes-canvas-background,var(--sugarcubes-masonry-surface,var(${comfyStyleProperty.menuBackground},#202020)));
      font:13px var(--sc-font-family,"Segoe UI",system-ui,sans-serif); }
    .sc-output-workspace-pane[hidden],.sc-output-workspace-backdrop[hidden] { display:none; }
    .sc-output-workspace-view { position:relative; flex:1; min-height:0; margin-left:2px; overflow:hidden; }
    .sc-output-workspace-divider { position:absolute; top:0; bottom:0; left:0; width:2px; cursor:ew-resize;
      touch-action:none; background:var(${comfyStyleProperty.interfaceStroke},#454545); pointer-events:auto; }
    .sc-output-workspace-divider::before { content:''; position:absolute; inset:0 -3px; }
    .sc-output-workspace-divider:hover { background:var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e)); }
    .sc-output-workspace-divider:focus-visible {
      outline:2px solid var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e)); outline-offset:-2px; }
    .sc-output-workspace-backdrop { position:absolute; inset:0; z-index:${MASONRY_STACK_Z_INDEX + 1};
      border:0; background:#0005; pointer-events:auto; cursor:pointer; }
  `;
  document.head.append(style);
}
