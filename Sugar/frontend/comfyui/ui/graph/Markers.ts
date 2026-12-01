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
/**
 * Own the SugarCubes graph integration layer in `frontend/comfyui/ui/graph/Markers.js`.
 */

import { hasComfyWidgetCallback, invokeComfyWidgetValueCallback } from './ComfyWidgetChange.js';
import { assignComfyWidgetValue, comfyWidgetValue } from './ComfyWidgetValue.js';
import { comfyWidgetName, comfyNodeWidgets, hasComfyNodeWidgets } from './ComfyNodeWidgets.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

const WIDGET_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  default_alias: ['default_alias', 'cube_name'],
});

function resolveWidgetNames(name: string): readonly string[] {
  return WIDGET_NAME_ALIASES[name] || [name];
}

function findWidget(node: ComfyNode | null | undefined, name: string): ComfyWidget | null {
  if (!node || !hasComfyNodeWidgets(node)) {
    return null;
  }
  const names = resolveWidgetNames(name);
  return (
    comfyNodeWidgets(node).find((entry) => entry && names.includes(comfyWidgetName(entry))) || null
  );
}

/**
 * Read widget value.
 */
export function readWidgetValue(node: ComfyNode | null | undefined, name: string): unknown {
  const widget = findWidget(node, name);
  if (!widget) {
    return '';
  }
  return comfyWidgetValue(widget);
}

/**
 * Write widget value.
 */
export function writeWidgetValue(
  node: ComfyNode | null | undefined,
  name: string,
  value: unknown,
): boolean {
  const widget = findWidget(node, name);
  if (!widget) return false;
  assignComfyWidgetValue(widget, value);
  if (hasComfyWidgetCallback(widget)) {
    try {
      invokeComfyWidgetValueCallback(widget, value);
    } catch (_error) {
      // ignore widget callback failures
    }
  }
  return true;
}
