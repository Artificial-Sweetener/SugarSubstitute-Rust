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
/** Own detached, bounded popup geometry and lifecycle without participating in application layout. */
import { applyOwnedTheme } from '../surface/appearance/ThemeService.js';
import { readOwnedDarkTheme } from '../surface/appearance/OwnedColorScheme.js';
/** Raise an already mounted host surface without reparenting Vue-owned DOM. */
export function raiseHostSurface(element) {
    if (element.hasAttribute('popover') || typeof element.showPopover !== 'function')
        return () => undefined;
    element.setAttribute('popover', 'manual');
    element.showPopover();
    return () => {
        if (element.isConnected)
            element.hidePopover();
        element.removeAttribute('popover');
    };
}
/** Keep browser transport and native ancestry restoration under the shared floating owner. */
export function createFloatingPlane(element) {
    const surface = new FloatingSurface(element);
    let origin = null;
    return {
        /** Retain host ancestry before entering the browser top layer. */
        show() {
            const parent = element.parentElement;
            if (parent && parent !== element.ownerDocument.body)
                origin = parent;
            surface.open({
                anchor: { kind: 'pointer', x: 0, y: 0 },
                viewport: true,
                dismiss: () => undefined,
            });
        },
        /** Retain native connectivity so an inactive plane can reopen. */
        hide() {
            surface.close();
            origin?.append(element);
        },
        /** Retire transport without restoring a renderer that is being destroyed. */
        dispose() {
            surface.close();
            origin = null;
        },
    };
}
/** Whether two anchors place a surface at the same spot. */
export function sameFloatingAnchor(first, second) {
    if (first.kind === 'pointer' || second.kind === 'pointer')
        return (first.kind === 'pointer' &&
            second.kind === 'pointer' &&
            first.x === second.x &&
            first.y === second.y);
    return (first.kind === second.kind &&
        first.bounds.left === second.bounds.left &&
        first.bounds.top === second.bounds.top &&
        first.bounds.right === second.bounds.right &&
        first.bounds.bottom === second.bounds.bottom);
}
/** Keep all popup kinds within the viewport while preferring their natural opening direction. */
export function floatingPosition(anchor, width, height, viewportWidth, viewportHeight, reserveRight = 0) {
    const gap = 4;
    let left = anchor.kind === 'pointer' ? anchor.x : anchor.bounds.left;
    let top = anchor.kind === 'pointer' ? anchor.y : anchor.bounds.bottom + gap;
    if (anchor.kind === 'submenu') {
        left = anchor.bounds.right - gap;
        top = anchor.bounds.top;
        if (left + width > viewportWidth - gap)
            left = anchor.bounds.left - width + gap;
    }
    else if (anchor.kind === 'below' && top + height > viewportHeight - gap)
        top = anchor.bounds.top - height - gap;
    if (anchor.kind === 'pointer' && reserveRight > 0)
        left = Math.min(left, Math.max(gap, viewportWidth - width - reserveRight - gap));
    return {
        left: Math.max(gap, Math.min(left, viewportWidth - width - gap)),
        top: Math.max(gap, Math.min(top, viewportHeight - height - gap)),
    };
}
/** Own one top-layer surface, including a fixed body portal when popovers are unavailable. */
export class FloatingSurface {
    #document;
    element;
    #options = null;
    #anchorElement = null;
    #observer = null;
    /** Bind a feature-owned content element to the shared floating boundary. */
    constructor(element) {
        this.element = element;
        this.#document = element.ownerDocument;
        element.dataset.scFloatingSurface = '';
        element.setAttribute('popover', 'manual');
        // Geometry is an invariant even before styles load or when feature styles are absent.
        for (const [name, value] of Object.entries({
            position: 'fixed',
            inset: 'auto',
            margin: '0',
            'box-sizing': 'border-box',
            'max-width': 'calc(100vw - 8px)',
            'max-height': 'calc(100vh - 8px)',
            'z-index': '100000',
        }))
            element.style.setProperty(name, value, 'important');
    }
    /** Attach content outside every feature container and position it before accepting interaction. */
    open(options) {
        this.close();
        this.#options = options;
        this.#anchorElement =
            options.anchorElement ??
                (options.anchor.kind === 'pointer' && typeof this.#document.elementFromPoint === 'function'
                    ? this.#document.elementFromPoint(options.anchor.x, options.anchor.y)
                    : null);
        if (!options.viewport)
            this.element.style.pointerEvents = 'auto';
        this.#document.body.append(this.element);
        applyOwnedTheme(this.element, readOwnedDarkTheme(this.#document));
        if (typeof this.element.showPopover === 'function')
            this.element.showPopover();
        this.reposition();
        const windowRef = this.#document.defaultView;
        if (windowRef?.ResizeObserver) {
            this.#observer = new windowRef.ResizeObserver(() => this.reposition());
            this.#observer.observe(this.element);
        }
        this.#document.addEventListener('pointerdown', this.#outside, true);
        this.#document.addEventListener('scroll', this.#scroll, true);
        windowRef?.addEventListener('resize', this.#dismiss);
        this.element.addEventListener('pointerdown', this.#stop);
        this.element.addEventListener('wheel', this.#stop);
        this.element.addEventListener('contextmenu', this.#context);
    }
    /** Reconcile geometry when popup content changes without moving surrounding content. */
    reposition() {
        if (!this.#options)
            return;
        if (this.#options.viewport) {
            for (const [name, value] of Object.entries({
                left: '0',
                top: '0',
                width: '100vw',
                height: '100vh',
                'max-width': 'none',
                'max-height': 'none',
            }))
                this.element.style.setProperty(name, value, 'important');
            return;
        }
        const windowRef = this.#document.defaultView;
        this.element.style.setProperty('max-height', this.#options.maxHeight === undefined
            ? 'calc(100vh - 8px)'
            : `${Math.max(0, Math.min(this.#options.maxHeight, (windowRef?.innerHeight ?? this.#document.documentElement.clientHeight) - 8))}px`, 'important');
        const rect = this.element.getBoundingClientRect();
        const position = floatingPosition(this.#options.anchor, rect.width, rect.height, windowRef?.innerWidth ?? this.#document.documentElement.clientWidth, windowRef?.innerHeight ?? this.#document.documentElement.clientHeight, this.#options.reserveRight ? rect.width : 0);
        this.element.style.setProperty('left', `${String(position.left)}px`, 'important');
        this.element.style.setProperty('top', `${String(position.top)}px`, 'important');
    }
    /** Release all observers, listeners and top-layer state without invoking feature callbacks. */
    close() {
        this.#observer?.disconnect();
        this.#observer = null;
        if (this.element.isConnected && typeof this.element.hidePopover === 'function')
            this.element.hidePopover();
        applyOwnedTheme(this.element, null);
        this.element.remove();
        this.#document.removeEventListener('pointerdown', this.#outside, true);
        this.#document.removeEventListener('scroll', this.#scroll, true);
        this.#document.defaultView?.removeEventListener('resize', this.#dismiss);
        this.element.removeEventListener('pointerdown', this.#stop);
        this.element.removeEventListener('wheel', this.#stop);
        this.element.removeEventListener('contextmenu', this.#context);
        this.#options = null;
        this.#anchorElement = null;
    }
    /** Dismiss only interactions outside the complete owning popup tree. */
    #outside = (event) => {
        if (event.target instanceof Node && !this.#contains(event.target))
            this.#dismiss();
    };
    /** Dismiss on scrolling that moves the anchor; scrolling elsewhere does not move the surface's place. */
    #scroll = (event) => {
        const target = event.target;
        if (target instanceof Node && this.#contains(target))
            return;
        const anchor = this.#anchorElement;
        if (anchor?.isConnected && target instanceof Element && !target.contains(anchor))
            return;
        this.#dismiss();
    };
    /** Let the feature decide how dismissal changes its state. */
    #dismiss = () => this.#options?.dismiss();
    /** Prevent host graph controls from receiving popup input. */
    #stop = (event) => event.stopPropagation();
    /** Prevent a browser-native menu from replacing an owned menu. */
    #context = (event) => {
        event.preventDefault();
        event.stopPropagation();
    };
    /** Include sibling submenu portals and the originating action in outside-click ownership. */
    #contains(target) {
        return this.element.contains(target) || (this.#options?.containsTarget?.(target) ?? false);
    }
}
