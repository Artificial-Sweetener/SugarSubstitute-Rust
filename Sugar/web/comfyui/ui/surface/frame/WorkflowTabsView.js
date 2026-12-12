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
/** Present stable Microsoft Fluent workflow tabs while Comfy retains workflow actions. */
import { menuSurface } from '../../menus/MenuDispatcher.js';
import { createWorkflowTab, createWorkflowTablist, createButton, workflowTabAccessorySlot, } from '../appearance/ControlFactory.js';
import { ContextMenu } from '../../menus/ContextMenu.js';
import { slotOffsets } from '../../interaction/reorder/ReorderSlots.js';
import { workflowTabAtOffset } from './WorkflowTabGeometry.js';
import { scrollWheelDistance } from '../ScrollWheelDistance.js';
import { WorkflowTabPointerDrag } from './WorkflowTabPointerDrag.js';
/** Retain keyed controls, literal titles, native keyboard navigation and one-shot activity animation. */
export class WorkflowTabsView {
    document;
    actions;
    viewport;
    element;
    #tabs = new Map();
    #menu;
    #order = [];
    #drag;
    #projecting = false;
    #selection = '';
    #widths = [];
    #menuRequest = 0;
    #menuTarget = null;
    #paintKey = '';
    #orbVisible = true;
    /** The tab a middle press landed on; only a release on that same tab closes it. */
    #middlePress = null;
    /** Bind interaction intents without retaining host workflow objects in presentation. */
    constructor(document, actions, viewport) {
        this.document = document;
        this.actions = actions;
        this.viewport = viewport;
        this.element = createWorkflowTablist(document);
        this.#menu = new ContextMenu(document);
        this.#drag = new WorkflowTabPointerDrag(viewport, this.element, (from, to) => actions.reorder(from, to), (error) => actions.report(error), () => this.#updateOrbAdjacency(), () => this.#widths);
        this.element.setAttribute('aria-label', 'Workflows');
        this.viewport.addEventListener('scroll', this.#scrolled);
        this.viewport.addEventListener('wheel', this.#wheel, { passive: false });
        this.#releaseMenu?.();
        this.#releaseMenu = menuSurface(this.viewport, this.offerReopen);
        for (const type of ['pointerup', 'mouseup'])
            document.addEventListener(type, this.#released);
    }
    /** Update values in place and animate only a newly accepted unread transition. */
    update(tabs, unread, animate = true) {
        const activity = tabs.map((tab) => unread(tab.id) && !tab.selected);
        const paintKey = JSON.stringify([tabs, activity]);
        if (paintKey === this.#paintKey)
            return;
        this.#paintKey = paintKey;
        const positions = this.#drag.beforeUpdate(tabs.map((tab) => `sc-workflow-${tab.id}`));
        this.#projecting = true;
        this.#order = tabs;
        const open = new Set(tabs.map((tab) => tab.id));
        if (this.#menuTarget && !open.has(this.#menuTarget)) {
            this.#menuRequest++;
            this.#menuTarget = null;
            this.#menu.close();
        }
        for (const [id, view] of this.#tabs)
            if (!open.has(id)) {
                view.element.remove();
                this.#tabs.delete(id);
            }
        for (const [index, tab] of tabs.entries()) {
            let view = this.#tabs.get(tab.id);
            if (!view) {
                view = this.#create(tab.id);
                this.#tabs.set(tab.id, view);
            }
            if (view.title.textContent !== tab.title)
                view.title.textContent = tab.title;
            view.element.title = tab.title;
            view.element.toggleAttribute('data-modified', tab.modified);
            const nextUnread = activity[index] ?? false;
            view.element.toggleAttribute('data-unread', nextUnread);
            if (nextUnread && !view.unread && animate)
                view.element.setAttribute('data-shimmer', '');
            if (!nextUnread)
                view.element.removeAttribute('data-shimmer');
            view.unread = nextUnread;
            const current = this.element.children.item(index);
            if (current !== view.element)
                this.element.insertBefore(view.element, current);
            if (tab.selected)
                this.element.activeid = view.element.id;
        }
        this.#projecting = false;
        this.#drag.afterUpdate([...this.element.children].filter((element) => element instanceof HTMLElement), positions);
        const selected = tabs.findIndex((tab) => tab.selected);
        const selection = `${tabs[selected]?.id ?? ''}:${String(selected)}`;
        if (selection !== this.#selection) {
            this.#selection = selection;
            if (!this.#drag.active)
                this.#revealSelected(selected);
        }
        this.#updateOrbAdjacency();
    }
    /** Reveal newly selected or reordered tabs without changing scroll position on activity refresh. */
    #revealSelected(index) {
        const width = this.viewport.clientWidth;
        if (index < 0 || width <= 0)
            return;
        const starts = slotOffsets(this.#widths);
        const left = starts[index] ?? 0;
        const right = starts[index + 1] ?? left;
        if (left < this.viewport.scrollLeft)
            this.viewport.scrollLeft = left;
        else if (right > this.viewport.scrollLeft + width)
            this.viewport.scrollLeft = Math.max(0, right - width);
    }
    /** Keep selection and the orb cutout aligned after the enclosing strip changes width. */
    resize(widths) {
        this.#drag.cancelForResize();
        this.#widths = widths;
        if (!this.#drag.active)
            this.#revealSelected(this.#order.findIndex((tab) => tab.selected));
        this.#updateOrbAdjacency();
    }
    /** Retire orb geometry in Plugin Mode while keeping the same tab and drag owners. */
    setOrbVisible(visible) {
        if (this.#orbVisible === visible)
            return;
        this.#drag.cancelForResize();
        this.#orbVisible = visible;
        this.viewport.toggleAttribute('data-sc-orb-hidden', !visible);
        this.#updateOrbAdjacency();
    }
    /** Preserve captured pointer alignment when endpoint arrows change the viewport allocation. */
    refreshScrollLayout() {
        this.#drag.viewportChanged();
        this.#updateOrbAdjacency();
    }
    /** Project scroll position without rebuilding controls or changing selected workflow policy. */
    #scrolled = () => this.#updateOrbAdjacency();
    /** Scroll horizontally using either wheel axis and normalize line and page deltas. */
    #wheel = (event) => {
        if (this.viewport.scrollWidth <= this.viewport.clientWidth)
            return;
        event.preventDefault();
        this.viewport.scrollLeft += scrollWheelDistance(event, 'horizontal', this.viewport.clientWidth);
    };
    /** Keep the cutout aligned to the orb when the tab strip scrolls or reorders. */
    #updateOrbAdjacency() {
        if (this.#drag.active)
            return;
        const index = workflowTabAtOffset(this.#widths, Math.max(0, this.viewport.scrollLeft));
        const left = slotOffsets(this.#widths)[index] ?? 0;
        const adjacent = !this.#orbVisible ||
            this.viewport.hasAttribute('data-sc-overflow') ||
            this.viewport.hasAttribute('data-sc-natural-tabs')
            ? undefined
            : this.#order[index]?.id;
        for (const [id, tab] of this.#tabs) {
            tab.element.toggleAttribute('data-orb-adjacent', id === adjacent);
            if (id === adjacent)
                tab.element.style.setProperty('--sc-tab-cutout-x', `${String(-17 + this.viewport.scrollLeft - left)}px`);
        }
    }
    /** The tabs in order, for previews drawn over the strip. */
    get tabElements() {
        return this.#order.flatMap((tab) => this.#tabs.get(tab.id)?.element ?? []);
    }
    /** The width each tab is given. */
    get widths() {
        return this.#widths;
    }
    /** Release floating interaction and official Fluent focus bindings through normal disconnection. */
    dispose() {
        this.#menuRequest++;
        this.#drag.dispose();
        this.#menu.close();
        this.viewport.removeEventListener('scroll', this.#scrolled);
        this.viewport.removeEventListener('wheel', this.#wheel);
        this.#releaseMenu?.();
        this.#releaseMenu = undefined;
        for (const type of ['pointerup', 'mouseup'])
            this.document.removeEventListener(type, this.#released);
        this.element.remove();
        this.#tabs.clear();
    }
    /** Undo the latest close; offered on every tab's menu and on empty tab-bar space. */
    #reopenEntry() {
        return {
            label: 'Reopen Closed Workflow',
            disabled: !this.actions.reopenAvailable(),
            select: () => this.#run(() => this.actions.reopen()),
        };
    }
    /**
     * Offer reopening alone at a context press on empty tab-bar space; tabs open their own menu.
     * The frame calls this for the empty part of its bar beside the strip.
     */
    #releaseMenu;
    offerReopen = (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.#menuRequest++;
        this.#menuTarget = null;
        this.#menu.open({
            label: 'Workflow tabs',
            focusReturn: this.document.getElementById(this.element.activeid),
            returnFocusOnSelect: false,
            anchor: { kind: 'pointer', x: event.clientX, y: event.clientY },
            entries: [this.#reopenEntry()],
        });
    };
    /** Forget a middle press once its button is released anywhere, after the tab saw the release. */
    #released = (event) => {
        if (event instanceof MouseEvent && event.button === 1)
            this.#middlePress = null;
    };
    /** Create one official tab with a reserved close slot and literal title content. */
    #create(id) {
        const element = createWorkflowTab(this.document);
        element.id = `sc-workflow-${id}`;
        element.setAttribute('value', element.id);
        element.draggable = false;
        // Fluent also emits change when mounting background tabs; only interaction loads a workflow.
        element.addEventListener('focusin', (event) => {
            if (event.target === element &&
                !this.#projecting &&
                id !== this.#order.find((tab) => tab.selected)?.id)
                this.#run(() => this.actions.activate(id));
        });
        element.addEventListener('click', (event) => {
            if (event.button === 0)
                element.focus({ preventScroll: true });
        });
        const title = this.document.createElement('span');
        title.className = 'sc-workflow-title';
        const shimmer = this.document.createElement('span');
        shimmer.className = 'sc-workflow-shimmer';
        shimmer.slot = workflowTabAccessorySlot(this.document, 'start');
        shimmer.setAttribute('aria-hidden', 'true');
        const close = createButton(this.document);
        close.className = 'sc-workflow-close';
        close.slot = workflowTabAccessorySlot(this.document, 'end');
        close.textContent = '×';
        close.setAttribute('appearance', 'subtle');
        close.setAttribute('aria-label', 'Close workflow');
        close.addEventListener('click', (event) => {
            event.stopPropagation();
            this.#run(() => this.actions.close(id));
        });
        close.addEventListener('focusin', (event) => event.stopPropagation());
        // Fluent selects a tab on focus; a context or middle press must preserve the active workflow.
        for (const type of ['pointerdown', 'mousedown'])
            element.addEventListener(type, (event) => {
                if (!(event instanceof MouseEvent) || (event.button !== 1 && event.button !== 2))
                    return;
                event.preventDefault();
                event.stopPropagation();
                if (event.button === 1)
                    this.#middlePress = id;
            });
        // A middle click closes the tab it was pressed and released on. A release that ends a
        // gesture begun elsewhere, such as a middle-button pan of the canvas, closes nothing.
        // Cancelling the pointer press suppresses the browser's mouse events for that press, so the
        // release is taken from whichever of the two families the host delivers; the press is
        // consumed by the first, and embedded hosts may omit auxclick altogether.
        for (const type of ['pointerup', 'mouseup'])
            element.addEventListener(type, (event) => {
                if (!(event instanceof MouseEvent) || event.button !== 1)
                    return;
                event.preventDefault();
                const pressed = this.#middlePress;
                this.#middlePress = null;
                if (pressed === id)
                    this.#run(() => this.actions.close(id));
            });
        menuSurface(element, (event) => {
            event.preventDefault();
            event.stopPropagation();
            void this.#openMenu(id, element, event);
        });
        element.addEventListener('keydown', (event) => {
            if (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                const from = this.#order.findIndex((tab) => tab.id === id);
                const to = from + (event.key === 'ArrowLeft' ? -1 : 1);
                if (to >= 0 && to < this.#order.length)
                    this.#run(() => this.actions.reorder(from, to));
            }
        });
        element.addEventListener('animationend', () => element.removeAttribute('data-shimmer'));
        element.addEventListener('animationcancel', () => element.removeAttribute('data-shimmer'));
        element.append(shimmer, title, close);
        return { element, title, close, unread: false };
    }
    /** Keep shared dismissal authoritative while Comfy lazily publishes the requested tab's actions. */
    async #openMenu(id, element, event) {
        const request = ++this.#menuRequest;
        this.#menuTarget = id;
        const options = {
            label: 'Workflow actions',
            trigger: element,
            focusReturn: this.document.getElementById(this.element.activeid),
            returnFocusOnSelect: false,
            anchor: { kind: 'pointer', x: event.clientX, y: event.clientY },
        };
        this.#menu.open({
            ...options,
            entries: [{ label: 'Loading workflow actions…', disabled: true }],
        });
        try {
            const entries = await this.actions.menu(id);
            if (request === this.#menuRequest && element.isConnected && this.#menu.isOpen())
                this.#menu.updateEntries([
                    ...entries,
                    ...(entries.length ? [{ label: '', separator: true }] : []),
                    this.#reopenEntry(),
                ]);
        }
        catch (error) {
            if (request === this.#menuRequest)
                this.#menu.close();
            this.actions.report(error);
        }
    }
    /** Report host action failure without resetting any workflow or canvas state. */
    #run(action) {
        try {
            action();
        }
        catch (error) {
            this.actions.report(error);
        }
    }
}
