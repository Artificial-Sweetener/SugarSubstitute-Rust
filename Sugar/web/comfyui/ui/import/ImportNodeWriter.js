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
 * Own low-level writes from prepared import entries into live ComfyUI nodes.
 */
import { comfyNodeSize } from '../graph/ComfyNodeSize.js';
import { comfyNodePosition } from '../graph/ComfyNodePosition.js';
import { comfyWidgetName, comfyNodeWidgets, hasComfyNodeWidgets, } from '../graph/ComfyNodeWidgets.js';
import { writeComfyNodeProperty } from '../graph/ComfyNodeProperty.js';
import { isRecord } from '../types/common.js';
/** Place fallback nodes on a stable three-column grid. */
export function computeGridPosition(origin, index) {
    const baseX = Number(origin[0]) || 0;
    const baseY = Number(origin[1]) || 0;
    const columns = 3;
    const column = index % columns;
    const row = Math.floor(index / columns);
    return [baseX + column * 320, baseY + row * 240];
}
/** Expand aggregate import bounds to include one live node. */
export function updateBoundsWithNode(bounds, node) {
    const pos = comfyNodePosition(node);
    const size = comfyNodeSize(node);
    const x = Number(pos[0]) || 0;
    const y = Number(pos[1]) || 0;
    const width = Number(size[0]) || 140;
    const height = Number(size[1]) || 60;
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x + width);
    bounds.maxY = Math.max(bounds.maxY, y + height);
}
/** Resolve an output name or numeric specification to a slot index. */
export function resolveOutputSlotIndex(node, slotSpec) {
    if (typeof slotSpec === 'number' && Number.isFinite(slotSpec))
        return slotSpec;
    if (typeof slotSpec === 'string' && slotSpec) {
        const outputs = node.outputs ?? [];
        const byName = outputs.findIndex((output) => output.name === slotSpec);
        if (byName !== -1)
            return byName;
        const parsed = Number(slotSpec);
        if (Number.isFinite(parsed))
            return parsed;
    }
    return 0;
}
/** Find a named input slot on one live node. */
export function resolveInputSlotIndex(node, inputName) {
    if (!Array.isArray(node.inputs))
        return -1;
    return node.inputs.findIndex((input) => input.name === inputName);
}
/** Ensure a prepared connection can target a named node input. */
export function ensureInputSlot(node, inputName) {
    if (resolveInputSlotIndex(node, inputName) !== -1)
        return true;
    const widget = hasComfyNodeWidgets(node)
        ? comfyNodeWidgets(node).find((entry) => entry && comfyWidgetName(entry) === inputName)
        : null;
    if (widget && typeof node.convertWidgetToInput === 'function') {
        try {
            if (node.convertWidgetToInput(widget) !== false)
                return true;
        }
        catch (_error) {
            // Host widget conversions are optional and may reject unsupported inputs.
        }
        return resolveInputSlotIndex(node, inputName) !== -1;
    }
    return false;
}
/** Apply serialized node properties without interpreting positional widget data. */
export function applyNodeProperties(node, extras) {
    if (!isRecord(extras.properties))
        return;
    for (const [key, propertyValue] of Object.entries(extras.properties)) {
        writeComfyNodeProperty(node, key, propertyValue, 'serialized property');
    }
}
/** Apply a positive serialized execution mode to one imported node. */
export function applyExecutionMode(node, value) {
    if (typeof value === 'number' && Number.isInteger(value) && value > 0)
        node.mode = value;
}
