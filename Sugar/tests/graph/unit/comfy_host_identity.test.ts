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
import { expect, test } from '@jest/globals';

import {
  comfyGraphId,
  optionalComfyGraphId,
} from '../../../frontend/comfyui/ui/graph/ComfyGraphIdentity.js';
import { comfyWidgetType } from '../../../frontend/comfyui/ui/graph/ComfyWidgetType.js';

test('a graph identity is read once from an own field or an accessor and tolerates a detached node', () => {
  let reads = 0;
  const stored = {
    get id() {
      reads += 1;
      return 'subgraph-1';
    },
  };
  expect(comfyGraphId({ id: 7 })).toBe(7);
  expect(comfyGraphId(stored)).toBe('subgraph-1');
  expect(reads).toBe(1);
  expect(comfyGraphId({})).toBeUndefined();
  expect(optionalComfyGraphId(null)).toBeUndefined();
  expect(optionalComfyGraphId(undefined)).toBeUndefined();
  expect(optionalComfyGraphId(stored)).toBe('subgraph-1');
  expect(reads).toBe(2);
});

test('a field type is read once from an own field or a store-backed prototype accessor', () => {
  let reads = 0;
  class StoreBackedField {
    [key: string]: unknown;
    name = 'sampler_name';
    get type(): string {
      reads += 1;
      return 'combo';
    }
  }
  expect(comfyWidgetType({ name: 'steps', type: 'number' })).toBe('number');
  expect(comfyWidgetType(new StoreBackedField())).toBe('combo');
  expect(reads).toBe(1);
  expect(comfyWidgetType({ name: 'untyped' })).toBeUndefined();
});
