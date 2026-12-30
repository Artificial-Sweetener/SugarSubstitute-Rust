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
 * Know which key presses one of SugarCubes' surfaces acted on itself.
 *
 * A prevented default does not tell: Comfy hears every key on the window before any surface
 * inside the document, and its newer versions keep undo and redo from the browser right there,
 * long before they walk workflow history. A surface with a history of its own therefore claims
 * the key, and whoever would act on it later asks here.
 */
const claimed = new WeakSet<Event>();

/** Keep a key press for the calling surface: the browser and later listeners leave it alone. */
export function claimKey(event: KeyboardEvent): void {
  claimed.add(event);
  event.preventDefault();
  event.stopPropagation();
}

/** Report whether a surface already acted on this key press. */
export function keyClaimed(event: unknown): boolean {
  return event instanceof Event && claimed.has(event);
}
