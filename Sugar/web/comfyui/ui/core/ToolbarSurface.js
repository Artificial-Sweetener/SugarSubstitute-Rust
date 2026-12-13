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
/** Share Comfy's live action region without taking ownership of its native children. */
import { COMFY_ACTION_BAR, COMFY_QUEUE_TOGGLE, findComfyActionBar, findComfyWorkflowActions, } from './ComfyToolbarLandmarks.js';
import { HostSurfaceObserver } from './HostSurfaceObserver.js';
/** Resolve a fresh mounted surface within the requested graph or application scope. */
export function toolbarSurface(scope) {
    const bar = findComfyActionBar(scope);
    return bar ? new ToolbarSurface(bar) : null;
}
/** Comfy retains the bar, its reactive children, their order, and all popup anchors. */
class ToolbarSurface {
    bar;
    constructor(bar) {
        this.bar = bar;
    }
    /** Find the row shared by workflow controls and native actions, including carded bars. */
    row(boundary = null) {
        let parent = this.bar.parentElement;
        while (parent && parent !== boundary) {
            if (findComfyWorkflowActions(parent))
                return parent;
            parent = parent.parentElement;
        }
        return boundary;
    }
    /** Place the active left-hand region without moving a focused control on refresh. */
    leading(element) {
        if (element.parentElement !== this.bar)
            this.bar.prepend(element);
    }
    /** Keep the growing field strip independent of all native actions and overlays. */
    overrides(slot, element, width) {
        this.leading(slot);
        if (element.parentElement !== slot)
            slot.append(element);
        // Only native docking requires a pixel cap. Inline layout belongs to the frame.
        const cap = width === null ? '' : `${width}px`;
        if (element.style.maxWidth !== cap)
            element.style.maxWidth = cap;
    }
    /** Place our view commands after the queue group while respecting native sibling order. */
    action(button, kind) {
        let anchor = this.bar.querySelector(COMFY_QUEUE_TOGGLE);
        while (anchor && anchor.parentElement !== this.bar)
            anchor = anchor.parentElement;
        if (!anchor) {
            button.remove();
            return;
        }
        if (kind === 'canvas')
            anchor = this.bar.querySelector(':scope > .sugarcubes-masonry-toggle') ?? anchor;
        if (button.previousElementSibling !== anchor || button.parentElement !== this.bar)
            this.bar.insertBefore(button, anchor.nextSibling);
    }
}
/** Share one observer and deterministic order across independently mounted view commands. */
const views = new WeakMap();
/** Follow queue and action bar replacement, retaining original controls and listeners. */
export function mountToolbarAction(kind, button) {
    const document = button.ownerDocument;
    let owner = views.get(document);
    if (!owner) {
        const actions = new Map();
        const refresh = () => {
            const surface = toolbarSurface(document);
            for (const key of ['masonry', 'canvas']) {
                const action = actions.get(key);
                if (!action)
                    continue;
                if (surface)
                    surface.action(action, key);
                else
                    action.remove();
            }
        };
        const observer = new HostSurfaceObserver(document.body, COMFY_ACTION_BAR, refresh, {
            content: true,
        });
        owner = { actions, observer, refresh };
        views.set(document, owner);
    }
    const current = owner;
    const previous = current.actions.get(kind);
    if (previous !== button)
        previous?.remove();
    current.actions.set(kind, button);
    current.refresh();
    return () => {
        button.remove();
        if (current.actions.get(kind) !== button)
            return;
        current.actions.delete(kind);
        if (current.actions.size === 0) {
            current.observer.disconnect();
            views.delete(document);
        }
        else
            current.refresh();
    };
}
