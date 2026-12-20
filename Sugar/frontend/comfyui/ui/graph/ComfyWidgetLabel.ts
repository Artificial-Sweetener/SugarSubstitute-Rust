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
/** Own captions on native widgets during field creation and temporary drawing. */

import type { ComfyWidget } from '../types/graph.js';

/** Keep the native caption in its original form for exact restoration. */
export function comfyWidgetLabel(widget: ComfyWidget): unknown {
  return widget.label;
}

/** Assign a caption through the native setter. */
export function setComfyWidgetLabel(widget: ComfyWidget, label: string): void {
  widget.label = label;
}

/** Restore prior caption ownership after an interrupted projection. */
export function rememberComfyWidgetLabel(widget: ComfyWidget, value: unknown): () => void {
  const owned = Object.hasOwn(widget, 'label');
  return () => {
    if (widget.label !== value && !Reflect.set(widget, 'label', value))
      throw new TypeError('Could not restore the native widget caption.');
    if (!owned && !Reflect.deleteProperty(widget, 'label'))
      throw new TypeError('Could not release the temporary widget caption.');
  };
}
