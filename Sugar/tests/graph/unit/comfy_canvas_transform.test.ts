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
/** Exercise active transform replacement, pan/zoom coercion and temporary render-scale mutation. */
import {
  adoptComfyCanvasView,
  applyComfyRendererScale,
  attachedCanvasTransform,
  checkedCanvasTransform,
  checkedComfyCanvasOffset,
  comfyCanvasTransform,
  comfyCanvasZoom,
  comfyDropOffset,
  optionalComfyCanvasOffset,
} from '../../../frontend/comfyui/ui/core/ComfyCanvasTransform.js';
import type { Vec2 } from '../../../frontend/comfyui/ui/types/common.js';

test('canvas point conversion preserves the live receiver, getter timing and historical fallback shapes', () => {
  const calls: string[] = [];
  const point: Vec2 = [80, 60];
  let response: unknown = ['32', 27];
  const canvas = {
    get convertCanvasToOffset() {
      calls.push('read');
      return function (this: unknown, input: Vec2): unknown {
        expect(this).toBe(canvas);
        expect(input).toBe(point);
        calls.push('call');
        return response;
      };
    },
  };
  const prepare = (): Vec2 => {
    calls.push('point');
    return point;
  };
  expect(checkedComfyCanvasOffset(canvas, prepare)).toEqual([32, 27]);
  expect(calls.splice(0)).toEqual(['read', 'read', 'point', 'call']);
  expect(optionalComfyCanvasOffset(canvas, point)).toEqual([32, 27]);
  expect(calls.splice(0)).toEqual(['read', 'call']);
  expect(checkedComfyCanvasOffset({}, prepare)).toBeNull();
  expect(calls).toEqual([]);
  expect(optionalComfyCanvasOffset({}, point)).toBeUndefined();
  for (response of [[80], new Float32Array([80, 60])]) {
    expect(checkedComfyCanvasOffset(canvas, prepare)).toBeNull();
    expect(optionalComfyCanvasOffset(canvas, point)).toBeUndefined();
  }
  response = [Infinity, 60];
  expect(checkedComfyCanvasOffset(canvas, prepare)).toBeNull();
  expect(optionalComfyCanvasOffset(canvas, point)).toBeNull();
});

test('preserves getter reads, offset shapes and scale restoration on the current transform', () => {
  const transforms = [
    { scale: 2, offset: [1, 2] },
    { scale: 3, offset: [4, 5] },
  ];
  let reads = 0;
  const host = {
    get ds() {
      return transforms[reads++ % 2];
    },
  };
  expect(comfyCanvasTransform(host)).toBe(transforms[0]);
  reads = 0;
  expect(checkedCanvasTransform(host)).toBe(transforms[1]);
  expect(reads).toBe(2);
  reads = 0;
  expect(comfyDropOffset(host)).toBe(transforms[1].offset);
  expect(reads).toBe(2);
  expect(checkedCanvasTransform({ ds: 0 })).toBeNull();
  expect(attachedCanvasTransform(undefined)).toBeUndefined();
  expect([0, -3, NaN, Infinity].map((scale) => comfyCanvasZoom({ scale }))).toEqual([
    1,
    -3,
    1,
    Infinity,
  ]);
  reads = 0;
  applyComfyRendererScale(host, { normalizeRendererScale: true }, 1);
  expect(transforms.map((t) => t.scale)).toEqual([2, 1]);
  applyComfyRendererScale(host, { normalizeRendererScale: true }, undefined);
  expect(reads).toBe(3);
  applyComfyRendererScale(host, { normalizeRendererScale: true }, 3);
  expect(transforms.map((t) => t.scale)).toEqual([3, 1]);
  reads = 0;
  const view = { scale: 0.5, offset: [20, -20] };
  adoptComfyCanvasView(host, view);
  expect(transforms[1]).toEqual(view);
  expect(transforms[1].offset).toBe(view.offset);
  expect(reads).toBe(2);
});
