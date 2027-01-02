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
/** Define titlebar feedback and native field accent motion through scoped design-system tokens. */

import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import {
  COMFY_CARD_ACTIONS,
  COMFY_CARD_CHIN,
  COMFY_CARD_FIELDS,
  COMFY_CARD_FRAME_LAYER,
  COMFY_NODE_CARD,
  COMFY_NODE_HEADER,
  comfyCardFramePart,
} from '../../core/ComfyNodeCardLandmarks.js';
import { fieldUnderlineCss } from './FieldSurfaceStyles.js';
import { fieldLayout } from './NativeFieldLayoutStyles.js';

/** Only disclosures retaining a footer need the frame to follow the clipping edge. */
const disclosingCard = `[data-sc-disclosing] > ${COMFY_NODE_CARD}[data-sc-style-node]`;
const footerCard = `[data-sc-disclosure-layout="fill"]${disclosingCard}`;
const disclosedFields =
  ':is([data-sc-disclosing] [data-sc-style-fields], [data-sc-disclosing][data-sc-style-fields])';
const disclosedChin = comfyCardFramePart(footerCard, COMFY_CARD_CHIN);

/** Keep interaction styling scoped to positively identified native presentation boundaries. */
export function nativeInteractionCss(): string {
  return `
    /* Comfy's short global transitions otherwise paint the remounted rows at their old
       padding and border widths for one frame. Leave the controls' own feedback alone. */
    [data-sc-disclosing], ${disclosingCard},
    ${disclosingCard} ${COMFY_CARD_FIELDS.innerWrapper},
    ${disclosingCard} ${COMFY_CARD_FIELDS.body},
    ${disclosingCard} ${COMFY_NODE_HEADER},
    ${disclosedFields}, ${disclosedFields} > [data-sc-style-row] {
      transition-property:none !important;
    }
    ${footerCard} {
      height:100% !important; min-height:0 !important;
    }
    ${footerCard} > ${COMFY_CARD_FRAME_LAYER},
    ${footerCard} ${COMFY_CARD_FIELDS.innerWrapper},
    ${footerCard} ${COMFY_CARD_FIELDS.body} {
      min-height:0;
    }
    ${footerCard} [data-sc-style-fields] {
      min-height:0; flex:1; overflow:clip;
    }
    /* The viewport shrinks. Grid tracks and flex rows keep their natural geometry. */
    ${disclosedFields} {
      grid-auto-rows:max-content; align-content:start;
    }
    ${disclosedFields} > *,
    ${footerCard} ${COMFY_NODE_HEADER},
    ${disclosedChin} {
      flex-shrink:0;
    }
    [data-sc-boolean-native] { display:none !important; }
    [data-sc-boolean-segments] {
      display:flex; min-width:0; align-items:stretch; anchor-scope:--tab;
      border:1px solid var(--sc-border-subtle); border-radius:var(--sc-control-radius);
      background:var(--sc-surface-tertiary);
    }
    [data-sc-boolean-segments]::after {
      transition-duration:var(--sc-motion-duration);
      transition-timing-function:var(--sc-motion-ease);
    }
    [data-sc-boolean-segment] {
      flex:1 1 auto; min-width:0; overflow:hidden; white-space:nowrap;
    }

    [data-sc-boolean-checkbox] { flex:none; }
    [data-sc-boolean-control] {
      display:inline-flex; flex-direction:row; align-items:center; gap:8px;
      cursor:pointer; color:var(--sc-text); white-space:nowrap;
    }
    [data-sc-boolean-control]:has([data-sc-boolean-checkbox][disabled]) {
      cursor:default; color:var(--sc-text-disabled);
    }
    [data-sc-style-node] ${COMFY_CARD_ACTIONS.collapse}[hidden] { display:none !important; }
    [data-sc-toggle-row] {
      cursor:pointer; transition:background-color var(--sc-motion-fast) var(--sc-motion-ease);
    }
    [data-sc-toggle-row]:hover { background:var(--sc-surface-hover); }
    [data-sc-toggle-row]:active { background:var(--sc-surface-pressed); }
    [data-sc-toggle-row]:focus-visible { outline:2px solid var(--sc-brand-border); outline-offset:-2px; }
    [data-sc-titlebar-action] {
      position:relative; cursor:pointer;
      transition:background-color var(--sc-motion-fast) var(--sc-motion-ease);
    }
    [data-sc-titlebar-action]:hover, [data-sc-titlebar-action]:focus-visible {
      background-color:var(--sc-surface-hover);
    }
    [data-sc-titlebar-action]:active { background-color:var(--sc-surface-pressed); }
    [data-sc-titlebar-action]:focus-visible { outline:2px solid var(--sc-brand-border); outline-offset:-2px; }
    [data-sc-titlebar-controls] { position:relative; }
    [data-sc-titlebar-controls] > :first-child { padding-right:0; }
    [data-sc-titlebar-controls] > :first-child:has(${COMFY_CARD_ACTIONS.collapse}:not([hidden])) {
      padding-right:20px;
    }
    [data-sc-titlebar-controls] [data-cube-card-activation] { padding-left:0; padding-right:8px; }
    [data-sc-titlebar-controls] > :first-child > :first-child { position:static; }
    /* The collapse control takes no place among the title's own parts, wrapped by its host or not:
       it stands at the header's end, and a card with nothing to collapse insets its title instead. */
    [data-sc-style-node] ${COMFY_NODE_HEADER} > :first-child > :first-child > :has(> ${COMFY_CARD_ACTIONS.collapse}) { display:contents; }
    [data-sc-style-node] ${COMFY_NODE_HEADER}:not([data-sc-titlebar-controls]) > :first-child > :first-child { padding-left:8px; }
    [data-sc-titlebar-controls] ${COMFY_CARD_ACTIONS.collapse} {
      position:absolute; right:5px; top:50%; transform:translateY(-50%); width:24px; height:24px; margin:0;
    }
    [data-sc-titlebar-controls] ${COMFY_CARD_ACTIONS.collapse} i {
      width:14px; height:14px; line-height:14px;
      rotate:0deg; transform:rotate(180deg); transition:transform var(--sc-motion-duration) var(--sc-motion-decelerate);
    }
    [data-sc-titlebar-collapsed="true"] ${COMFY_CARD_ACTIONS.collapse} i { transform:rotate(0deg); }
    [data-sc-disclosure-target="collapsed"] ${COMFY_CARD_ACTIONS.collapse} i { transform:rotate(0deg); }
    [data-sc-disclosure-target="expanded"] ${COMFY_CARD_ACTIONS.collapse} i { transform:rotate(180deg); }
    /* A field's frame and the text box in it share the control radius, so the focus underline,
       cut by the frame's corners, ends exactly where the box's edge curves. ComfyUI's own focus
       ring around a text box is not drawn: the underline is the field's focus mark, as on
       numbers and choices. */
    [data-sc-style-edit-frame] { position:relative; border-radius:var(--sc-control-radius,4px); }
    [data-sc-style-edit-frame] > :is(input,textarea) { border-radius:inherit; }
    ${fieldUnderlineCss(
      '[data-sc-style-edit-frame]',
      '[data-sc-style-edit-frame]:has(input:focus,textarea:focus,[role="combobox"]:focus-visible,[role="combobox"][aria-expanded="true"])',
    )}
    [data-sc-style-edit-frame] input, [data-sc-style-edit-frame] textarea {
      caret-color:var(--sc-brand-border);
    }
    [data-sc-style-edit-frame] textarea:focus { outline:none; }
    [data-sc-style-edit-frame]:has([data-sc-editor-field="fluent"], [data-sc-editor-field="spectrum"], [data-sc-editor-field="gimp"]) {
      background:none; border:none; outline:none; box-shadow:none;
    }
    /* Comfy can put its ring on the frame itself or on the wrapper around it. */
    [data-sc-style-edit-frame],
    :has(> [data-sc-style-edit-frame] > :is(input,textarea)),
    ${fieldLayout('', `[data-sc-style-row][data-sc-style-widget^="${comfyVueComponent.widgetNumber}"]`)} > [data-sc-style-value] > :first-child,
    ${fieldLayout('', `[data-sc-style-row][data-sc-style-widget="${comfyVueComponent.widgetSelect}"]`)} > [data-sc-style-value] > :first-child,
    [data-sc-style-layout] > [data-sc-style-value] > :first-child:has(> [data-sc-boolean-segments]) {
      ${comfyStyleProperty.twRingShadow}:0 0 transparent; ${comfyStyleProperty.twRingColor}:transparent;
    }
    @media (prefers-reduced-motion:reduce) {
      [data-sc-boolean-segments]::after,
      [data-sc-toggle-row],
      [data-sc-titlebar-action], [data-sc-titlebar-action] ${COMFY_CARD_ACTIONS.collapse} i {
        transition:none;
      }
    }
  `;
}
