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
/** Verify native property identity through both marker selection paths. */
import { readGeometryNodeSymbol } from '../../../frontend/comfyui/ui/geometry/LiveCubeGeometryIndex.js';
import { expect, test } from '@jest/globals';
import {
  readCubeMarkerVersion,
  updateMarkersForCubeId,
  updateMarkersForIds,
} from '../../../frontend/comfyui/ui/graph/CubeMarkers.js';

test('both marker lookups retain native property replacement and write into the record installed by its setter', () => {
  for (const byId of [false, true]) {
    const reads: string[] = [];
    const original: Record<string, unknown> = { retained: true };
    let current = original;
    const marker = {
      id: 7,
      type: 'SugarCubes.CubeInput',
      widgets: [{ name: 'cube_id', value: 'cube' }],
      get properties() {
        reads.push('read');
        return current;
      },
      set properties(value: Record<string, unknown>) {
        reads.push(value === current ? 'replace current' : 'replace other');
        current = { ...value };
      },
    };
    const graph = { _nodes: [marker] };
    const update = { cubeVersion: ' 1 ', cubeRevisionRef: null };
    expect(
      byId
        ? updateMarkersForIds(graph, ['7'], update)
        : updateMarkersForCubeId(graph, 'cube', update),
    ).toBe(1);
    expect(reads).toEqual([
      'read',
      'read',
      'read',
      'replace current',
      'read',
      'read',
      'read',
      'read',
      'replace current',
      'read',
    ]);
    expect(original).toEqual({ retained: true });
    expect(current).toEqual({
      retained: true,
      sugarcubes_cube_version: ' 1 ',
      sugarcubes_cube_revision_ref: '',
    });
  }
});

test('marker text reads use the replacement record and preserve a malformed replacement failure', () => {
  const values: unknown[] = ['checked', '  replacement  ', 'checked', 13];
  let reads = 0;
  const marker = {
    get properties() {
      reads++;
      return { sugarcubes_cube_version: values.shift() };
    },
  };
  expect(readCubeMarkerVersion(marker)).toBe('replacement');
  expect(() => readCubeMarkerVersion(marker)).toThrow(TypeError);
  expect(reads).toBe(4);
  expect(readCubeMarkerVersion(null)).toBe('');
});

test('geometry indices read the current node symbol after checking the record and its field', () => {
  const snapshots = [{}, { sugarcubes_symbol: 'checked' }, { sugarcubes_symbol: ' actual ' }];
  const node = {
    get properties() {
      return snapshots.shift();
    },
  };
  expect(readGeometryNodeSymbol(node)).toBe('actual');
  expect(snapshots).toEqual([]);
  expect(readGeometryNodeSymbol({})).toBe('');
});
