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
/** Learn when ComfyUI's page has its connection again after losing it. */
import type { ComfyApiEvents } from './ComfyApiEvents.js';

/**
 * Call `reconnected` each time, until the returned function is called.
 *
 * What ComfyUI sent in between is lost, and it no longer knows what the page had asked of it: it
 * forgets a page whose connection ends, and a restarted ComfyUI never knew it.
 */
export function onComfyReconnected(eventApi: ComfyApiEvents, reconnected: () => void): () => void {
  const listener = (): void => reconnected();
  eventApi.addEventListener('reconnected', listener);
  return () => eventApi.removeEventListener('reconnected', listener);
}
