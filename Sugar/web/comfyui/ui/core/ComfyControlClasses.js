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
/** Class names shared by Comfy's PrimeVue controls, SugarCubes markup and provider style sheets. */
export const comfyControlClass = Object.freeze({
    component: 'p-component',
    disabled: 'p-disabled',
    button: 'p-button',
    primary: 'p-button-primary',
    secondary: 'p-button-secondary',
    danger: 'p-button-danger',
    text: 'p-button-text',
    input: 'p-inputtext',
    textarea: 'p-inputtextarea',
});
/** The element factory uses selector syntax. Native DOM and Vue receive space-separated classes. */
export const comfyButton = Object.freeze({
    classes: `${comfyControlClass.button} ${comfyControlClass.component}`,
    selector: `.${comfyControlClass.button}.${comfyControlClass.component}`,
});
/** Base classes applied to text inputs and shared by selects and textareas. */
export const comfyTextInput = Object.freeze({
    classes: `${comfyControlClass.input} ${comfyControlClass.component}`,
    selector: `.${comfyControlClass.input}.${comfyControlClass.component}`,
});
/** A checked box of the checkbox component Comfy 1.58 draws in place of PrimeVue's. */
export const COMFY_CHECKED_BOX = '[data-slot="checkbox"][data-state="checked"]';
