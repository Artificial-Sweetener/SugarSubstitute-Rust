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
/** Resolve a native history capability once and invoke its current implementation on the original owner. */
import type { UnknownRecord } from '../types/common.js';

/** Retain the chosen host capability while following lifecycle-installed transaction hooks. */
export function captureComfyHistoryMethod(
  owner: UnknownRecord,
  name: string,
): ((...args: unknown[]) => unknown) | null {
  const value = owner[name];
  if (typeof value !== 'function') return null;
  return (...args: unknown[]) => {
    const current = owner[name];
    if (typeof current !== 'function')
      throw new TypeError(`Comfy history method ${name} is unavailable.`);
    return Reflect.apply(current, owner, args);
  };
}
