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
/** Read the native field's current mount and its interaction state. */
import type { ComfyWidget } from '../types/graph.js';

/** Return the current native element for validation in the receiving document. */
export function comfyWidgetElement(widget: ComfyWidget): unknown {
  return widget.element;
}
/** Honor only an explicit native disabled state. */
export function isComfyWidgetDisabled(widget: ComfyWidget): boolean {
  return widget.computedDisabled === true;
}
