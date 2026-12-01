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
/** Characterize native canvas invalidation at initialization, mutation and history attachment. */
import {
  captureComfyCanvasRedraw,
  redrawAttachedComfyCanvas,
  redrawCheckedComfyCanvas,
  redrawComfyCanvas,
} from '../../../frontend/comfyui/ui/graph/ComfyGraphRedraw.js';

test('native canvas invalidation preserves optional calls and checked method rereads', () => {
  const calls: unknown[][] = [];
  let reads = 0;
  const canvas = {
    get setDirty() {
      const read = ++reads;
      return function (this: unknown, ...args: unknown[]) {
        calls.push([this === canvas, read, ...args]);
      };
    },
  };
  redrawAttachedComfyCanvas(undefined);
  redrawAttachedComfyCanvas({});
  redrawComfyCanvas(canvas);
  redrawCheckedComfyCanvas(canvas, 'call');
  redrawCheckedComfyCanvas(canvas, 'direct');
  const captured = captureComfyCanvasRedraw(canvas);
  captured?.(false, true);
  redrawCheckedComfyCanvas(canvas, 'captured');
  expect(calls).toEqual([
    [true, 1, true, true],
    [true, 3, true, true],
    [true, 5, true, true],
    [true, 7, false, true],
    [true, 8, true, true],
  ]);
  const invalid = { setDirty: 3 };
  expect(captureComfyCanvasRedraw(invalid)).toBeNull();
  expect(() => redrawCheckedComfyCanvas(invalid, 'direct')).not.toThrow();
  expect(() => redrawComfyCanvas(invalid as unknown as typeof canvas)).toThrow(TypeError);
});
