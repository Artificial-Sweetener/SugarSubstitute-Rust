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
/** Commit copied native Vue controls to their owning widgets inside native history. */
import { assignComfyWidgetValue, currentComfyWidgetValue } from '../graph/ComfyWidgetValue.js';
import { captureComfyGraphEdit } from '../graph/ComfyGraphHistory.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyWidgetName, findComfyNodeWidget } from '../graph/ComfyNodeWidgets.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/**
 * Preserve extracted host metadata while replacing copy-only edits with authoritative writes.
 *
 * Comfy keeps rendered node data after a card unmounts, so a field can still call back once its
 * card is gone, after the graph was replaced or the renderer remounted. Such a call reaches
 * nothing: only an edit made while `current` holds is written.
 */
export function projectNativeWidgetEdits(
  node: ComfyNode,
  widgets: unknown,
  current: () => boolean,
): unknown {
  if (!Array.isArray(widgets)) return widgets;
  return widgets.map((projected: unknown) => {
    if (!isRecord(projected) || typeof projected.name !== 'string') return projected;
    const owner = findComfyNodeWidget(node, () => projected.name);
    if (!owner) return projected;
    const callback = projected.callback;
    return {
      ...projected,
      sugarcubesNativeWidgetOwner: () => ({
        node,
        name: comfyWidgetName(owner),
        value: currentComfyWidgetValue(owner),
      }),
      /** Capture the complete native value change before exposing its completed history state. */
      callback(value: unknown): void {
        if (!current()) return;
        captureComfyGraphEdit(comfyNodeGraph(node))(() => {
          assignComfyWidgetValue(owner, value);
          if (typeof callback === 'function') callback.call(projected, value);
        });
      },
    };
  });
}

/**
 * Read a projected field's current value from the widget that owns it.
 *
 * A projection copies the widget's own properties, and Comfy may answer the value from the widget
 * class instead, where a copy has none.
 */
export function projectedWidgetValue(projected: UnknownRecord): unknown {
  const owner = projected.sugarcubesNativeWidgetOwner;
  const source: unknown = typeof owner === 'function' ? owner() : null;
  return isRecord(source) && 'value' in source ? source.value : projected.value;
}
