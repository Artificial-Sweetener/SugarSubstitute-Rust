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
/** Exercise collection identity and accessor behavior on historical native node forms. */
import {
  checkedComfyNodeInputs,
  clearComfyNodeSockets,
  comfyNodeInputs,
  comfyNodeOutputs,
  hasComfyNodeOutputs,
  hasComfyNodeSockets,
  optionalComfyNodeInputs,
  optionalComfyNodeOutputs,
} from '../../../frontend/comfyui/ui/graph/ComfyNodeSockets.js';
import type { ComfyInput, ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('native socket collections retain order, holes, replacement timing and ordered virtual-node writes', () => {
  const input = { name: 'image', link: 0 };
  const old: ComfyInput[] = [input];
  const next: ComfyInput[] = [];
  next[2] = input;
  let reads = 0;
  const node = {
    get inputs() {
      return ++reads === 1 ? old : next;
    },
    outputs: [{ links: [0, 5] }],
  };
  expect(checkedComfyNodeInputs(node)).toBe(next);
  expect(reads).toBe(2);
  expect(0 in next).toBe(false);
  expect(comfyNodeInputs(node)[2]).toBe(input);
  expect(hasComfyNodeOutputs(node)).toBe(true);
  expect(comfyNodeOutputs(node)).toBe(node.outputs);
  expect(optionalComfyNodeInputs(null)).toBeUndefined();
  expect(optionalComfyNodeOutputs(undefined)).toBeUndefined();
  expect(checkedComfyNodeInputs({ inputs: 'old' } as unknown as ComfyNode)).toEqual([]);
  const checked: string[] = [];
  const missing = {
    get inputs() {
      checked.push('inputs');
      return null;
    },
    get outputs() {
      throw Error('unused');
    },
  };
  expect(hasComfyNodeSockets(missing)).toBe(false);
  const ready = {
    get inputs() {
      checked.push('inputs');
      return [];
    },
    get outputs() {
      checked.push('outputs');
      return [];
    },
  };
  expect(hasComfyNodeSockets(ready)).toBe(true);
  expect(checked).toEqual(['inputs', 'inputs', 'outputs']);
  const assignments: [PropertyKey, unknown][] = [];
  clearComfyNodeSockets(
    new Proxy(
      {},
      {
        set(_, field, value) {
          assignments.push([field, value]);
          return true;
        },
      },
    ),
  );
  expect(assignments).toEqual([
    ['inputs', []],
    ['outputs', []],
  ]);
  expect(assignments[0]?.[1]).not.toBe(assignments[1]?.[1]);
});
