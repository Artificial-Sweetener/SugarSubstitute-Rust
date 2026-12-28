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
/** Lay out fields Comfy renders with their label inside the value's frame as captioned rows. */
import { COMFY_CARD_FIELDS, COMFY_FIELD_STEPPER } from '../../core/ComfyNodeCardLandmarks.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { CAPTIONED_FIELD } from './NativeFieldCaptions.js';
import { FIELD_GAP, fieldLayoutForms } from './NativeFieldLayoutStyles.js';
/** The height and leading inset Comfy gives its color picker's trigger beside a caption. */
const COLOR_TRIGGER_HEIGHT = '2rem';
const COLOR_TRIGGER_INSET = '0.375rem';
/** The arrow drawn on a choice whose host steps through its values and shows no arrow itself. */
export const DRAWN_CHOICE_ARROW = `[role="combobox"]:is(${COMFY_FIELD_STEPPER} ~ *, :has(~ ${COMFY_FIELD_STEPPER}))::after`;
/** Half the space between caption and value; Comfy's own field grid spaces them 8px apart. */
const halfFieldGap = `calc(var(${FIELD_GAP}, 8px) / 2)`;
const CHEVRON_DOWN = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`;
/**
 * Give a captioned field the card's caption column and its value the rest, keep only the value
 * inside the field's frame, and show a choice as a list to open rather than a value to step.
 * The card's field list lays out its own rows, so a theme's spacing between fields applies to it.
 * Layout rules stay without specificity so a theme's own field layout takes precedence.
 */
export function nativeInlineFieldCss() {
    const captioned = CAPTIONED_FIELD;
    const frame = `${captioned} [data-sc-style-inline-frame]:not([data-sc-number-spinner])`;
    // A color field shows its swatch on the field fill and at the height Comfy gives the picker
    // beside a caption. Each layout form takes its own zero-weight :where(), as an :is() nested in
    // it is misread.
    const colorRow = `[data-sc-style-row][data-sc-style-widget="${comfyVueComponent.widgetColorPicker}"]`;
    const colorSwatch = fieldLayoutForms(colorRow)
        .map((layout) => `:where(${layout} > [data-sc-style-value] [data-sc-style-inline-frame] > :last-child > button:only-child)`)
        .join(', ');
    const colorFrame = fieldLayoutForms(colorRow, CAPTIONED_FIELD)
        .map((layout) => `:where(${layout} [data-sc-style-inline-frame])`)
        .join(', ');
    return `
    :where(${captioned}) {
      display:grid; grid-template-columns:min-content var(--sc-field-caption-width, minmax(80px,min-content)) minmax(0,1fr); align-items:center;
    }
    /* The row's grid also holds the socket column, so the field gap is split between caption and
       value, as in Comfy's own field grid, and none of it falls before the caption. */
    :where(${captioned}) > [data-sc-field-caption] { grid-column:2; min-width:0; margin-inline-end:${halfFieldGap}; }
    :where(${captioned}) > [data-sc-style-value] { grid-column:3; min-width:0; margin-inline-start:${halfFieldGap}; }
    [data-sc-field-caption] { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:inherit; }
    ${captioned} [data-sc-style-inline-label] { display:none; }
    :where(${frame}) { padding:0; border:0; background:transparent; box-shadow:none; min-height:0; gap:0; }
    :where(${frame}) > :not(${COMFY_FIELD_STEPPER}):last-child { flex:1 1 auto; margin-left:0; }
    ${frame} > ${COMFY_FIELD_STEPPER}, ${captioned} [data-sc-style-combo-frame] > ${COMFY_FIELD_STEPPER} { display:none; }
    :where(${captioned} [data-sc-style-inline-frame][data-sc-number-spinner] > :has(> [data-sc-number-input])) { flex:1 1 auto; min-width:4ch; margin-left:0; }
    /* A host may size a value from a hidden copy of its text and lay the input over it. The value
       fills its column here, so the input takes the space itself and keeps its own height. */
    :where(${frame} > [data-sc-style-edit-frame]:has(> input)) { position:relative; height:auto; }
    :where(${frame} > [data-sc-style-edit-frame]:has(> input))::before { display:none; }
    ${frame} > [data-sc-style-edit-frame] > input { position:static; text-align:start; padding-inline:16px; }
    ${colorSwatch} {
      width:100%; height:${COLOR_TRIGGER_HEIGHT}; padding-inline-start:${COLOR_TRIGGER_INSET}; border-radius:var(${comfyStyleProperty.radiusLg}); background:var(${comfyStyleProperty.secondaryFill});
    }
    /* The host sizes this field's frame for its own smaller picker; it grows to hold the swatch. */
    ${colorFrame} { height:auto; min-height:var(${comfyStyleProperty.nodeWidgetHeight}); }
    /* The chosen option and its arrow keep the places a choice has beside a host's own caption. */
    ${captioned} [data-sc-style-combo-frame] > [role="combobox"] { gap:0; }
    ${captioned} [data-sc-style-combo-frame] > [role="combobox"] > span { flex:1 1 auto; padding-inline:8px 4px; text-align:start; }
    :where([data-sc-style-fields]:has(> * > [data-sc-field-caption])) { display:flex; flex-direction:column; min-width:0; }
    :where([data-sc-style-fields]${COMFY_CARD_FIELDS.expandingList}:has(> * > [data-sc-field-caption])) { flex:1 1 auto; min-height:0; }
    ${captioned} [data-sc-style-combo-frame] > ${DRAWN_CHOICE_ARROW} {
      content:''; flex:0 0 12px; width:12px; height:16px; margin:0 6px; align-self:center;
      background:var(${comfyStyleProperty.mutedForeground}); mask:${CHEVRON_DOWN} center / 12px 12px no-repeat;
    }
  `;
}
