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
/** Own the default Cube-face visual treatment independently of layout geometry. */
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import {
  COMFY_CARD_ACTIONS,
  COMFY_CARD_FIELDS,
  COMFY_NODE_CARD,
  COMFY_NODE_HEADER,
  COMFY_NODE_OUTLINE,
  COMFY_NODE_SELECTED_OUTLINE,
  comfyCardFramePart,
} from '../../core/ComfyNodeCardLandmarks.js';
import { ensureOwnedControlAppearanceStyles } from './OwnedControlAppearanceStyles.js';

/** Install default card roles while shared native control foregrounds retain one owner. */
export function ensureNodeCardAppearanceStyles(documentRef: Document): void {
  ensureOwnedControlAppearanceStyles(documentRef);
  if (documentRef.getElementById('sugarcubes-node-card-appearance')) return;
  const style = documentRef.createElement('style');
  style.id = 'sugarcubes-node-card-appearance';
  style.textContent = `
    .sugarcubes-cube-face, .sugarcubes-cube-face__header, [data-sugarcube-cube-body] {
      color:var(--sc-text,var(${comfyStyleProperty.foregroundColor},#eee));
    }
    .sugarcubes-cube-face__node-card { box-sizing:border-box; border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545); border-radius:12px; background:var(--sugarcubes-masonry-card-surface,var(${comfyStyleProperty.inputBackground},#222)); }
    html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card,
    html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card ${COMFY_NODE_CARD},
    ${comfyCardFramePart(`html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card ${COMFY_NODE_CARD}`, COMFY_CARD_FIELDS.innerWrapper)},
    html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card ${COMFY_NODE_HEADER},
    html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card ${COMFY_CARD_FIELDS.body} {
      border-radius:0 !important;
    }
    html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card {
      border:solid var(${comfyStyleProperty.interfaceStroke},#454545);
      border-width:0 1px 1px 0;
    }
    ${comfyCardFramePart('html[data-sc-compact-masonry] .sugarcubes-cube-face__node-card [data-sc-style-node]', COMFY_CARD_FIELDS.innerWrapper)} { border:0 !important; }
    .sugarcubes-cube-face__node-card ${COMFY_NODE_CARD} { cursor:default; }
    .sugarcubes-cube-face__node-card ${COMFY_NODE_CARD}:not([data-sc-style-node]) ${COMFY_CARD_ACTIONS.advancedInputs} {
      ${comfyStyleProperty.nodeComponentHeaderSurface}:var(--sugarcubes-cube-card-header, var(--sugarcubes-masonry-card-surface, var(${comfyStyleProperty.inputBackground}, #222)));
      ${comfyStyleProperty.successorNodeHeader}:var(--sugarcubes-cube-card-header, var(--sugarcubes-masonry-card-surface, var(${comfyStyleProperty.inputBackground}, #222)));
    }
    .sugarcubes-cube-face__node-card [data-masonry-bypass-badge] { display:none !important; }
    /* A field forwarded from another node is drawn in its own list; the row it stands in for is not shown twice. */
    .sugarcubes-cube-face__node-card [data-sc-forwarded-replaced] { display:none !important; }
    .sugarcubes-cube-face__node-card [data-masonry-title-icon] {
      position:relative; padding-left:30px;
    }
    .sugarcubes-workflow-masonry__node-icon {
      position:absolute; left:0; top:50%; transform:translateY(-50%);
      width:24px; height:24px; pointer-events:none;
    }
    .sugarcubes-workflow-masonry__node-icon::before {
      content:''; display:block; width:20px; height:20px; margin:2px;
      background:currentColor; mask:var(--sc-node-icon) center / contain no-repeat;
    }
    .sugarcubes-cube-face__node-card ${COMFY_NODE_CARD}${COMFY_NODE_SELECTED_OUTLINE.card} { outline-color:transparent; }
    .sugarcubes-cube-face__node-card ${COMFY_NODE_CARD} > ${COMFY_NODE_OUTLINE}${COMFY_NODE_SELECTED_OUTLINE.overlay} {
      border-color:transparent;
    }

    .sugarcubes-native-node-card ${COMFY_NODE_CARD}:not([data-sc-style-node]) ${COMFY_CARD_FIELDS.innerWrapper} {
      background-color:var(--sugarcubes-cube-card-header) !important;
    }
    .sugarcubes-native-node-card ${COMFY_NODE_CARD}:not([data-sc-style-node]) ${COMFY_CARD_FIELDS.body} {
      background-color:var(--sugarcubes-cube-card-body) !important;
    }
  `;
  documentRef.head.append(style);
}
