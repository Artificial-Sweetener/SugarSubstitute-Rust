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
/** Native mode getters can replace the value that was just validated. */
import { test, expect } from '@jest/globals';
import {
  activeComfyRelationMode,
  applyAuthoredExecutionMode,
  comfyNodeMode,
  copyComfyNodeMode,
  numericComfyNodeMode,
  setComfyNodeMode,
  skipsComfyNodeExecution,
} from '../../../frontend/comfyui/ui/graph/ComfyNodeExecutionMode.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('retains numeric getter reads, positive authored modes and opaque rollback values', () => {
  const reads: unknown[] = [];
  const source: ComfyNode = {
    get mode() {
      if (!reads.length) throw new Error('Unexpected mode read');
      return reads.shift();
    },
  };
  const target: ComfyNode = { mode: 3 };
  reads.push(0, 4);
  expect(skipsComfyNodeExecution(source)).toBe(true);
  reads.push(2);
  expect(skipsComfyNodeExecution(source)).toBe(true);
  reads.push(1, 3, 7);
  expect(activeComfyRelationMode(source)).toBe(7);
  reads.push(1, 4);
  expect(activeComfyRelationMode(source)).toBe(0);
  reads.push(1, 3);
  expect(numericComfyNodeMode(source)).toBe(3);
  reads.push('malformed');
  copyComfyNodeMode(source, target);
  expect(target.mode).toBe(3);
  reads.push(1, 'replacement');
  copyComfyNodeMode(source, target);
  const saved = comfyNodeMode(target);
  expect(saved).toBe('replacement');
  for (const bad of [undefined, null, '2', 0, -1, 1.5, Infinity, NaN])
    applyAuthoredExecutionMode(target, bad);
  expect(target.mode).toBe(saved);
  applyAuthoredExecutionMode(target, 91);
  expect(target.mode).toBe(91);
  setComfyNodeMode(target, saved);
  expect(target.mode).toBe(saved);
  expect(reads).toEqual([]);
});
