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
/** Route projected collapse gestures to the exact native node instead of the active graph's ID lookup. */
import { comfyNodeCollapse } from '../graph/ComfyNodeCollapse.js';
import { captureGraphNodeReader } from '../graph/GraphQuery.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyNodeCollapsed } from '../graph/ComfyNodeFlags.js';
import { COMFY_CARD_ACTIONS } from '../core/ComfyNodeCardLandmarks.js';
import { beginComfyGraphChange, finishComfyGraphChange } from '../graph/ComfyGraphHistory.js';
import { isNativeWidgetPresented } from './NativeWidgetPresentation.js';
import { cubeFaceRevealableWidgets } from './CubeFaceWidgetPolicy.js';
import { settleNativeDisclosure } from './NativeDisclosureSettlement.js';
/** Adapt a native collapse button while leaving flags, history, and graph geometry with Comfy. */
export class NativeProjectedNodeCollapse {
    #target;
    #disposed = false;
    #node;
    #refresh;
    #motion;
    /** Bind one projected card and its native renderer refresh. */
    constructor(target, node, refresh, motion) {
        this.#target = target;
        this.#node = node;
        this.#refresh = refresh;
        this.#motion = motion;
        target.addEventListener('click', this.#collapse, true);
    }
    /** Reflect the native node's collapse capability in the existing control. */
    reconcile(root, hasContent = cubeFaceRevealableWidgets(this.#node).some(isNativeWidgetPresented)) {
        const button = root.querySelector(COMFY_CARD_ACTIONS.collapse);
        if (button) {
            if (button.hidden === hasContent)
                button.hidden = !hasContent;
            if (button.hidden) {
                if (button.style.display !== 'none' ||
                    button.style.getPropertyPriority('display') !== 'important')
                    button.style.setProperty('display', 'none', 'important');
            }
            else
                button.style.removeProperty('display');
            const disabled = button.hidden || typeof comfyNodeCollapse(this.#node) !== 'function';
            if (button.disabled !== disabled)
                button.disabled = disabled;
        }
    }
    /** Release the host-facing listener before the Vue mount is unmounted. */
    dispose() {
        this.#disposed = true;
        this.#target.removeEventListener('click', this.#collapse, true);
    }
    /** Invoke the authoritative node transition without consulting ambiguous numeric IDs. */
    #collapse = (event) => {
        if (this.#disposed || !(event.target instanceof Element))
            return;
        const button = event.target.closest(COMFY_CARD_ACTIONS.collapse);
        if (!button || !this.#target.contains(button) || button.disabled)
            return;
        event.stopImmediatePropagation();
        const node = this.#node;
        const graph = comfyNodeGraph(node);
        const id = comfyNodeId(node);
        const collapse = comfyNodeCollapse(node);
        if (!graph || id == null || typeof collapse !== 'function')
            return;
        const current = () => !this.#disposed &&
            this.#target.isConnected &&
            this.#target.contains(button) &&
            comfyNodeGraph(node) === graph &&
            comfyNodeId(node) === id &&
            captureGraphNodeReader(graph)?.(id) === node &&
            comfyNodeCollapse(node) === collapse;
        if (!current())
            return;
        this.#motion.toggle(comfyNodeCollapsed(this.#node), (collapsed) => {
            if (!current())
                return;
            if (collapsed !== comfyNodeCollapsed(this.#node)) {
                beginComfyGraphChange(graph);
                try {
                    if (current())
                        collapse.call(node);
                }
                finally {
                    finishComfyGraphChange(graph);
                }
            }
            if (!this.#disposed)
                this.#refresh();
        }, { settle: () => settleNativeDisclosure(this.#target) });
    };
}
