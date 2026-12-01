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
/** Invalidate both native graph layers and retain the graph fallback used by workflow history. */
import { captureComfyHistoryMethod } from './ComfyHistoryMethod.js';
/** Invalidate foreground and background on a required, already-resolved graph. */
export function redrawComfyGraph(graph) {
    graph.setDirtyCanvas?.(true, true);
}
/** Preserve callers that can run before a graph has been attached. */
export function redrawAttachedComfyGraph(graph) {
    if (graph != null)
        redrawComfyGraph(graph);
}
/** Select the graph capability at history installation and follow later hook replacements. */
export function captureComfyGraphRedraw(graph) {
    return captureComfyHistoryMethod(graph, 'setDirtyCanvas');
}
/** Call the live canvas hook on a required canvas, preserving optional method semantics. */
export function redrawComfyCanvas(canvas) {
    canvas.setDirty?.(true, true);
}
/** Feature initialization can request a repaint before a canvas has been attached. */
export function redrawAttachedComfyCanvas(canvas) {
    if (canvas != null)
        redrawComfyCanvas(canvas);
}
/** Untyped theme and desktop hosts check the capability, then reread it for invocation. */
export function redrawCheckedComfyCanvas(canvas, invocation) {
    if (invocation === 'captured') {
        const method = canvas.setDirty;
        if (typeof method === 'function')
            method.call(canvas, true, true);
        return;
    }
    if (typeof canvas.setDirty !== 'function')
        return;
    if (invocation === 'call')
        canvas.setDirty.call(canvas, true, true);
    else
        canvas.setDirty(true, true);
}
/** History chooses its redraw capability at installation and forwards each pair of caller flags. */
export function captureComfyCanvasRedraw(canvas) {
    return captureComfyHistoryMethod(canvas, 'setDirty');
}
