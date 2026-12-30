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
/** Learn when ComfyUI's page could not load one of its own parts. */

/** What ComfyUI's build tool announces when a script it fetches at its first use did not arrive. */
const PART_LOST = 'vite:preloadError';

/**
 * Call `lost` each time, until the returned function is called.
 *
 * ComfyUI's page fetches many of its parts only when something first shows them, for example the
 * field of a card. A browser asks for such a script once in the life of a page, so a part that did
 * not arrive stays missing until the page is loaded again.
 */
export function onComfyPartLost(page: EventTarget, lost: () => void): () => void {
  const listener = (): void => lost();
  page.addEventListener(PART_LOST, listener);
  return () => page.removeEventListener(PART_LOST, listener);
}
