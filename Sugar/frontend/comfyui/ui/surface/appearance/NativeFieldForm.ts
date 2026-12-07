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
/** Resolve where a native field shows its caption and value, in either form Comfy renders. */
import { COMFY_CARD_FIELDS } from '../../core/ComfyNodeCardLandmarks.js';

/** The elements a theme lays out for one native field. */
export interface NativeFieldForm {
  /** The element laying the caption beside the value. */
  layout: HTMLElement;
  /** The element sized as the field's value; a paired slider joins it. */
  value: HTMLElement;
  /** The element shown as the caption beside the value, when Comfy renders one there. */
  caption: HTMLElement | null;
  /** The label Comfy renders inside the field's frame; SugarCubes captions such a field itself. */
  inlineLabel: HTMLElement | null;
}

/**
 * Read a field whose layout puts the caption beside the value, or one whose label sits inside
 * the value's frame. In the second form the field's row lays out the caption SugarCubes adds and
 * the row's own field container is the value.
 */
export function resolveNativeFieldForm(
  row: HTMLElement,
  control: HTMLElement,
  layout: HTMLElement | null,
): NativeFieldForm | null {
  const inlineLabel = control.querySelector<HTMLElement>(
    `:scope > ${COMFY_CARD_FIELDS.inlineLabel}`,
  );
  if (inlineLabel) {
    const value = Array.from(row.children).find((child) => child.contains(control));
    return value instanceof HTMLElement ? { layout: row, value, caption: null, inlineLabel } : null;
  }
  const value = layout?.lastElementChild;
  if (!layout || !(value instanceof HTMLElement)) return null;
  const caption = layout.firstElementChild;
  return {
    layout,
    value,
    caption: caption instanceof HTMLElement && caption !== value ? caption : null,
    inlineLabel: null,
  };
}
