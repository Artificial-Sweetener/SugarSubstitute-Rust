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
/** Decide how a view presents a final image while its selection changes. */

/**
 * Compare identities only inside a live attachment. A retained frame is read-only until
 * the renderer accepts the requested identity. Missing or failed destinations revoke it.
 */
export function canvasImageHandoff(
  presented: string | null,
  requested: string | null,
): 'empty' | 'current' | 'retained' {
  if (presented === null || requested === null) return 'empty';
  return presented === requested ? 'current' : 'retained';
}
