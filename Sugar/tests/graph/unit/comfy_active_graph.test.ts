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
import { optionalComfyApplicationCanvas } from '../../../frontend/comfyui/ui/core/ComfyApplicationCanvas.js';
import { optionalComfyApplicationGraph } from '../../../frontend/comfyui/ui/core/ComfyApplicationGraph.js';
import { jest } from '@jest/globals';
import {
  activeComfyGraph,
  comfyCanvasGraphOr,
  displayedComfyCanvasGraph,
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

test('the application root, editor canvas and displayed graph follow independent replacements', () => {
  const root = { id: 'root' };
  const nested = { id: 'nested' };
  const app = { graph: root, canvas: { graph: nested } };
  expect(displayedComfyCanvasGraph(optionalComfyApplicationCanvas(app))).toBe(nested);
  expect(optionalComfyApplicationGraph(app)).toBe(root);
  const replacement = { id: 'replacement' };
  app.graph = replacement;
  app.canvas = { graph: root };
  expect(optionalComfyApplicationGraph(app)).toBe(replacement);
  expect(displayedComfyCanvasGraph(optionalComfyApplicationCanvas(app))).toBe(root);
  expect(displayedComfyCanvasGraph({ graph: null })).toBeNull();
  expect(displayedComfyCanvasGraph(undefined)).toBeUndefined();
  expect(optionalComfyApplicationCanvas({ graph: { canvas: app.canvas } })).toBeUndefined();
  expect(optionalComfyApplicationGraph(null)).toBeUndefined();
});
