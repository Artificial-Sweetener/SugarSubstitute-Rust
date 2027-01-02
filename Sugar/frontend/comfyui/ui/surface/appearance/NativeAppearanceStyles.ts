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
/** Share native card layout and control presentation across supported design systems. */
import { comfyRekaMenuParts } from '../../core/ComfyMenuParts.js';
import { COMFY_SELECT_TRIGGER } from '../../core/ComfyWidgetSelect.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import {
  COMFY_CARD_ACTIONS,
  COMFY_CARD_FIELDS,
  COMFY_NODE_HEADER,
  COMFY_NODE_TITLE,
  COMFY_NODE_TITLE_LABEL,
  COMFY_NODE_OUTLINE,
  COMFY_NODE_RUNNING_OUTLINE,
  COMFY_NODE_SELECTED_OUTLINE,
  comfyCardFramePart,
} from '../../core/ComfyNodeCardLandmarks.js';

import { nativeInteractionCss } from './NativeInteractionStyles.js';
import { nodeChinCss } from './NodeChinStyles.js';
import { CONTROL_HEIGHT } from './ControlGeometry.js';
import { CARD_WITH_ROWS } from './NativeCardRows.js';
import { nativeNumericCss } from './NativeNumericStyles.js';
import { nativeInlineFieldCss } from './NativeInlineFieldStyles.js';
import { scrollbarCss } from './ScrollbarStyles.js';
import { nativeFieldRowCss } from './NativeFieldRowStyles.js';
import {
  WORKFLOW_MASONRY_COLUMN_WIDTH,
  WORKFLOW_MASONRY_GAP,
} from '../masonry/WorkflowMasonryLayout.js';
import { fieldFrameCss, fieldSurfaceCss } from './FieldSurfaceStyles.js';

/** The blue Comfy outlines a running card in, in every theme, before 1.58 gave it the primary colour. */
const RUNNING_OUTLINE_COLOR = '#0b8ce9';

/** Render the shared appearance without overriding explicit custom inline styling. */
export interface NativeAppearancePalette {
  readonly tokens: string;
  readonly canvas: string;
  readonly cardFill: string;
  readonly cardStroke: string;
  readonly rowStroke: string;
  readonly controlStroke: string;
  readonly controlBottomStroke: string;
  readonly radius: string;
}

