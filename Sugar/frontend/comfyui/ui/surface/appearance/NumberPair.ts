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
/** Select bounded numeric presentation without changing native value or seed policies. */
/** Hold a number's spinner and its slider in one pair that states which slider it holds. */

const NUMBER_PAIR = 'data-sc-number-pair';

/** The pair holding a slider of the given element name, for styles that fit the spinner to it. */
export function numberPairWith(slider: string): string {
  return `[${NUMBER_PAIR}="${slider}"]`;
}

/** Whether an element holds a spinner and its slider. */
export function isNumberPair(element: Element): boolean {
  return element.hasAttribute(NUMBER_PAIR);
}

/** Put the slider last in the pair, after the spinner, and name it on the pair. */
export function pairNumberSlider(pair: HTMLElement, slider: HTMLElement): void {
  if (slider.parentElement !== pair) pair.append(slider);
  pair.setAttribute(NUMBER_PAIR, slider.localName);
}

/** Release a borrowed element from holding a pair. */
export function releaseNumberPair(element: HTMLElement): void {
  element.removeAttribute(NUMBER_PAIR);
}
