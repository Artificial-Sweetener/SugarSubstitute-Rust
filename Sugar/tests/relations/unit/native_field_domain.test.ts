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
/** Preserve the installed numeric domain before projecting any editable values. */
import { expect, jest, test } from '@jest/globals';
import { nativeFieldDomain } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeFieldContract.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('native fields read only the live value and capture one fallback specification', () => {
  const read = jest.fn(() => ({ type: 'INT', min: 2, max: 10, step: 3 }));
  const widget = {
    name: 'steps',
    type: 'number',
    value: 2,
    options: { value: 1, min: 0 },
    get spec() {
      return read();
    },
  };
  expect(nativeFieldDomain({} as ComfyNode, widget)).toEqual({
    kind: 'number',
    minimum: 2,
    maximum: 10,
    step: 3,
    integer: true,
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(
    nativeFieldDomain({} as ComfyNode, Object.create(widget, { value: { value: undefined } })),
  ).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

test('native fields use an installed constructor range without consulting the fallback', () => {
  class Host {
    static nodeData = { input: { required: { steps: ['INT', { min: 1, max: 9 }] } } };
  }
  const widget = {
    name: 'steps',
    type: 'number',
    value: 3,
    get spec() {
      throw new Error('unexpected read');
    },
  };
  expect(nativeFieldDomain(new Host() as ComfyNode, widget)).toEqual({
    kind: 'number',
    minimum: 1,
    maximum: 9,
    step: 1,
    integer: true,
  });
});
