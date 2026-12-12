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
/** Validate serialized references before distinguishing links from literal pairs. */

/** Comfy execution addresses producers by full string paths. */
export function isPromptLink(value: unknown): value is [string, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    Number.isSafeInteger(value[1]) &&
    value[1] >= 0
  );
}

/** Portable documents also preserve numeric node identities and named Cube bindings. */
export function isDocumentReference(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 2) return false;
  if (value[0] === '@binding') return typeof value[1] === 'string' && value[1].length > 0;
  return (
    isPromptLink(value) ||
    (Number.isSafeInteger(value[0]) && Number.isSafeInteger(value[1]) && value[1] >= 0)
  );
}
