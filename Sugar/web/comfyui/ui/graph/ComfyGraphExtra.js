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
/** Own Comfy's live graph and workflow metadata slot. Callers retain the schema inside the record. */
import { isRecord } from '../types/common.js';
/** Native serialized workflows and subgraphs use the same field name as the live graph. */
export const COMFY_GRAPH_EXTRA = 'extra';
/** Read the property once so a later host replacement is visible to the next call. */
export function comfyGraphExtra(graph) {
    return graph.extra;
}
/** Narrow the live record while letting subsequent accesses read it again. */
export function hasComfyGraphExtra(graph) {
    return isRecord(comfyGraphExtra(graph));
}
/** Validate with the first read and return the second. */
export function checkedComfyGraphExtra(graph, fallback) {
    return hasComfyGraphExtra(graph) ? comfyGraphExtra(graph) : fallback;
}
/** Preserve the fallback when the first read has no record and index the live second read. */
export function comfyGraphExtraField(graph, field, fallback) {
    return hasComfyGraphExtra(graph) ? comfyGraphExtra(graph)[field] : fallback;
}
/** Assign through the native setter, including its strict-mode rejection behavior. */
export function setComfyGraphExtra(graph, value) {
    graph.extra = value;
}
/** Composition reads use reflection and let invalid native receivers throw. */
export function reflectedComfyGraphExtra(graph) {
    return Reflect.get(graph, COMFY_GRAPH_EXTRA);
}
/** Composition writers preserve Reflect.set's boolean result for a rejected replacement. */
export function trySetComfyGraphExtra(graph, value) {
    return Reflect.set(graph, COMFY_GRAPH_EXTRA, value);
}
/** Capture ownership separately from value so rollback can reveal inherited metadata. */
export function captureComfyGraphExtra(graph) {
    return { present: holdsComfyGraphExtra(graph), value: comfyGraphExtra(graph) };
}
/**
 * Whether the graph holds its own extra record: as a field of its own, or through the accessor a
 * newer host keeps on the graph's prototype over its metadata store. An inherited plain value is
 * not the graph's own.
 */
function holdsComfyGraphExtra(graph) {
    if (Object.prototype.hasOwnProperty.call(graph, COMFY_GRAPH_EXTRA))
        return true;
    for (let owner = Object.getPrototypeOf(graph); owner;) {
        const slot = Object.getOwnPropertyDescriptor(owner, COMFY_GRAPH_EXTRA);
        if (slot)
            return typeof slot.set === 'function';
        owner = Object.getPrototypeOf(owner);
    }
    return false;
}
/** Restore the original record identity or remove the temporary own property. */
export function restoreComfyGraphExtra(graph, snapshot) {
    if (snapshot.present)
        setComfyGraphExtra(graph, snapshot.value);
    else
        delete graph.extra;
}
