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
