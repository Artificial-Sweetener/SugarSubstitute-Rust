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
/** PrimeVue classes shared by its mounted tooltips and the toolbox's styled tooltip elements. */
export const comfyTooltipClass = Object.freeze({
  root: 'p-tooltip',
  text: 'p-tooltip-text',
  arrow: 'p-tooltip-arrow',
  top: 'p-tooltip-top',
  bottom: 'p-tooltip-bottom',
});

/** Preserve the different host selectors used by lookup, retirement and Cube label replacement. */
export const comfyTooltipSelector = Object.freeze({
  root: '.' + comfyTooltipClass.root,
  text: '.' + comfyTooltipClass.text,
  arrow: '.' + comfyTooltipClass.arrow,
  presentationText: '[data-pc-section="text"], .' + comfyTooltipClass.text,
});

/** Read the directive's current overlay id from its owner, including an explicitly empty id. */
export function mountedComfyTooltipId(owner: HTMLElement): string | null {
  const id: unknown = Reflect.get(owner, '$_ptooltipId');
  return typeof id === 'string' ? id : null;
}
