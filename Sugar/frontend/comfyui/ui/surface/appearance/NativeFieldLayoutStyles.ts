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
/** Keep labels and values at opposite field edges across native presentation surfaces. */
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { CONTROL_HEIGHT, SPINNER_WIDTH } from './ControlGeometry.js';
import { CAPTIONED_FIELD } from './NativeFieldCaptions.js';

/**
 * Select a field's layout from its row within a scope: the layout inside the row, or the row
 * itself where it lays the field out. The scope prefixes each form, so the row lies inside it as
 * written; a scope held inside `:is()` would let the row stand anywhere above the layout. Either
 * way the selector weighs the same as the scope, row and layout together.
 */
export function fieldLayout(scope: string, row: string, layout = '[data-sc-style-layout]'): string {
  const prefix = scope ? `${scope} ` : '';
  return `:is(${fieldLayoutForms(row, layout)
    .map((form) => prefix + form)
    .join(', ')})`;
}

/** Each form of a field's layout from its row, for rules that cannot hold them in one `:is()`. */
export function fieldLayoutForms(row: string, layout = '[data-sc-style-layout]'): string[] {
  return [`${row} ${layout}`, `${row}${layout}`];
}

/**
 * Select what follows a field's layout within a scope, one selector per layout form, so each form
 * keeps the full weight of scope, row, layout and what follows.
 */
export function fieldLayoutSelectors(scope: string, row: string, rest: string): string {
  const prefix = scope ? `${scope} ` : '';
  return fieldLayoutForms(row)
    .map((layout) => `${prefix}${layout}${rest}`)
    .join(', ');
}

/**
 * A value its host lays out beside the field's caption. A frame that holds its own label lays out
 * the parts inside it itself. Rules name the value rather than what follows the caption: ComfyUI
 * identifies captions by an attribute that dialogs on the page carry too, so a rule reaching past
 * one restyles the whole page whenever an element is added or removed beside such a dialog.
 */
export const VALUE_BESIDE_CAPTION =
  '[data-sc-style-layout] > [data-sc-style-value]:not([data-sc-style-inline-frame])';

/**
 * The space between a field's caption and its value. A captioned field splits it between the
 * two, as Comfy's field grid does, rather than adding it before the caption.
 */
export const FIELD_GAP = '--sc-field-gap';

/**
 * The width of the socket column inside a field's layout. A row that is its own layout holds its
 * socket column, so a value's share of the field leaves that column out.
 */
export const FIELD_SOCKET_INSET = '--sc-field-socket-inset';

/** A value's greatest share of its field, beside the caption. */
const VALUE_SHARE = `calc((100% - var(${FIELD_SOCKET_INSET}, 0px)) * 0.65)`;

/** A field laid out for itself, not a choice filling another field's value or anything in one. */
const OWN_FIELD = ':not([data-sc-choice-inline], [data-sc-choice-inline] *)';

/** Reuse native scalar, model and numeric field sizing within one identified surface. */
export function nativeFieldLayoutCss(scope: string): string {
  const modelValue = fieldLayoutSelectors(
    scope,
    '[data-sc-style-row]',
    `${OWN_FIELD} > [data-sc-style-value]:has(.sc-model-mount)`,
  );
  return `
    ${scope} [data-sc-style-layout] {
      display:flex; flex-direction:row; align-items:center; justify-content:space-between;
      ${FIELD_GAP}:6px; gap:var(${FIELD_GAP});
    }
    ${scope} ${CAPTIONED_FIELD} { column-gap:0; }
    ${scope} [data-sc-style-layout] > [data-sc-style-caption] { min-width:0; flex:1; }
    ${scope} [data-sc-field-caption] { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:inherit; }
    ${scope} ${CAPTIONED_FIELD} [data-sc-style-inline-label] { display:none; }
    ${scope} [data-sc-style-layout]${OWN_FIELD} > [data-sc-style-value] { min-width:0; flex:0 1 156px; max-width:${VALUE_SHARE}; }
    ${fieldLayout(scope, `[data-sc-style-row][data-sc-style-widget^="${comfyVueComponent.widgetNumber}"]`)} > [data-sc-style-value] {
      flex-basis:${SPINNER_WIDTH};
    }
    ${fieldLayout(scope, `[data-sc-style-row][data-sc-style-widget="${comfyVueComponent.widgetToggleSwitch}"]`)} > [data-sc-style-value] {
      flex:0 0 auto;
    }
    ${fieldLayout(scope, `[data-sc-style-row][data-sc-style-widget="${comfyVueComponent.widgetColorPicker}"]`)} > [data-sc-style-value] button {
      height:${CONTROL_HEIGHT};
    }
    ${modelValue} {
      flex-basis:360px; max-width:min(${VALUE_SHARE},360px);
    }
  `;
}
