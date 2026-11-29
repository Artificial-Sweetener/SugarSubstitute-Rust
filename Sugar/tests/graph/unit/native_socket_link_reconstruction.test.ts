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
/** Reconstruct saved connections from the native socket fields. */
import { expect, test } from '@jest/globals';
import { collectGraphLinks } from '../../../frontend/comfyui/ui/graph/GraphQuery.js';

test('graph reconstruction prefers any native output array and consults the singular fallback only when needed', () => {
  const reads: string[] = [];
  const output = {
    get links() {
      reads.push('links');
      return [];
    },
    get link() {
      throw new Error('unexpected singular lookup');
    },
  };
  expect(collectGraphLinks({ _nodes: [{ id: 1, outputs: [output] }] })).toEqual([]);
  expect(reads).toEqual(['links', 'links']);
  const singular = {
    get link() {
      reads.push('link');
      return 0;
    },
  };
  const graph = {
    _nodes: [
      { id: 1, outputs: [singular] },
      { id: 2, inputs: [{ link: 0 }] },
    ],
  };
  expect(collectGraphLinks(graph)).toMatchObject([
    { id: 0, origin_id: 1, origin_slot: 0, target_id: 2, target_slot: 0 },
  ]);
  expect(reads).toEqual(['links', 'links', 'link', 'link']);
});
