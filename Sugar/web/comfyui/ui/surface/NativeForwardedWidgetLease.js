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
/** Bridge native DOM widget copies whose event closures still target their internal originals. */
import { comfyWidgetElement } from '../graph/ComfyWidgetPresentation.js';
import { assignComfyWidgetValue, currentComfyWidgetValue } from '../graph/ComfyWidgetValue.js';
import { currentComfyWidgetChange, notifyComfyWidgetValue } from '../graph/ComfyWidgetChange.js';
import { findComfyNodeWidget } from '../graph/ComfyNodeWidgets.js';
/** Preserve Cube boundary ownership when Comfy reuses an internal DOM element for a promoted widget. */
export class NativeForwardedWidgetLease {
    #release = [];
    /** Observe native edits after their own handler, without replacing or cloning controls. */
    constructor(target, node, sources) {
        for (const source of sources) {
            const internal = findComfyNodeWidget(node, () => source.targetName);
            const owner = findComfyNodeWidget(source.node, () => source.name);
            if (!internal || !owner)
                continue;
            let lastValue = currentComfyWidgetValue(internal);
            let active = true;
            let pending = false;
            const forward = () => {
                if (!active || !pending)
                    return;
                pending = false;
                if (lastValue === currentComfyWidgetValue(internal))
                    return;
                lastValue = currentComfyWidgetValue(internal);
                const previous = currentComfyWidgetValue(owner);
                if (previous === currentComfyWidgetValue(internal))
                    return;
                assignComfyWidgetValue(owner, currentComfyWidgetValue(internal));
                notifyComfyWidgetValue(owner, () => currentComfyWidgetValue(owner));
                const changed = currentComfyWidgetChange(source.node);
                if (typeof changed === 'function')
                    changed.call(source.node, source.name, currentComfyWidgetValue(owner), previous, owner);
            };
            const afterNativeEdit = (event) => {
                const element = comfyWidgetElement(internal);
                if (!(element instanceof HTMLElement) ||
                    !(event.target instanceof Node) ||
                    !element.contains(event.target))
                    return;
                pending = true;
                queueMicrotask(() => queueMicrotask(forward));
            };
            target.addEventListener('input', afterNativeEdit, true);
            target.addEventListener('change', afterNativeEdit, true);
            this.#release.push(() => {
                forward();
                active = false;
                target.removeEventListener('input', afterNativeEdit, true);
                target.removeEventListener('change', afterNativeEdit, true);
            });
        }
    }
    /** Remove forwarding before the native widget returns to graph presentation. */
    dispose() {
        for (const release of this.#release.splice(0))
            release();
    }
}
