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
/** Give the Settings controls of a Comfy without PrimeVue the frame SugarCubes' own forms have. */
import { comfyStyleProperty } from '../core/ComfyStyleProperties.js';
const STYLE_ID = 'sugarcubes-comfy-settings-controls';
/** Mark the select and the tag field that Comfy draws without a frame of their own. */
export const framedSettingsControl = Object.freeze({
    choice: 'sc-settings-choice',
    tags: 'sc-settings-tags',
});
const choice = `.sugarcubes-comfy-settings-select-host .${framedSettingsControl.choice}`;
const tags = `.sugarcubes-comfy-settings-autocomplete-host .${framedSettingsControl.tags}`;
const muted = 'light-dark(#94a3b8,#a1a1aa)';
/** The colors and measures are those PrimeVue gives the same controls on Comfy 1.47. */
const styles = `
${choice}, ${tags} {
  box-sizing:border-box; max-width:100%; height:auto; margin:0; border:1px solid light-dark(#cbd5e1,#52525b); border-radius:6px;
  background:light-dark(#fff,#09090b); color:inherit; font:inherit; box-shadow:0 1px 2px #1212170d; outline:0;
}
:is(${choice}, ${tags}):hover:not(:disabled) { border-color:light-dark(#94a3b8,#71717a); background:light-dark(#fff,#09090b); }
:is(${choice}:focus-visible, ${choice}[aria-expanded="true"], ${tags}:focus-within) {
  border-color:var(${comfyStyleProperty.primeSelectFocusBorderColor},light-dark(#3b82f6,#60a5fa)) !important; background:light-dark(#fff,#09090b); box-shadow:none;
}
${choice} { min-width:0; padding:0; }
${choice} > :first-child { padding:8px 12px; font:inherit; }
${choice} > :nth-child(2) { width:40px; padding:0; }
${choice} > :nth-child(2) i { width:24px; height:24px; color:${muted}; }
${tags} { width:fit-content; min-height:39px; padding:4px; gap:4px; cursor:text; }
${tags} > :not(input) {
  height:auto; padding:4px 8px 4px 12px; gap:8px; border-radius:4px;
  background:light-dark(#f1f5f9,#27272a); color:light-dark(#1e293b,#fff); font:inherit;
}
${tags} > :not(input) > * { font:inherit; }
${tags} > input { min-width:181px; max-width:100%; font:inherit; field-sizing:content; }
${tags} > input::placeholder { color:${muted}; }
`;
/** Install the shared stylesheet once for every surface that mounts these controls. */
export function ensureComfySettingsControlStyles(document) {
    if (!document.head || document.getElementById(STYLE_ID))
        return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = styles;
    document.head.append(style);
}
