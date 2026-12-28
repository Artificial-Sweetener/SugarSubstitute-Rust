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
/** Match GIMP's labelled GtkComboBox while retaining the shared choice and model controls. */
import { COMFY_CARD_FIELDS } from '../../core/ComfyNodeCardLandmarks.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { CONTROL_HEIGHT } from './ControlGeometry.js';
import { CAPTIONED_FIELD } from './NativeFieldCaptions.js';
import { DRAWN_CHOICE_ARROW } from './NativeInlineFieldStyles.js';

/** Put the caption and right-aligned value inside one flat GTK field and share its arrow treatment. */
export function gimpComboCss(): string {
  const root = 'html[data-sc-visual-style="gimp"]';
  const layout = `${root} [data-sc-style-combo-layout]`;
  // The frame a choice shows: a model field's own frame, or Comfy's where no field replaces it.
  const shown = '[data-sc-style-combo-frame]:not([data-sc-model-native])';
  const field = `${layout}:has(${shown})`;
  // A part of the field is told from beside the frame or from the frame itself, so the field is
  // never asked what it holds on behalf of something inside it.
  const besideFrame = (part: string): string =>
    `${layout} > ${shown} ~ ${part}, ${layout} > ${part}:has(~ ${shown}), ${layout} > ${part}:has(~ * ${shown})`;
  const aroundFrame = (part: string, state = ''): string =>
    `${layout} > ${part}${shown}${state}, ${layout} > ${part}:has(${shown})${state}`;
  const frame = `${root} [data-sc-style-combo-frame]`;
  const arrow = `${frame} > :is(button[aria-hidden="true"],.sc-model-field-arrow)`;
  // A field framing its own label already is GTK's labelled combo: it spans the row in place of
  // the caption beside it.
  const row = `${root} [data-sc-style-layout]`;
  const framed = '[data-sc-style-combo-layout][data-sc-style-inline-frame]';
  const framedChoice = `${framed} [data-sc-style-combo-frame]`;
  const glyph =
    'box-sizing:border-box; width:6px; height:6px; border:0; border-right:2px solid currentColor; border-bottom:2px solid currentColor; transform:translateY(-2px) rotate(45deg);';
  return `
    ${row} > [data-sc-field-caption]:has(~ [data-sc-style-value] ${framed}) { display:none; }
    ${row} > [data-sc-style-value]:has(${framedChoice}) { grid-column:2 / -1; flex:1 1 auto; max-width:none; margin-inline-start:0; }
    ${besideFrame('[data-sc-style-inline-label]')} { display:block; }
    ${frame} { display:flex; align-items:center; }
    ${field}, ${frame} { box-sizing:border-box; height:${CONTROL_HEIGHT}; min-height:${CONTROL_HEIGHT}; border:1px solid var(--sc-gimp-edgeBorder); border-radius:5px; background:var(--sc-gimp-widget); color:var(--sc-gimp-foreground); box-shadow:inset 0 1px var(--sc-gimp-combo-highlight); font:12px/18px var(--sc-font-family); }
    ${field} { gap:6px; padding:0 0 0 6px; }
    ${besideFrame(COMFY_CARD_FIELDS.label)} { flex:0 1 auto; max-width:45%; padding:0; font-weight:400; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:default; }
    ${aroundFrame(':last-child')} { flex:1 1 0; max-width:none; min-width:0; }
    ${layout} ${shown} { height:100%; min-height:0; border:0; border-radius:0; background:transparent; box-shadow:none; }
    ${field}:hover, ${frame}:hover { background:var(--sc-gimp-selected); box-shadow:none; }
    ${layout}:hover ${shown} { background:transparent; }
    ${field}:focus-within, ${frame}:focus-within { outline:1px dotted var(--sc-gimp-foreground); outline-offset:1px; }
    ${layout} ${shown}:focus-within { outline:0; }
    ${aroundFrame(':last-child > div', ':focus-within')} { box-shadow:none; outline:0; }
    ${frame}::after { display:none; }
    ${frame} > :is([role="combobox"],button) { min-width:0; height:100%; margin:0; padding:0; border:0; border-radius:0; background:transparent; color:inherit; box-shadow:none; outline:0; font:inherit; cursor:default; }
    ${frame} > [role="combobox"] { display:flex; flex:1 1 0; }
    ${frame} > [role="combobox"] > span { flex:1; min-width:0; padding:0 4px 0 6px; text-align:start; }
    ${layout} ${shown} [role="combobox"], ${layout} ${shown} [role="combobox"] > span { text-align:right; }
    ${frame}.sc-model-field > input { height:100%; padding:0 4px 0 6px; background:transparent; outline:0; }
    ${arrow} { display:grid; place-items:center; flex:0 0 20px; width:20px; min-width:20px; padding:0; color:inherit; }
    ${arrow} > :is(i,.sc-model-chevron) { display:none; }
    ${arrow}::after { content:''; display:block; ${glyph} }
    ${root} ${CAPTIONED_FIELD} [data-sc-style-combo-frame] > ${DRAWN_CHOICE_ARROW} { flex:none; margin:0 7px; background:none; mask:none; ${glyph} }
    ${layout}:has([role="combobox"][aria-invalid="true"]), ${frame}:has([role="combobox"][aria-invalid="true"]) { border-color:var(${comfyStyleProperty.nodeStrokeError},var(--sc-danger-border,#c42b1c)); }
    ${layout}:has([role="combobox"]:disabled), ${layout}:has([role="combobox"][aria-disabled="true"]), ${frame}:has([role="combobox"]:disabled), ${frame}:has([role="combobox"][aria-disabled="true"]) { color:var(--sc-gimp-disabled); background:var(--sc-gimp-widget); }
  `;
}
