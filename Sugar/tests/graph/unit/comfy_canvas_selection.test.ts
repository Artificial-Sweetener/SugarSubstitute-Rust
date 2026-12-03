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
/** Prove a retained selection follows a canvas that replaces its selection set. */
import { expect, test } from '@jest/globals';
import { requireComfySelectionSet } from '../../../frontend/comfyui/ui/graph/ComfyCanvasSelection.js';

test('a retained selection reads and commands the set the canvas holds now', () => {
  const first = new Set<unknown>(['a']);
  const canvas = { selectedItems: first };
  const selection = requireComfySelectionSet(canvas);
  expect(selection instanceof Set).toBe(true);
  expect([...selection]).toEqual(['a']);
  // One mutable set, as older hosts keep: commands reach it.
  selection.add('b');
  expect(first.has('b')).toBe(true);
  // A host that derives a new set per change: the retained selection is that set at once.
  const second = new Set<unknown>(['c', 'd']);
  canvas.selectedItems = second;
  expect(selection.size).toBe(2);
  expect(selection.has('a')).toBe(false);
  expect([...selection.values()]).toEqual(['c', 'd']);
  selection.clear();
  expect(second.size).toBe(0);
  expect(first.size).toBe(2);
});

test('a canvas without a selection set is refused when captured and when it loses the set', () => {
  expect(() => requireComfySelectionSet({})).toThrow('LGraphCanvas.selectedItems is unavailable.');
  const canvas: { selectedItems: unknown } = { selectedItems: new Set() };
  const selection = requireComfySelectionSet(canvas);
  canvas.selectedItems = null;
  expect(() => selection.size).toThrow('LGraphCanvas.selectedItems is unavailable.');
});
