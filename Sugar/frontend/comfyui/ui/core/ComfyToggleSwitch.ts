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
/** PrimeVue switch markup used by native widget lookup, activation controls and theme rules. */
const componentName = 'toggleswitch';

/** Parts of the PrimeVue switch Comfy renders for boolean widgets. */
export const comfyToggleSwitch = Object.freeze({
  componentName,
  componentSelector: `[data-pc-name="${componentName}"]`,
  root: 'p-toggleswitch',
  input: 'p-toggleswitch-input',
  slider: 'p-toggleswitch-slider',
  handle: 'p-toggleswitch-handle',
  checked: 'p-toggleswitch-checked',
});

/** One boolean field's host switch, read the same way whichever element the host draws it with. */
export interface ComfySwitch {
  /** The element that holds the state and toggles on click. */
  readonly element: HTMLElement;
  /** The switch's outermost element in its row. */
  readonly root: Element;
  readonly checked: boolean;
  readonly disabled: boolean;
}

/**
 * Find a row's host switch: PrimeVue's, an input inside its component root, or the Reka switch
 * newer hosts draw, a button that states its value in `aria-checked`. `own` excludes controls the
 * caller added to the row.
 */
export function findComfySwitch(row: ParentNode, own = ''): ComfySwitch | null {
  const except = own ? `:not(${own})` : '';
  const input = row.querySelector<HTMLInputElement>(
    `input[type="checkbox"]${except}, input[role="switch"]${except}`,
  );
  if (input)
    return {
      element: input,
      root: input.closest(comfyToggleSwitch.componentSelector) ?? input,
      checked: input.checked,
      disabled: input.disabled,
    };
  const button = row.querySelector<HTMLButtonElement>(`button[role="switch"]${except}`);
  return button
    ? {
        element: button,
        root: button,
        checked: button.getAttribute('aria-checked') === 'true',
        disabled: button.disabled,
      }
    : null;
}
