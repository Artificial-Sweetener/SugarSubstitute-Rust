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
/** Align Substitute toolbar controls with the surrounding native chrome. */
import { comfyBreadcrumb } from '../../core/ComfyBreadcrumbLandmarks.js';
import { COMFY_SPLITTER_PANEL, comfySplitter } from '../../core/ComfyGraphContainer.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';

/**
 * Every button in the right-hand cluster at the end of Substitute's row.
 *
 * The cluster is defined by place, not by name: a button a newer ComfyUI adds to its action bar
 * joins the masonry, output canvas and properties buttons with the same look. The global
 * overrides and the controls the frame docks elsewhere (generation controls and the queue
 * toggle) are not part of it.
 */
export const substituteToolbarClusterButtons =
  '[data-sc-substitute-toolbar] button:not(.sc-overrides-dock-slot button, [data-sc-generation-native], [data-sc-generation-native] button, [data-sc-generation-queue], button button)';

/** Present the native actionbar as Substitute's fixed override row beside the orb's pin. */
export const substituteToolbarCss = `
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar-menu] { margin-left:0; margin-right:0; padding-top:0; gap:0;
    background:var(--sc-substitute-toolbar-fill,var(${comfyStyleProperty.menuBackground},#202020)); }
  /* Older hosts wrap the workflow selector in a breadcrumb with its own vertical padding. */
  :root[data-sc-substitute-frame] [data-sc-workflow-selector],
  :root[data-sc-substitute-frame] [data-sc-substitute-workflow-column] > ${comfyBreadcrumb.root}:only-child,
  :root[data-sc-substitute-frame] [data-sc-substitute-extensions],
  :root[data-sc-substitute-frame] [data-sc-substitute-extensions-wrapper]:has(> [data-sc-substitute-extensions]:only-child),
  :root[data-sc-substitute-frame] [data-sc-substitute-workflow-column]:has(> [data-sc-workflow-selector]:only-child) { display:none!important; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar-line] { position:relative; display:block; min-width:0; height:44px; min-height:44px;
    flex-shrink:0; overflow:visible; padding-left:62px; background:var(--sc-substitute-toolbar-fill,var(${comfyStyleProperty.menuBackground},#202020)); }
  /* A translucent fill must cover the row once, so a filled menu owns it for its nested line. */
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar-menu] > [data-sc-substitute-toolbar-line] { background:transparent; }
  /* The bar's docked controls are fixed above the frame, so its card must not stack as its own layer.
     A frontend that floats its bar in a card keeps the row flat: the card and any wrapper it nests the
     row in carry no corner, shadow, fill, padding or gap of their own, and span the row. */
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar-card] { z-index:auto!important; }
  :root[data-sc-substitute-frame] :is([data-sc-substitute-toolbar-card],[data-sc-substitute-toolbar-wrapper]) {
    flex:1 1 auto; width:100%; min-width:0; max-height:none; margin:0; padding:0; gap:0;
    border:0; border-radius:0; box-shadow:none; background:transparent; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar-column] { width:100%; margin:0; min-width:0; align-items:stretch; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar-column] > div { min-width:0; width:100%; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar] { height:44px; min-height:44px; min-width:0; width:100%;
    margin:0; padding:4px 6px 4px 0; border:0; border-radius:0; box-shadow:none; background:transparent; box-sizing:border-box; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar]:has(> .sc-overrides-dock-slot) {
    overflow-x:auto; scrollbar-width:none; overscroll-behavior-x:contain; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar] > :not(.sc-overrides-dock-slot) { flex-shrink:0; white-space:nowrap; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar] .actionbar { position:static!important; transform:none!important;
    margin:0!important; padding:0!important; border:0!important; background:transparent!important; box-shadow:none!important; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar] .actionbar .drag-handle { display:none!important; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar] .p-panel-content { padding:0!important; }
  :root[data-sc-substitute-frame] [data-sc-substitute-toolbar] > .sc-overrides-dock-slot { flex:1 1 0%; min-width:min(100%, 144px); }
  /* The row's cluster buttons share one shape and are flat until pointed at; each keeps its own
     hover fill. The shape carries no specificity of its own, so it outranks ComfyUI's utility classes
     while a visual style's own tool shape still applies. */
  :root[data-sc-substitute-frame] :where(${substituteToolbarClusterButtons}) { border-color:transparent; border-radius:6px; }
  :root[data-sc-substitute-frame] ${substituteToolbarClusterButtons}:not(:hover) { background:transparent!important; }
  /* The row spans the window beneath the tab bar and keeps its place whatever opens beside the
     graph: ComfyUI's side panels are the row's neighbours in the same splitter, so the row leaves the
     splitter's flow at full width and every panel beside it starts under it, as the graph does. */
  :root[data-sc-substitute-frame] ${COMFY_SPLITTER_PANEL}[data-sc-substitute-toolbar-panel] { padding-top:44px; }
  :root[data-sc-substitute-frame] ${COMFY_SPLITTER_PANEL} > [data-sc-substitute-toolbar-menu] { position:absolute; left:0; right:0;
    height:44px; margin-top:-44px; }
  :root[data-sc-substitute-frame] ${comfySplitter.root}
    > :not([data-sc-substitute-toolbar-panel]):is([data-sc-substitute-toolbar-panel] ~ *, :has(~ [data-sc-substitute-toolbar-panel])) { margin-top:44px; }
  .sc-overrides-toolbar[data-presentation="substitute"] { position:relative; min-height:36px; align-self:center;
    width:100%; max-width:100%; padding:0; margin:0; border:0; border-radius:0; background:transparent; transition:none; }
  .sc-overrides-toolbar[data-presentation="substitute"] > :is(.sc-overrides-grip,.sc-overrides-menu,.sc-overrides-disclosure) { display:none!important; }
  .sc-overrides-toolbar[data-presentation="substitute"] .sc-overrides-fields { margin-right:0; flex:1 1 auto; }
`;
