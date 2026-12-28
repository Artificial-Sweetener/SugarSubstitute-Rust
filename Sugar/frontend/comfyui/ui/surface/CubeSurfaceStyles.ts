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
/** Install structural Cube-face styles without reproducing Comfy node styling. */
import { comfyToggleSwitch } from '../core/ComfyToggleSwitch.js';
import { COMFY_SLOT, COMFY_SLOT_DOT } from '../core/ComfyVueSlotElements.js';
import { comfyStyleProperty } from '../core/ComfyStyleProperties.js';
import { COMFY_REKA_POPPER } from '../core/ComfyTooltipParts.js';
import { COMFY_PRIME_ICON } from './ComfyPrimeIcons.js';
import {
  COMFY_CARD_ACTIONS,
  COMFY_CARD_FIELDS,
  COMFY_CARD_FRAME_LAYER,
  COMFY_CARD_RESIZE_HANDLE,
  comfyCardFramePart,
  COMFY_NODE_CARD,
  COMFY_NODE_HEADER,
  COMFY_NODE_WIDGET,
} from '../core/ComfyNodeCardLandmarks.js';
import { ensureNodeCardAppearanceStyles } from './appearance/NodeCardAppearanceStyles.js';
import { cubeEditorMetadataCss } from './CubeEditorMetadataStyles.js';
import { cubeFacePreviewCss } from './CubeFacePreviewStyles.js';

const STYLE_ID = 'sugarcubes-cube-surface-styles';

