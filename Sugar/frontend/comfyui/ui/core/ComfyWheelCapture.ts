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
/** Mark wheel-handling surfaces for the native canvas capture listener. */
export const COMFY_WHEEL_ATTRIBUTE = 'data-capture-wheel';

/** Find the native frame even if its marker has an empty value. */
export const COMFY_WHEEL_SELECTOR = '[' + COMFY_WHEEL_ATTRIBUTE + ']';

/** Preserve DOM dataset assignment on imperative canvas and editor surfaces. */
export function captureComfyWheel(element: HTMLElement): void {
  element.dataset.captureWheel = 'true';
}
