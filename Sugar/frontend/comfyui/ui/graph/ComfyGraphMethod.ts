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
/** Invoke a required native graph hook through its current owner. */
import type { UnknownRecord } from '../types/common.js';

/** Validate the initial capability and resolve its current hook chain at invocation. */
export function requireLiveGraphMethod(
  owner: UnknownRecord,
  name: string,
): (...args: unknown[]) => unknown {
  if (typeof owner[name] !== 'function') throw new TypeError(`LGraph.${name} is unavailable.`);
  return (...args: unknown[]) => {
    const method = owner[name];
    if (typeof method !== 'function') throw new TypeError(`LGraph.${name} is unavailable.`);
    return Reflect.apply(method, owner, args);
  };
}
