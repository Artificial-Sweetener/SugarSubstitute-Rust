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
/** Identify the native Vue select and its containing wheel frame. */
import { COMFY_WHEEL_SELECTOR } from './ComfyWheelCapture.js';

/** Native Vue select identity shared by delegated events and the rendered control. */
export const COMFY_SELECT_TRIGGER_ID = 'widget-select-default-trigger';

/** Locate the native trigger inside the caller's field, row or component. */
export const COMFY_SELECT_TRIGGER = '[data-testid="' + COMFY_SELECT_TRIGGER_ID + '"]';

/** Find the first trigger within the supplied native rendering root. */
export function findComfySelectTrigger(
  root: Element | null | undefined,
): HTMLElement | null | undefined {
  return root?.querySelector<HTMLElement>(COMFY_SELECT_TRIGGER);
}

/** Find every trigger within the supplied root, in document order. */
export function findComfySelectTriggers(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(COMFY_SELECT_TRIGGER)];
}

/** Find the wheel-capturing frame nearest to the selected native trigger. */
export function comfySelectFrame(
  trigger: Element | null | undefined,
): HTMLElement | null | undefined {
  return trigger?.closest<HTMLElement>(COMFY_WHEEL_SELECTOR);
}

/** Native select popup that holds the search input beside or around the option listbox. */
export const COMFY_SELECT_OVERLAY = '[data-testid="widget-select-default-overlay"]';

/**
 * Resolve the popup surface of the listbox a select trigger controls.
 *
 * One host form gives the popup itself the listbox role; another puts the role on an inner option
 * viewport, so the search input sits beside the listbox inside the same overlay.
 */
export function comfySelectSurface(listbox: HTMLElement): HTMLElement {
  return listbox.closest<HTMLElement>(COMFY_SELECT_OVERLAY) ?? listbox;
}

/** Native popups that sit above a SugarCubes modal and receive its first Escape. */
export const comfySelectPopup = Object.freeze({
  select: '.p-select-overlay',
  autocomplete: '.p-autocomplete-overlay',
});
