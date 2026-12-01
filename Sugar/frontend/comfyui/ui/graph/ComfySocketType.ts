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
 * Read a live LiteGraph socket's type without normalizing its native value or caching its getter.
 */
import type { ComfyInput, ComfyOutput } from '../types/graph.js';

type Socket = ComfyInput | ComfyOutput;

/** Required slots retain the native error when a collection contains a missing entry. */
export function comfySocketType(socket: Socket): unknown {
  return socket.type;
}

/** An index lookup may miss on a sparse or changing native collection. */
export function optionalComfySocketType(socket: Socket | null | undefined): unknown {
  return socket?.type;
}

/** Resource projection validates the live value, then reads the current text. */
export function comfyStringSocketType(socket: Socket): string | null {
  return typeof socket.type === 'string' ? socket.type : null;
}

/** Association and relation matching uppercase the second read without trimming it. */
export function uppercaseComfySocketType(socket: Socket): string | null {
  return typeof socket.type === 'string' ? socket.type.toUpperCase() : null;
}
