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
/** Present a Comfy-styled tooltip for one SugarCubes-owned toolbox action. */
import { comfyRekaTooltip, comfyTooltipClass, comfyTooltipSelector, } from '../core/ComfyTooltipParts.js';
import { pointerTooltipOrigin } from '../surface/appearance/PointerTooltipPlacement.js';
import { comfyControlClass } from '../core/ComfyControlClasses.js';
const TOOLTIP_ATTRIBUTE = 'data-sugarcubes-toolbox-tooltip';
/** Own hover, focus, positioning, and cleanup for one portalled action tooltip. */
export class ComfyToolboxTooltipPresenter {
    #document;
    #target = null;
    #label = '';
    #tooltip = null;
    /** Bind tooltip presentation to the current browser document. */
    constructor(document) {
        this.#document = document;
    }
    /** Attach one literal label to a toolbox action. */
    bind(target, label) {
        if (this.#target === target && this.#label === label)
            return;
        this.clear();
        this.#target = target;
        this.#label = label;
        target.addEventListener('pointerenter', this.#show);
        target.addEventListener('pointerleave', this.#hide);
        target.addEventListener('focus', this.#show);
        target.addEventListener('blur', this.#hide);
        target.addEventListener('click', this.#hide);
    }
    /** Remove the active tooltip and its target listeners. */
    clear() {
        this.#hide();
        this.#target?.removeEventListener('pointerenter', this.#show);
        this.#target?.removeEventListener('pointerleave', this.#hide);
        this.#target?.removeEventListener('focus', this.#show);
        this.#target?.removeEventListener('blur', this.#hide);
        this.#target?.removeEventListener('click', this.#hide);
        this.#target = null;
        this.#label = '';
    }
    /** Release all owned browser state. */
    dispose() {
        this.clear();
    }
    /** Mount the same semantic DOM classes used by Comfy's PrimeVue tooltips. */
    #show = (event) => {
        if (!this.#target || this.#tooltip)
            return;
        const tooltip = this.#document.createElement('div');
        tooltip.setAttribute(TOOLTIP_ATTRIBUTE, '');
        tooltip.setAttribute('role', 'tooltip');
        tooltip.className = `${comfyTooltipClass.root} ${comfyControlClass.component} ${comfyTooltipClass.top}`;
        tooltip.style.position = 'fixed';
        tooltip.style.display = 'block';
        tooltip.style.zIndex = '110000';
        tooltip.style.pointerEvents = 'none';
        const arrow = this.#document.createElement('div');
        arrow.className = comfyTooltipClass.arrow;
        const text = this.#document.createElement('div');
        text.className = comfyTooltipClass.text;
        text.textContent = this.#label;
        tooltip.append(arrow, text);
        this.#document.body.append(tooltip);
        if (this.#document.querySelector(comfyRekaTooltip.owner) && !isPainted(this.#document, text)) {
            // A host whose tooltips are Reka's has no PrimeVue tooltip styles; its own tooltip component
            // draws with these classes.
            tooltip.className = comfyRekaTooltip.look;
            arrow.remove();
        }
        this.#tooltip = tooltip;
        if (event.type === 'pointerenter' &&
            event instanceof MouseEvent &&
            this.#document.defaultView) {
            arrow.remove();
            tooltip.style.padding = tooltip.classList.contains(comfyTooltipClass.root) ? '0' : '';
            const { innerWidth: width, innerHeight: height } = this.#document.defaultView;
            const point = pointerTooltipOrigin(event.clientX, event.clientY, tooltip.getBoundingClientRect(), { width, height });
            tooltip.style.left = String(point.left) + 'px';
            tooltip.style.top = String(point.top) + 'px';
        }
        else
            this.#position();
        this.#document.defaultView?.addEventListener('resize', this.#hide);
        this.#document.defaultView?.addEventListener('scroll', this.#hide, true);
    };
    /** Position above the action when space permits and below it otherwise. */
    #position() {
        if (!this.#target || !this.#tooltip)
            return;
        const anchor = this.#target.getBoundingClientRect();
        const tooltip = this.#tooltip;
        const windowRef = this.#document.defaultView;
        const viewportWidth = windowRef?.innerWidth ?? this.#document.documentElement.clientWidth;
        const tooltipWidth = tooltip.offsetWidth;
        const tooltipHeight = tooltip.offsetHeight;
        const left = Math.max(4, Math.min(anchor.left + anchor.width / 2 - tooltipWidth / 2, viewportWidth - tooltipWidth - 4));
        const topPosition = anchor.top - tooltipHeight - 4;
        const placeAbove = topPosition >= 4;
        const arrow = tooltip.querySelector(comfyTooltipSelector.arrow);
        if (arrow) {
            tooltip.classList.toggle(comfyTooltipClass.top, placeAbove);
            tooltip.classList.toggle(comfyTooltipClass.bottom, !placeAbove);
        }
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${placeAbove ? topPosition : anchor.bottom + 4}px`;
        if (arrow)
            arrow.style.left = `${anchor.left + anchor.width / 2 - left}px`;
    }
    /** Remove one transient tooltip and its viewport listeners. */
    #hide = () => {
        this.#tooltip?.remove();
        this.#tooltip = null;
        this.#document.defaultView?.removeEventListener('resize', this.#hide);
        this.#document.defaultView?.removeEventListener('scroll', this.#hide, true);
    };
}
/** Whether the host's stylesheet gives this element a fill of its own. */
function isPainted(document, element) {
    const fill = document.defaultView?.getComputedStyle(element).backgroundColor ?? '';
    return fill !== '' && fill !== 'transparent' && fill !== 'rgba(0, 0, 0, 0)';
}
