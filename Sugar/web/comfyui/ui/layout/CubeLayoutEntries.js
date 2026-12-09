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
/** Read the measured Cube instances that layout policies place and order. */
import { isRecord } from '../types/common.js';
/** Implement both fallbacks: a value that is not a finite number yields the fallback. */
export function readLayoutNumber(value, fallback = 0) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}
/** Accept only bounds whose position and size are all finite. */
export function normalizeLayoutBounds(bounds) {
    if (!isRecord(bounds)) {
        return null;
    }
    const x = readLayoutNumber(bounds.x, null);
    const y = readLayoutNumber(bounds.y, null);
    const w = readLayoutNumber(bounds.w, null);
    const h = readLayoutNumber(bounds.h, null);
    if (x === null || y === null || w === null || h === null) {
        return null;
    }
    return { x, y, w, h };
}
