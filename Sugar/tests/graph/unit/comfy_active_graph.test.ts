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
/** Keep native root choice and getter timing visible across editor generations. */
import { jest } from '@jest/globals';
import {
  activeComfyGraph,
  comfyCanvasGraphOr,
  comfyRecordCanvasGraphOr,
} from '../../../frontend/comfyui/ui/graph/ComfyActiveGraph.js';

test('native graph selection preserves missing fields, fallback timing and validated rereads', () => {
  const visible = { id: 'nested' };
  const root = jest.fn(() => ({ id: 'root' }));
  expect(comfyCanvasGraphOr({ graph: visible }, root)).toBe(visible);
  expect(root).not.toHaveBeenCalled();
  expect(activeComfyGraph({ graph: visible })).toBe(visible);
  expect(activeComfyGraph(null)).toBeUndefined();
  expect(activeComfyGraph(undefined, root)).toEqual({ id: 'root' });
  expect(activeComfyGraph({ canvas: {} }, root)).toEqual({ id: 'root' });
  expect(root).toHaveBeenCalledTimes(2);
  const values: unknown[] = [visible, undefined, 0, null, [], visible];
  const canvas = {
    get graph() {
      return values.shift();
    },
  };
  expect(comfyRecordCanvasGraphOr(canvas, null)).toBeUndefined();
  expect(comfyRecordCanvasGraphOr(canvas, visible)).toBe(visible);
  expect(comfyRecordCanvasGraphOr(canvas, null)).toBeNull();
  expect(comfyRecordCanvasGraphOr(canvas, null)).toBe(visible);
  expect(values).toHaveLength(0);
});
