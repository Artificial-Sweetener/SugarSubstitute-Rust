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
/** Adapt final LiteGraph menu production for marked Cube operands. */
import { comfySelectedItems } from '../graph/ComfyCanvasSelection.js';
import { isCubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import { isRecord } from '../types/common.js';
/** Validate the host once per installation stage, preserving its method and set getters. */
export function requireNativeMenuCanvas(canvas, failure) {
    if (!isRecord(canvas))
        throw new TypeError(failure);
    const host = canvas;
    if (!(comfySelectedItems(host) instanceof Set) ||
        typeof host.getNodeMenuOptions !== 'function' ||
        typeof host.getCanvasMenuOptions !== 'function')
        throw new TypeError(failure);
    return host;
}
const CANVAS_MENU_ACTIONS = new Set(['Convert to Subgraph']);
const CUBE_NODE_MENU_ACTIONS = new Set([
    'Convert to Subgraph',
    'Edit Subgraph Widgets',
    'Unpack Subgraph',
    'Node Info',
]);
/** Filter native structural and Subgraph-authoring items for Cube operands. */
export class ComfyCubeNativeMenuAdapter {
    #canvas;
    #release = null;
    /** Validate the instance shared by both menu renderers. */
    constructor(canvas) {
        this.#canvas = requireNativeMenuCanvas(canvas, 'Comfy native menu integration is unavailable.');
    }
    /** Capture the methods at installation, including any earlier extension's filters. */
    install() {
        if (this.#release)
            return;
        const canvas = this.#canvas;
        const priorNode = canvas.getNodeMenuOptions;
        const priorCanvas = canvas.getCanvasMenuOptions;
        const ownNode = Object.hasOwn(canvas, 'getNodeMenuOptions');
        const ownCanvas = Object.hasOwn(canvas, 'getCanvasMenuOptions');
        // A peer can retain either wrapper after disposal, even across a later install.
        let active = true;
        const nodeMenu = (node) => {
            const options = priorNode.call(canvas, node);
            return active && isCubeNode(node)
                ? filterMenuItems(options, CUBE_NODE_MENU_ACTIONS)
                : options;
        };
        const canvasMenu = () => {
            const options = priorCanvas.call(canvas);
            return active && [...comfySelectedItems(canvas)].some(isCubeNode)
                ? filterMenuItems(options, CANVAS_MENU_ACTIONS)
                : options;
        };
        const release = () => {
            active = false;
            // Some host canvases forward assignment without creating an own property.
            if (canvas.getCanvasMenuOptions === canvasMenu) {
                if (ownCanvas || !Object.hasOwn(canvas, 'getCanvasMenuOptions'))
                    canvas.getCanvasMenuOptions = priorCanvas;
                else
                    Reflect.deleteProperty(canvas, 'getCanvasMenuOptions');
            }
            if (canvas.getNodeMenuOptions === nodeMenu) {
                if (ownNode || !Object.hasOwn(canvas, 'getNodeMenuOptions'))
                    canvas.getNodeMenuOptions = priorNode;
                else
                    Reflect.deleteProperty(canvas, 'getNodeMenuOptions');
            }
        };
        try {
            canvas.getNodeMenuOptions = nodeMenu;
            canvas.getCanvasMenuOptions = canvasMenu;
            this.#release = release;
        }
        catch (error) {
            release();
            throw error;
        }
    }
    /** Retire the filters without replacing a later extension's menu methods. */
    dispose() {
        this.#release?.();
        this.#release = null;
    }
}
/** Filter only hard-coded pre-translation LiteGraph source labels in one compatibility seam. */
function filterMenuItems(options, blocked) {
    return options.filter((value) => !isRecord(value) || typeof value.content !== 'string' || !blocked.has(value.content));
}