/** Share host geometry and native value presentation independently of the selected design system. */
export function nativeAppearanceCss(palette: NativeAppearancePalette, dark: boolean): string {
  return `
    ${scrollbarCss(dark)}
    ${nativeInteractionCss()}
    [data-sc-style-theme-root] {
      ${palette.tokens}
      --sc-node-card-radius:${palette.radius};
      --sugarcubes-masonry-surface:${palette.canvas};
    }
    :where([data-sc-style-node], [data-sc-style-surface], [data-sc-style-popup]) {
      --sc-card-fill:${palette.cardFill};
      --sc-node-card-radius:${palette.radius};
      --sc-card-stroke:${palette.cardStroke};
      --sc-row-stroke:${palette.rowStroke};
      --sc-control-stroke:${palette.controlStroke};
      --sc-control-bottom-stroke:${palette.controlBottomStroke};
      ${comfyStyleProperty.nodeComponentSurface}:var(--sc-card-fill);
      ${comfyStyleProperty.nodeComponentHeaderSurface}:var(--sc-card-fill);
      ${comfyStyleProperty.componentNodeBackground}:var(--sc-card-fill);
      ${comfyStyleProperty.nodeComponentHeader}:var(--sc-text);
      ${comfyStyleProperty.nodeComponentSlotText}:var(--sc-text-secondary);
      ${comfyStyleProperty.nodeComponentWidgetInput}:var(--sc-text);
      ${comfyStyleProperty.nodeComponentWidgetInputSurface}:var(--sc-surface);
      ${comfyStyleProperty.nodeComponentSurfaceHovered}:var(--sc-surface-hover);
      ${comfyStyleProperty.componentNodeWidgetBackground}:var(--sc-field-fill);
      ${comfyStyleProperty.componentNodeWidgetBackgroundHovered}:var(--sc-surface-hover);
      ${comfyStyleProperty.componentNodeWidgetBackgroundHighlighted}:var(--sc-brand-border);
      ${comfyStyleProperty.componentNodeWidgetBackgroundDisabled}:var(--sc-surface-disabled);
      ${comfyStyleProperty.componentNodeForeground}:var(--sc-text);
      ${comfyStyleProperty.nodeComponentBorder}:var(--sc-border-subtle);
      ${comfyStyleProperty.successorCard}:var(--sc-card-fill);
      ${comfyStyleProperty.successorNode}:var(--sc-card-fill);
      ${comfyStyleProperty.successorNodeHeader}:var(--sc-card-fill);
      ${comfyStyleProperty.successorNodeForeground}:var(--sc-text-secondary);
      ${comfyStyleProperty.successorNodeBorder}:var(--sc-border-subtle);
      ${comfyStyleProperty.successorInput}:var(--sc-field-fill);
      ${comfyStyleProperty.successorAccent}:var(--sc-surface-hover);
      ${comfyStyleProperty.successorMuted}:var(--sc-surface-hover);
      ${comfyStyleProperty.successorForeground}:var(--sc-text);
      ${comfyStyleProperty.successorBorder}:var(--sc-border-subtle);
      ${comfyStyleProperty.nodeStroke}:var(--sc-border-subtle);
      ${comfyStyleProperty.nodeComponentOutline}:var(--sc-brand-border);
      ${comfyStyleProperty.interfaceStroke}:var(--sc-border-subtle);
      ${comfyStyleProperty.primeInputtextBackground}:var(--sc-surface);
      ${comfyStyleProperty.primeInputtextColor}:var(--sc-text);
      ${comfyStyleProperty.primeInputtextBorderColor}:var(--sc-border-subtle);
      ${comfyStyleProperty.primeInputtextFocusBorderColor}:var(--sc-brand-border);
      ${comfyStyleProperty.primeSelectBackground}:var(--sc-surface);
      ${comfyStyleProperty.primeSelectColor}:var(--sc-text);
      ${comfyStyleProperty.primeSelectBorderColor}:var(--sc-border-subtle);
      ${comfyStyleProperty.primeToggleswitchCheckedBackground}:var(--sc-brand-indicator);
      ${comfyStyleProperty.primeToggleswitchCheckedHoverBackground}:var(--sc-accent-toggle-hover);
      --sugarcubes-cube-card-header:var(--sc-card-fill);
      --sugarcubes-cube-card-body:var(--sc-card-fill);
      --sugarcubes-cube-backdrop:var(--sugarcubes-masonry-surface);
      --sugarcubes-masonry-card-surface:var(--sc-card-fill);
      --sugarcubes-masonry-column-width:${String(WORKFLOW_MASONRY_COLUMN_WIDTH)};
      --sugarcubes-masonry-gap:${String(WORKFLOW_MASONRY_GAP)};
    }
    [data-sc-style-node], [data-sc-style-surface], [data-sc-style-popup] {
      color:var(--sc-text);
    }
    ${comfyCardFramePart('[data-sc-style-node]', COMFY_CARD_FIELDS.innerWrapper)},
    [data-sc-style-node] > ${COMFY_NODE_OUTLINE} {
      border-radius:var(--sc-node-card-radius);
    }
    /* A selected card is outlined in the accent and a running one in Comfy's own running blue,
       also where Comfy marks them with its text and primary colours. */
    [data-sc-style-node] > ${COMFY_NODE_OUTLINE}${COMFY_NODE_SELECTED_OUTLINE.overlay} {
      border-color:var(${comfyStyleProperty.nodeComponentOutline});
    }
    [data-sc-style-node] > ${COMFY_NODE_OUTLINE}${COMFY_NODE_RUNNING_OUTLINE} {
      border-color:${RUNNING_OUTLINE_COLOR};
    }
    ${comfyCardFramePart('[data-sc-style-node]', COMFY_CARD_FIELDS.innerWrapper)} {
      border:1px solid var(--sc-card-stroke);
    }
    ${comfyCardFramePart('[data-sc-style-node]', `${COMFY_CARD_FIELDS.innerWrapper}::before`)} {
      border-radius:inherit;
    }
    /* The title keeps the leading of Comfy's small card text, a ratio, where a host fixes its own.
       It is written in the captions' colour, with its chevron in Comfy's header icon colour, also on
       a host whose header names neither. */
    [data-sc-style-node] ${COMFY_NODE_HEADER} {
      color:var(--sc-text-secondary);
      font-family:var(--sc-font-family); font-size:14px; font-weight:400; line-height:calc(1 / 0.75);
      height:49px; min-height:49px; padding:0 10px;
      display:flex; align-items:center; border-radius:var(--sc-node-card-radius) var(--sc-node-card-radius) 0 0;
    }
    [data-sc-style-node][data-cube-face-body="header-only"] ${COMFY_NODE_HEADER} {
      border-radius:var(--sc-node-card-radius);
    }
    [data-sc-style-node] ${COMFY_NODE_HEADER}[data-sc-titlebar-collapsed="true"] {
      border-radius:var(--sc-node-card-radius);
    }
    /* The arrow itself: a style may give every button its text color. */
    [data-sc-style-node] ${COMFY_NODE_HEADER} ${COMFY_CARD_ACTIONS.collapse} > * {
      color:var(${comfyStyleProperty.nodeComponentHeaderIcon},var(${comfyStyleProperty.mutedForeground}));
    }
    [data-sc-style-node] ${COMFY_NODE_HEADER} > :first-child { width:100%; }
    [data-sc-style-node] ${COMFY_NODE_TITLE} { font-size:14px; }
    .sugarcubes-cube-face__node-card [data-sc-style-node] ${COMFY_NODE_TITLE} { padding-left:30px; }
    [data-sc-style-node] { filter:none; box-shadow:none; font-family:var(--sc-font-family); }
    [data-sc-style-node] ${COMFY_NODE_TITLE_LABEL} { font-weight:400; padding-left:0; padding-right:0; }
    /* A host that lays the body out itself sets its inset on the element. */
    .sugarcubes-cube-face__node-card [data-sc-style-node] ${COMFY_CARD_FIELDS.body}:has(> [data-sc-style-fields]) {
      padding:0 !important; gap:0 !important;
    }
    [data-sc-style-node] ${COMFY_CARD_FIELDS.body}:not(:has(> :not([hidden]))) { padding:0 !important; }
    [data-sc-style-node] ${COMFY_CARD_FIELDS.body} {
      border-radius:0 0 var(--sc-node-card-radius) var(--sc-node-card-radius);
    }
    ${nodeChinCss()}
    ${CARD_WITH_ROWS} ${COMFY_NODE_HEADER}:not([data-sc-titlebar-collapsed="true"]) {
      border-bottom:1px solid var(--sc-row-stroke);
    }
    .sugarcubes-cube-face__node-card ${CARD_WITH_ROWS} ${COMFY_NODE_HEADER}:not([data-sc-titlebar-collapsed="true"]) { border-bottom:0; }
    [data-sc-style-node] [data-sc-style-fields] { gap:0; }
    [data-sc-style-node] ${COMFY_CARD_FIELDS.body}:has(> [data-sc-style-ports]:not([hidden])) {
      padding-top:0 !important; gap:0 !important;
    }
    [data-sc-style-node] [data-sc-style-ports]:not([hidden]) {
      padding:8px 0; border-bottom:1px solid var(--sc-row-stroke);
    }
    [data-sc-style-node] [data-sc-style-row] { padding-top:8px; padding-bottom:8px; }
    html[data-sc-compact-masonry] [data-sc-style-node] [data-sc-style-row] {
      padding-top:4px; padding-bottom:4px;
    }
    [data-sc-style-node] [data-sc-style-row]:not([hidden]):not([style*="display: none"]) ~ [data-sc-style-row]:not([hidden]):not([style*="display: none"]) {
      border-top:1px solid var(--sc-row-stroke);
    }
    .sugarcubes-cube-face__node-card [data-sc-style-fields] {
      display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr);
      gap:0; padding:0;
    }
    .sugarcubes-cube-face__node-card [data-sc-style-fields] > :not([data-sc-style-row]) { grid-column:1 / -1; }
    ${nativeFieldRowCss()}
    .sugarcubes-cube-face__node-card [data-sc-style-row] {
      grid-row:var(--sc-field-row); grid-column:var(--sc-field-column) / span var(--sc-field-span);
      border-top:1px solid var(--sc-row-stroke);
    }
    .sugarcubes-cube-face__node-card [data-sc-style-row][data-sc-style-span="1"][data-sc-style-column="1"] { padding-right:10px; }
    .sugarcubes-cube-face__node-card [data-sc-style-row][data-sc-style-column="2"] { position:relative; }
    .sugarcubes-cube-face__node-card [data-sc-style-row][data-sc-style-column="2"]::before {
      content:''; position:absolute; left:0; top:50%; transform:translateY(-50%);
      width:1px; height:33px; background:var(--sc-row-stroke); pointer-events:none;
    }
    html [data-sc-style-combo-frame] {
      box-sizing:border-box; height:${CONTROL_HEIGHT}; min-height:${CONTROL_HEIGHT};
    }
    ${fieldFrameCss('html [data-sc-style-combo-frame]')}
    :where([data-sc-style-node], [data-sc-style-surface]) .sc-model-field .sc-model-field-arrow:not(:is(.sc-model-banner, .sc-model-transfer-pictured) ~ *) {
      color:var(--sc-text-muted);
    }
    [data-sc-style-combo-frame] > ${COMFY_SELECT_TRIGGER} { height:100%; }
    /* A surface sets its own leading: a host may give its whole page one of its own. */
    :where([data-sc-style-surface]) { line-height:normal; }
    [data-sc-style-surface] { font-family:var(--sc-font-family); }
    .sugarcubes-cube-face__node-card:has([data-sc-style-node]) {
      border-radius:var(--sc-node-card-radius); border:0; background:transparent;
    }
    [data-sc-style-surface] .sugarcubes-workflow-masonry__section {
      border:0; color:var(--sc-text);
    }
    [data-sc-style-surface] .sugarcubes-workflow-masonry__section h2 { font-size:20px; font-weight:400; }
    [data-sc-style-surface].sugarcubes-workflow-masonry { --sc-masonry-inline-padding:6px; }
    [data-sc-style-node] .sugarcubes-cube-face__activation { background:transparent; }
    [data-sc-style-popup] {
      background:var(--sc-card-fill); color:var(--sc-text);
      border:1px solid var(--sc-border-subtle); border-radius:4px;
      box-shadow:var(--sc-shadow-medium); font-family:var(--sc-font-family); font-size:12px;
    }
    [data-sc-style-popup] [role="option"] { border-radius:4px; }
    [data-sc-style-popup] [role="option"]${comfyRekaMenuParts.highlighted} {
      background:var(--sc-surface-hover);
    }
    [data-sc-style-popup]:has([data-sc-inline-search]) { overflow:visible; position:relative; }
    [data-sc-inline-search-shell] { height:0; min-height:0; padding:0; margin:0; border:0; }
    [data-sc-inline-search-shell] > :not(input) { display:none; }
    /* Keep the original selection in its own line box until the user types. */
    :is([data-sc-inline-search-target="empty"], [data-sc-inline-search-target="empty"] *) { color:var(--sc-text-muted) !important; }
    :is([data-sc-inline-search-target="typing"], [data-sc-inline-search-target="typing"] *) { color:transparent !important; }
    [data-sc-inline-search]::placeholder { color:transparent; }
    [data-sc-inline-search-shell] > :is([data-sc-inline-search], [data-sc-inline-search-ghost]) {
      position:absolute; left:var(--sc-search-left); top:var(--sc-search-top);
      width:var(--sc-search-width); height:var(--sc-search-height);
      box-sizing:border-box; border:0; padding:0 var(--sc-search-inset);
      font-family:var(--sc-search-family); font-size:var(--sc-search-size);
      font-weight:var(--sc-search-weight); font-style:var(--sc-search-style);
      line-height:var(--sc-search-leading); letter-spacing:var(--sc-search-spacing);
    }
    [data-sc-inline-search] {
      color:var(--sc-text); border-radius:var(--sc-control-radius,4px); outline:none; z-index:1;
    }
    [data-sc-inline-search-shell] > [data-sc-inline-search-ghost] {
      display:flex; align-items:center; overflow:hidden; white-space:pre; pointer-events:none; z-index:2;
      color:var(--sc-text-muted);
    }
    [data-sc-inline-search-ghost][hidden] { display:none !important; }
    .sc-inline-search-ghost__typed { color:transparent; }
    ${nativeNumericCss()}
    ${nativeInlineFieldCss()}
    ${fieldSurfaceCss()}
  `;
}
