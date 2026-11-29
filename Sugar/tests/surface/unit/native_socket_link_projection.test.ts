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
/** Exercise the original projection entry point on native socket representations. */
import { expect, test } from '@jest/globals';
import { linkedOriginNodeIds } from '../../../frontend/comfyui/ui/surface/CubeFaceCardPolicy.js';
import type { ComfyInput, GraphId } from '../../../frontend/comfyui/ui/types/graph.js';

test('card projection appends the current singular link to all plural ids without removing repeats', () => {
  const reads: string[] = [];
  const ids: GraphId[] = [];
  const singular = [8, 9, 0];
  const input: ComfyInput = {
    get links() {
      reads.push('plural');
      return [7, 7];
    },
    get link() {
      reads.push('singular');
      return singular.shift();
    },
  };
  const graph = {
    getLink(id: GraphId) {
      ids.push(id);
      return { id, origin_id: 'source-' + id };
    },
  };
  expect(linkedOriginNodeIds({ inputs: [input] }, graph)).toEqual([
    'source-7',
    'source-7',
    'source-0',
  ]);
  expect(ids).toEqual([7, 7, 0]);
  expect(reads).toEqual(['plural', 'singular', 'singular', 'singular']);
  expect(linkedOriginNodeIds({ inputs: [{ links: [7], link: null }] }, graph)).toEqual([
    'source-7',
  ]);
});
