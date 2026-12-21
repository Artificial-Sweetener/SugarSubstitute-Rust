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
import { COMFY_QUEUE_TOGGLE, COMFY_TOOLBAR_MOUNTS, locateComfyToolbar, workflowRow, } from './ComfyToolbarLandmarks.js';
import { relocateControl } from './ControlPlacement.js';
import { HostSurfaceObserver } from './HostSurfaceObserver.js';
/** Keep mount discovery off warm command and input paths while a consumer is attached. */
const bindings = new WeakMap();
/** Resolve the active graph once per native chrome change. */
function resolve(mounts) {
    const location = locateComfyToolbar(mounts);
    return location.status === 'ready'
        ? { status: 'ready', surface: new ToolbarSurface(location.graph, location.bar) }
        : location;
}
/** Expose a bounded diagnostic for missing or conflicting host mounts. */
export function toolbarBinding(document) {
    return (bindings.get(document)?.binding ??
        resolve([...document.querySelectorAll(COMFY_TOOLBAR_MOUNTS)]));
}
/** A scoped caller may reject an active bar but cannot choose a different one. */
export function toolbarSurface(scope) {
    if (!scope)
        return null;
    const binding = toolbarBinding(scope instanceof HTMLElement ? scope.ownerDocument : scope);
    return binding.status === 'ready' && scope.contains(binding.surface.bar) ? binding.surface : null;
}
/** Comfy retains the bar, its reactive children, their order, and all popup anchors. */
export class ToolbarSurface {
    graph;
    bar;
    workspaceMenu;
    constructor(graph, bar) {
        this.graph = graph;
        this.bar = bar;
        const menu = bar.closest('.sc-output-workspace-topmenu');
        this.workspaceMenu = graph.contains(menu) ? menu : null;
    }
    /** Pair workflow actions and progress without searching unrelated rows. */
    workflow() {
        return workflowRow(this.bar, this.graph);
    }
    /** Keep a duplicate queue anchor unavailable instead of choosing by document order. */
    queue() {
        const candidates = this.bar.querySelectorAll(COMFY_QUEUE_TOGGLE);
        const [button] = candidates;
        return candidates.length === 1 && button instanceof HTMLButtonElement ? button : null;
    }
    /** Place the active left-hand region without moving a focused control on refresh. */
    leading(element) {
        if (element.parentElement !== this.bar)
            relocateControl(element, this.bar, this.bar.firstChild);
    }
    /** Keep the growing field strip independent of all native actions and overlays. */
    overrides(slot, element, width) {
        this.leading(slot);
        if (element.parentElement !== slot)
            relocateControl(element, slot);
        // Only native docking requires a pixel cap. Inline layout belongs to the frame.
        const cap = width === null ? '' : `${width}px`;
        if (element.style.maxWidth !== cap)
            element.style.maxWidth = cap;
    }
    /** Place our view commands after the queue group while respecting native sibling order. */
    action(button, kind) {
        let anchor = this.queue();
        while (anchor && anchor.parentElement !== this.bar)
            anchor = anchor.parentElement;
        if (!anchor) {
            button.remove();
            return;
        }
        if (kind === 'canvas')
            anchor = this.bar.querySelector(':scope > .sugarcubes-masonry-toggle') ?? anchor;
        if (button.previousElementSibling !== anchor || button.parentElement !== this.bar)
            relocateControl(button, this.bar, anchor.nextSibling);
    }
}
/** Own one invalidation subscription per document until the final toolbar client retires. */
class ToolbarOwner {
    document;
    listeners = new Set();
    #observer;
    #mounts;
    #ancestors = new WeakSet();
    binding;
    /** Track candidate ancestry so input and popup attribute changes do no discovery work. */
    constructor(document) {
        this.document = document;
        this.#mounts = new Set(document.querySelectorAll(COMFY_TOOLBAR_MOUNTS));
        this.binding = this.#read();
        this.#observer = new HostSurfaceObserver(document.body, COMFY_TOOLBAR_MOUNTS, (changes) => {
            for (const change of changes) {
                if (change.kind === 'removed' || !change.element.matches(COMFY_TOOLBAR_MOUNTS))
                    this.#mounts.delete(change.element);
                else
                    this.#mounts.add(change.element);
            }
            const previous = this.binding;
            this.binding = this.#read();
            if (previous.status === 'ready' &&
                this.binding.status === 'ready' &&
                previous.surface.bar === this.binding.surface.bar &&
                previous.surface.graph === this.binding.surface.graph &&
                !changes.some((change) => change.relocated &&
                    (change.element === previous.surface.bar ||
                        change.element === previous.surface.graph))) {
                // The canvas publishes the measured menu after a temporarily inert bar returns.
                if (previous.surface.workspaceMenu !== this.binding.surface.workspaceMenu) {
                    for (const notify of this.listeners)
                        notify(true);
                }
                else
                    this.binding = previous;
                return;
            }
            for (const notify of this.listeners)
                notify(false);
        }, {
            attributes: ['hidden', 'inert', 'aria-hidden', 'style', 'class', 'id'],
            attributeSurface: (target) => target instanceof HTMLElement &&
                (this.#ancestors.has(target) || target.matches(COMFY_TOOLBAR_MOUNTS))
                ? target
                : null,
        });
    }
    /** Include hidden candidates so that becoming visible can create or resolve ambiguity. */
    #read() {
        this.#ancestors = new WeakSet();
        for (const candidate of this.#mounts) {
            for (let node = candidate; node && node !== this.document.body; node = node.parentElement)
                this.#ancestors.add(node);
        }
        return resolve([...this.#mounts]);
    }
    /** Release the sole native observer with the final subscription. */
    dispose() {
        this.#observer.disconnect();
        bindings.delete(this.document);
    }
}
/** Subscribe to changes of the validated graph and bar, with independently disposable leases. */
export function observeToolbar(document, changed, scope = 'bar') {
    const owner = bindings.get(document) ?? new ToolbarOwner(document);
    bindings.set(document, owner);
    const notify = (menuOnly) => {
        if (!menuOnly || scope === 'workspace')
            changed();
    };
    owner.listeners.add(notify);
    return () => {
        if (owner.listeners.delete(notify) && !owner.listeners.size)
            owner.dispose();
    };
}
/** Retire local content observation before notifying the client of a new action region. */
export function observeToolbarContent(document, changed, observe) {
    let observer;
    const bind = () => {
        observer?.disconnect();
        const bar = toolbarSurface(document)?.bar;
        observer = bar ? observe(bar, changed) : undefined;
    };
    const stop = observeToolbar(document, () => {
        bind();
        changed();
    });
    bind();
    return () => {
        stop();
        observer?.disconnect();
        observer = undefined;
    };
}
/** One queue observer coordinates view ordering regardless of registration order. */
class ToolbarViews {
    document;
    actions = new Map();
    #stop;
    /** Refresh both commands together after a host replacement. */
    constructor(document) {
        this.document = document;
        this.#stop = observeToolbarContent(document, this.refresh, (bar, notify) => new HostSurfaceObserver(bar, COMFY_QUEUE_TOGGLE, notify));
    }
    /** Keep the same controls and listeners when a new queue slot becomes available. */
    refresh = () => {
        const surface = toolbarSurface(this.document);
        for (const key of ['masonry', 'canvas']) {
            const action = this.actions.get(key);
            if (!action)
                continue;
            if (surface)
                surface.action(action.button, key);
            else
                action.button.remove();
        }
    };
    /** Release observation when no view commands remain. */
    dispose() {
        this.#stop();
        views.delete(this.document);
    }
}
const views = new WeakMap();
/** Make the registration itself the generation token, including same-element remounts. */
export function mountToolbarAction(kind, button) {
    const document = button.ownerDocument;
    const owner = views.get(document) ?? new ToolbarViews(document);
    views.set(document, owner);
    const lease = { button };
    const previous = owner.actions.get(kind);
    if (previous && previous.button !== button)
        previous.button.remove();
    owner.actions.set(kind, lease);
    owner.refresh();
    return () => {
        if (owner.actions.get(kind) !== lease)
            return;
        owner.actions.delete(kind);
        button.remove();
        if (!owner.actions.size)
            owner.dispose();
        else
            owner.refresh();
    };
}
