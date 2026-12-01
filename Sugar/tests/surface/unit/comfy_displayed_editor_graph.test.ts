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
/** Verify the live graph selected by the native editor canvas. */
import { displayedEditorGraph } from '../../../frontend/comfyui/ui/surface/ComfyEditorGraph.js';

test('native editor navigation reads the displayed nested graph before the root on every action', () => {
  const root = {},
    nested = {};
  let displayed: object | undefined = nested;
  const reads: string[] = [];
  const canvas = {
    selectedItems: new Set(),
    get subgraph() {
      reads.push('subgraph');
      return displayed;
    },
    get graph() {
      reads.push('graph');
      return root;
    },
  };
  expect(displayedEditorGraph(canvas)).toBe(nested);
  expect(reads).toEqual(['subgraph']);
  displayed = undefined;
  expect(displayedEditorGraph(canvas)).toBe(root);
  expect(reads).toEqual(['subgraph', 'subgraph', 'graph']);
  expect(displayedEditorGraph({ selectedItems: new Set() })).toBeNull();
});