/** Install the one structural stylesheet used by every Cube surface. */
export function ensureCubeSurfaceStyles(documentRef: Document): void {
  ensureNodeCardAppearanceStyles(documentRef);
  if (documentRef.getElementById(STYLE_ID)) return;
  const style = documentRef.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"] {
      overflow: visible;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"] [data-sugarcube-native-hidden] {
      display: none !important;
    }
    ${comfyCardFramePart(`${COMFY_NODE_CARD}[data-sugarcube-node="true"]`, COMFY_CARD_RESIZE_HANDLE)} {
      z-index: 1002;
    }
    /* A host that wraps the card frame in a transformed, clipped layer makes that layer its own
       stacking context; a Cube's sockets and resize handles stack with its edge resize zones, as
       they do where the frame sits directly in the card. */
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"] > ${COMFY_CARD_FRAME_LAYER} {
      transform: none;
      clip-path: none;
    }
    .sugarcubes-cube-node-edge-resize {
      position: absolute;
      z-index: 1000;
      pointer-events: auto;
      background: transparent;
    }
    .sugarcubes-cube-node-edge-resize--n,
    .sugarcubes-cube-node-edge-resize--s {
      right: 1.25rem;
      left: 1.25rem;
      height: 0.625rem;
      cursor: ns-resize;
    }
    .sugarcubes-cube-node-edge-resize--n {
      top: -0.3125rem;
    }
    .sugarcubes-cube-node-edge-resize--s {
      bottom: -0.3125rem;
    }
    .sugarcubes-cube-node-edge-resize--e,
    .sugarcubes-cube-node-edge-resize--w {
      top: 1.25rem;
      bottom: 1.25rem;
      width: 0.625rem;
      cursor: ew-resize;
    }
    .sugarcubes-cube-node-edge-resize--e {
      right: -0.3125rem;
    }
    .sugarcubes-cube-node-edge-resize--w {
      left: -0.3125rem;
    }
    .sugarcubes-cube-node-face-host {
      box-sizing: border-box;
      display: flex;
      flex: 1 1 auto;
      width: 100%;
      min-width: 0;
      min-height: 0;
      overflow: clip;
      contain: layout paint style;
      pointer-events: auto;
    }
    /* Comfy's select uses an in-tree fixed Reka popper. Let that active popup
       leave the Cube's normal paint-containment boundary without making every
       Cube face an uncontained paint surface. */
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]:has(${COMFY_REKA_POPPER}) {
      z-index: 10000 !important;
    }
    .sugarcubes-cube-node-face-host:has(${COMFY_REKA_POPPER}) {
      overflow: visible;
      contain: layout style;
    }
    [data-sugarcube-cube-body] {
      position: relative;
      padding-top: 0 !important;
      padding-bottom: 0 !important;
      overflow: visible !important;
      background-color: var(
        --sugarcubes-cube-backdrop,
        var(${comfyStyleProperty.componentNodeBackground})
      ) !important;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-row] {
      position: absolute;
      z-index: 1001;
      inset: 0;
      display: block;
      pointer-events: none;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-row] > * {
      display: contents;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-row] ${COMFY_NODE_WIDGET} > :not(${COMFY_SLOT}):not(:has(${COMFY_SLOT})) {
      display: none !important;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-direction] {
      position: absolute;
      top: var(--sugarcube-boundary-position);
      z-index: 1003;
      width: max-content;
      min-width: 2rem;
      min-height: 2rem;
      overflow: visible;
      pointer-events: auto;
      transform: translateY(-50%);
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-direction="input"] {
      left: 0;
      box-sizing: border-box;
      width: 5.25rem;
      max-width: 5.25rem;
      padding-right: 0.5rem;
      overflow: visible;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-direction="input"]
      > :not(${COMFY_SLOT_DOT}) {
      min-width: 0;
      max-width: 3.75rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-direction="output"] {
      right: 0;
      width: 2.5rem;
      min-width: 2.5rem;
      padding-left: 0 !important;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      [data-sugarcube-boundary-direction="output"]
      > :not(${COMFY_SLOT_DOT}) {
      display: none !important;
    }
    .sugarcubes-cube-port-leaders {
      position: absolute;
      z-index: 1002;
      inset: 0;
      display: block;
      width: 100%;
      height: 100%;
      overflow: hidden;
      pointer-events: none;
    }
    .sugarcubes-cube-face {
      box-sizing: border-box;
      position: relative;
      display: flex;
      flex-direction: column;
      flex: 1 1 0;
      width: 100%;
      height: auto;
      min-width: 0;
      min-height: 0;
      overflow: clip;
      color: inherit;
    }
    .sugarcubes-cube-face:has(${COMFY_REKA_POPPER}) {
      overflow: visible;
    }
    .sugarcubes-cube-face__header {
      position: relative;
      z-index: 4;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center;
      gap: 0.5rem;
      flex: 0 0 auto;
      padding: 0.25rem 0.5rem 0.5rem;
      background: var(${comfyStyleProperty.menuBackground}, #171b20);
      border-bottom: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      user-select: none;
    }
    /* The Cube header grows with its identity row, also where the host fixes its node headers'
       height. Its inset is the appearance's, and an even one on a card that has none. */
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"] ${COMFY_NODE_HEADER}:has(> .sugarcubes-cube-face__header) {
      height: auto;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]:not([data-sc-style-node]) ${COMFY_NODE_HEADER}:has(> .sugarcubes-cube-face__header) {
      padding: 0.25rem;
    }
    ${COMFY_NODE_CARD}[data-sugarcube-node="true"]
      ${COMFY_NODE_HEADER}
      > .sugarcubes-cube-face__header {
      box-sizing: border-box;
      width: 100%;
      padding: 0;
      border-bottom: 0;
      background: transparent;
    }
    .sugarcubes-cube-face__identity {
      display: flex;
      align-items: center;
      min-width: 0;
      gap: 0.5rem;
      justify-self: start;
    }
    .sugarcubes-cube-face__icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.5rem;
      height: 1.5rem;
      flex: 0 0 1.5rem;
      overflow: hidden;
      color: #fff;
    }
    .sugarcubes-cube-face__icon img,
    .sugarcubes-cube-face__icon canvas {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .sugarcubes-cube-face__title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 1rem;
    }
    .sugarcubes-cube-face__definition-badge {
      display: flex;
      flex-direction: column;
      align-items: center;
      grid-column: 2;
      width: 100%;
      min-width: 0;
      overflow: hidden;
      color: color-mix(in srgb, currentColor 86%, transparent);
      font-size: 0.75rem;
      line-height: 1.1;
      text-align: center;
    }
    .sugarcubes-cube-face__definition-name,
    .sugarcubes-cube-face__definition-source {
      display: block;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sugarcubes-cube-face__definition-source {
      color: color-mix(in srgb, currentColor 66%, transparent);
      font-size: 0.625rem;
    }
    .sugarcubes-cube-face__actions {
      position: relative;
      display: flex;
      grid-column: 3;
      gap: 0.375rem;
      justify-self: end;
    }
    .sugarcubes-cube-face__actions button {
      appearance: none;
      display: inline-grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      border: 0;
      background: transparent;
      color: inherit;
      padding: 0;
      font: inherit;
      font-size: 1rem;
    }
    .sugarcubes-cube-face__actions button[hidden] {
      display: none;
    }
    .sugarcubes-cube-face__actions ${COMFY_PRIME_ICON} {
      font-size: 1rem;
      line-height: 1;
    }
    .sugarcubes-cube-unsaved-indicator {
      position: relative;
      display: inline-grid;
      flex: 0 0 auto;
      place-items: center;
      width: 1.25rem;
      height: 1.25rem;
      color: inherit;
    }
    .sugarcubes-cube-unsaved-indicator ${COMFY_PRIME_ICON} {
      position: absolute;
      inset: auto;
      line-height: 1;
    }
    .sugarcubes-cube-unsaved-indicator__save${COMFY_PRIME_ICON} {
      font-size: 0.875rem;
      opacity: 0.9;
    }
    .sugarcubes-cube-unsaved-indicator__ban${COMFY_PRIME_ICON} {
      color: var(${comfyStyleProperty.primeOrange400}, #fb923c);
      font-size: 1.1875rem;
      filter: drop-shadow(0 0 1px var(${comfyStyleProperty.menuBackground}, #171b20));
    }
    .sugarcubes-cube-face__actions,
    .sugarcubes-cube-face__content {
      cursor: default;
      user-select: auto;
    }
    .sugarcubes-cube-face__actions button { cursor: pointer; }
    .sugarcubes-cube-face__content {
      box-sizing: border-box;
      position: relative;
      z-index: 1;
      display: flex;
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      gap: 0.5rem;
      overflow: clip;
      isolation: isolate;
      width: calc(
        100% -
        var(--sugarcubes-cube-input-gutter-width, 0px) -
        var(--sugarcubes-cube-output-gutter-width, 0px)
      );
      margin-right: var(--sugarcubes-cube-output-gutter-width, 0px);
      margin-left: var(--sugarcubes-cube-input-gutter-width, 0px);
      padding:
        var(--sugarcubes-cube-masonry-header-inset, 0px)
        0.5rem
        var(--sugarcubes-cube-masonry-footer-inset, 0px);
    }
    .sugarcubes-cube-face__content:has(${COMFY_REKA_POPPER}) {
      overflow: visible;
      isolation: auto;
    }
    .sugarcubes-cube-face__masonry {
      flex: 0 0 auto;
      min-width: 0;
    }
    .sugarcubes-cube-face__node-card {
      position: relative;
    }
    .sugarcubes-cube-face__native-card-mount {
      width: 100%;
      min-width: 0;
    }
    .sugarcubes-cube-face__node-card:focus-within {
      z-index: 10;
    }
    .sugarcubes-native-node-card
      ${COMFY_NODE_HEADER}[data-sugarcube-card-header-accessory] {
      overflow: clip;
    }
    .sugarcubes-cube-face__activation {
      position: static;
      z-index: auto;
      display: inline-flex;
      flex: 0 0 auto;
      align-items: center;
      align-self: center;
      gap: 0.45rem;
      min-width: 0;
      max-height: 100%;
      margin-inline-start: auto;
      padding: 0 0.25rem;
      border-radius: 999px;
      background: transparent;
      color: inherit;
      cursor: pointer;
      font-size: 0.75rem;
      line-height: 1;
    }
    .sugarcubes-cube-face__activation-label {
      color: color-mix(in srgb, currentColor 82%, transparent);
      white-space: nowrap;
    }
    .sugarcubes-cube-face__activation .${comfyToggleSwitch.root} {
      flex: 0 0 auto;
    }
    .sugarcubes-native-node-card {
      box-sizing: border-box;
      min-width: 0;
    }
    .sugarcubes-native-node-card ${COMFY_NODE_CARD}[data-cube-face-presentation="true"] {
      position: relative !important;
      transform: none !important;
      inset: auto !important;
      z-index: 0 !important;
      width: 100% !important;
      height: auto !important;
      ${comfyStyleProperty.nodeWidth}: 100% !important;
      ${comfyStyleProperty.nodeHeight}: auto !important;
      ${comfyStyleProperty.minNodeWidth}: 0px !important;
    }
    .sugarcubes-native-node-card ${COMFY_NODE_CARD},
    .sugarcubes-native-node-card ${COMFY_CARD_FIELDS.innerWrapperPrefix} {
      min-width: 0 !important;
      max-width: 100%;
    }
    .sugarcubes-native-node-card
      [data-cube-face-body="header-only"]
      ${COMFY_CARD_FIELDS.innerWrapper} {
      overflow: hidden;
    }
    .sugarcubes-native-node-card .lg-node-slots,
    .sugarcubes-native-node-card ${COMFY_SLOT},
    .sugarcubes-native-node-card ${COMFY_SLOT_DOT},
    .sugarcubes-native-node-card ${COMFY_CARD_ACTIONS.enterSubgraph} {
      display: none !important;
    }
    ${cubeFacePreviewCss()}
    ${cubeEditorMetadataCss()}
  `;
  documentRef.head.append(style);
}
