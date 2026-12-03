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
/**
 * The parts of ComfyUI's tooltips. A host draws them with PrimeVue's directive or with its own
 * Reka tooltip component; each reader here answers for whichever one is on the page.
 */

/** PrimeVue classes shared by its mounted tooltips and the toolbox's styled tooltip elements. */
export const comfyTooltipClass = Object.freeze({
  root: 'p-tooltip',
  text: 'p-tooltip-text',
  arrow: 'p-tooltip-arrow',
  top: 'p-tooltip-top',
  bottom: 'p-tooltip-bottom',
});

/**
 * A Reka tooltip: a positioned wrapper holding the drawn tooltip, whose text is repeated in a
 * hidden copy that the owner names with `aria-describedby`.
 */
export const comfyRekaTooltip = Object.freeze({
  root: '[data-slot="tooltip-content"]',
  text: '[data-testid="tooltip-text"]',
  wrapper: '[data-reka-popper-content-wrapper]',
  /** Carried by every element a Reka tooltip opens for. */
  owner: '[data-grace-area-trigger]',
  /** The classes ComfyUI's own tooltip component draws with. */
  look: 'z-overlay max-w-96 rounded-md border bg-background px-3 py-2 text-xs/tight whitespace-pre-line text-foreground shadow-md',
});

/** Preserve the different host selectors used by lookup, retirement and Cube label replacement. */
export const comfyTooltipSelector = Object.freeze({
  root: `:is(.${comfyTooltipClass.root},${comfyRekaTooltip.root})`,
  directiveRoot: '.' + comfyTooltipClass.root,
  text: `:is(.${comfyTooltipClass.text},${comfyRekaTooltip.text})`,
  arrow: '.' + comfyTooltipClass.arrow,
  presentationText: `[data-pc-section="text"], .${comfyTooltipClass.text}, ${comfyRekaTooltip.text}`,
});

/** Every element holding the text of the tooltip `owner` is described by; none while it is closed. */
export function describingComfyTooltipTexts(document: Document, owner: Element): HTMLElement[] {
  const id = owner.getAttribute('aria-describedby');
  const named = id ? document.getElementById(id) : null;
  const tooltip = named?.closest<HTMLElement>(comfyRekaTooltip.root) ?? named;
  return tooltip ? [...tooltip.querySelectorAll<HTMLElement>(comfyTooltipSelector.text)] : [];
}

/** The positioned box of a tooltip: a Reka tooltip's wrapper, a PrimeVue tooltip itself. */
export function comfyTooltipPositionedBox(tooltip: HTMLElement): HTMLElement {
  return tooltip.closest<HTMLElement>(comfyRekaTooltip.wrapper) ?? tooltip;
}

/** Read the directive's current overlay id from its owner, including an explicitly empty id. */
export function mountedComfyTooltipId(owner: HTMLElement): string | null {
  const id: unknown = Reflect.get(owner, '$_ptooltipId');
  return typeof id === 'string' ? id : null;
}
