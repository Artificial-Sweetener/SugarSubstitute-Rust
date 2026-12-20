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
export function captureComfyHistoryMethod(owner: UnknownRecord, name: string) {
  if (typeof owner[name] !== 'function') return null;
  /** Resolve the method once for each new bracket, preserving that bracket's receiver. */
  function current() {
    const method = owner[name];
    if (typeof method !== 'function')
      throw new TypeError(`Comfy history method ${name} is unavailable.`);
    return (...args: unknown[]): unknown => Reflect.apply(method, owner, args);
  }
  return Object.assign((...args: unknown[]) => current()(...args), { current });
}
