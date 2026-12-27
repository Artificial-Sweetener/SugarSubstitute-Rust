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
/** Adapt identified native toolbar wrappers to the Substitute row without moving Vue-owned controls. */
import { observeToolbar, toolbarSurface } from '../../core/ToolbarSurface.js';
import { COMFY_WORKFLOW_ACTIONS, findComfyActionBarCard, } from '../../core/ComfyToolbarLandmarks.js';
import { COMFY_SPLITTER_PANEL } from '../../core/ComfyGraphContainer.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';
import { relocateControl } from '../../core/ControlPlacement.js';
import { substituteToolbarCss } from './SubstituteToolbarStyles.js';
const EXTENSIONS_ICON = '[class~="icon-[comfy--extensions-blocks]"]';
/** Mark reversible native frame boundaries without adding graph or widget discovery. */
export class SubstituteToolbarLayout {
    document;
    frame;
    progress;
    #stopToolbar;
    #presence;
    #style;
    #size;
    #bar = null;
    #marked = new Map();
    /**
     * Observe native toolbar controls, including the manager's independently mounted button.
     *
     * The frame's generation progress tracks sit on the toolbar row's bottom edge, matching the
     * Substitute shell; they return to the frame whenever no toolbar row is identified.
     */
    constructor(document, frame, progress) {
        this.document = document;
        this.frame = frame;
        this.progress = progress;
        this.#style = document.createElement('style');
        this.#style.textContent = substituteToolbarCss;
        document.head.append(this.#style);
        const Observer = document.defaultView?.ResizeObserver;
        this.#size = Observer ? new Observer(this.#reveal) : null;
        document.addEventListener('focusin', this.#reveal);
        document.addEventListener('wheel', this.#scroll, { passive: false });
        this.#stopToolbar = observeToolbar(document, () => this.#reconcile(), 'workspace');
        this.#presence = new HostSurfaceObserver(document.body, `${COMFY_WORKFLOW_ACTIONS},${EXTENSIONS_ICON}`, () => this.#reconcile());
        this.#reconcile();
    }
    /** Restore every native wrapper when Substitute mode or its frame mount is retired. */
    dispose() {
        this.#stopToolbar();
        this.#presence.disconnect();
        this.#size?.disconnect();
        this.#bar = null;
        this.document.removeEventListener('focusin', this.#reveal);
        this.document.removeEventListener('wheel', this.#scroll);
        if (this.progress.parentElement !== this.frame)
            relocateControl(this.progress, this.frame);
        for (const [element, attribute] of this.#marked)
            element.removeAttribute(attribute);
        this.#marked.clear();
        this.#style.remove();
    }
    /** A resize can clip the focused action without another focus event. */
    #reveal = () => {
        const target = this.document.activeElement;
        const bar = this.#bar;
        if (bar &&
            target instanceof HTMLElement &&
            bar.contains(target) &&
            bar.scrollWidth > bar.clientWidth)
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    /** Use a vertical wheel only over the overflow row where no field owns it. */
    #scroll = (event) => {
        if (event.defaultPrevented ||
            event.ctrlKey ||
            event.shiftKey ||
            event.deltaX ||
            !(event.target instanceof Element))
            return;
        const bar = this.#bar;
        if (!bar ||
            !bar.contains(event.target) ||
            bar.scrollWidth <= bar.clientWidth ||
            event.target.closest('input,textarea,[role="slider"],[role="spinbutton"]'))
            return;
        bar.scrollLeft += event.deltaY;
        event.preventDefault();
    };
    /** Identify the shared native row structurally and release marks on replaced surfaces. */
    #reconcile() {
        const next = new Map();
        const surface = toolbarSurface(this.document);
        const bar = surface?.bar ?? null;
        if (bar !== this.#bar) {
            this.#size?.disconnect();
            this.#bar = bar;
            if (bar)
                this.#size?.observe(bar);
        }
        const row = surface?.workflow();
        if (row)
            next.set(row.selector, 'data-sc-workflow-selector');
        if (bar && surface) {
            next.set(bar, 'data-sc-substitute-toolbar');
            const card = findComfyActionBarCard(bar);
            if (card)
                next.set(card, 'data-sc-substitute-toolbar-card');
            // The Manager's Extensions button sits in a wrapper beside the action bar, or inside the
            // bar itself on newer frontends; the frame hides only that button's own box.
            const extensions = bar.parentElement?.querySelector(EXTENSIONS_ICON)?.closest('button');
            if (extensions) {
                next.set(extensions, 'data-sc-substitute-extensions');
                if (!bar.contains(extensions) && extensions.parentElement)
                    next.set(extensions.parentElement, 'data-sc-substitute-extensions-wrapper');
            }
            if (row) {
                const { line, action: workflow } = row;
                next.set(line, 'data-sc-substitute-toolbar-line');
                // Newer frontends nest the row in wrappers of their own inside the menu; the frame docks
                // the menu and flattens every wrapper, so the row keeps one look on every host form.
                const menu = surface.workspaceMenu;
                if (menu && menu !== line && menu.contains(line)) {
                    next.set(menu, 'data-sc-substitute-toolbar-menu');
                    if (menu.parentElement?.matches(COMFY_SPLITTER_PANEL))
                        next.set(menu.parentElement, 'data-sc-substitute-toolbar-panel');
                    for (let wrapper = line.parentElement; wrapper && wrapper !== menu; wrapper = wrapper.parentElement)
                        next.set(wrapper, 'data-sc-substitute-toolbar-wrapper');
                }
                const workflowColumn = [...line.children].find((child) => child.contains(workflow));
                if (workflowColumn instanceof HTMLElement)
                    next.set(workflowColumn, 'data-sc-substitute-workflow-column');
                let column = bar;
                while (column.parentElement && column.parentElement !== line) {
                    column = column.parentElement;
                    if (column.parentElement !== line && !next.has(column))
                        next.set(column, 'data-sc-substitute-toolbar-wrapper');
                }
                next.set(column, 'data-sc-substitute-toolbar-column');
            }
        }
        const line = [...next].find(([, attribute]) => attribute === 'data-sc-substitute-toolbar-line');
        const progressParent = line?.[0] ?? this.frame;
        if (this.progress.parentElement !== progressParent)
            relocateControl(this.progress, progressParent);
        for (const [element, attribute] of this.#marked)
            if (next.get(element) !== attribute)
                element.removeAttribute(attribute);
        this.#marked.clear();
        for (const [element, attribute] of next) {
            if (!element.hasAttribute(attribute))
                element.setAttribute(attribute, '');
            this.#marked.set(element, attribute);
        }
    }
}
