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
/** Prove group geometry is read whether Comfy lends it as arrays, typed arrays or guarded views. */
import { expect, test } from '@jest/globals';
import { readGroupBounds } from '../../../frontend/comfyui/ui/graph/Bounds.js';
import { isComfyCoordinateBuffer } from '../../../frontend/comfyui/ui/graph/VectorUtils.js';

/** A guarded view as Comfy 1.57 lends it: a proxy that forwards reads and writes to a typed array. */
function guardedView(values: number[]): Float64Array {
  const buffer = new Float64Array(values);
  return new Proxy(buffer, {
    get: (target, key) => {
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set: (target, key, value) => Reflect.set(target, key, value, target),
  });
}

test('a guarded view of a typed array is a coordinate buffer although it is not a buffer view', () => {
  const view = guardedView([50, 60]);
  expect(ArrayBuffer.isView(view)).toBe(false);
  expect(isComfyCoordinateBuffer(view)).toBe(true);
  expect(isComfyCoordinateBuffer([1, 2])).toBe(true);
  expect(isComfyCoordinateBuffer(new Float32Array(2))).toBe(true);
  expect(isComfyCoordinateBuffer({ 0: 1, 1: 2, length: 2 })).toBe(false);
  expect(isComfyCoordinateBuffer(null)).toBe(false);
});

test('group bounds are read from guarded views of its position and size, and of its bounding box', () => {
  expect(readGroupBounds({ pos: guardedView([50, 60]), size: guardedView([640, 240]) })).toEqual([
    50, 60, 640, 240,
  ]);
  expect(readGroupBounds({ _bounding: guardedView([10, 20, 300, 200]) })).toEqual([
    10, 20, 300, 200,
  ]);
  expect(readGroupBounds({ pos: [1, 2], size: [3, 4] })).toEqual([1, 2, 3, 4]);
  expect(readGroupBounds({ pos: guardedView([50]) })).toBeNull();
});
