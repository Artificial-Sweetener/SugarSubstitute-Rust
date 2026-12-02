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
/** Prove one application select is described correctly to each select family Comfy has shipped. */
import { expect, jest, test } from '@jest/globals';
import { createComfySettingsSelectProps } from '../../../frontend/comfyui/ui/controls/ComfySettingsSelect.js';

const options = [
  { label: 'Personal', value: 'user' },
  { label: 'Shared', value: 'shared' },
];

test('a PrimeVue select receives labelled options and its body overlay policy', () => {
  const onChange = jest.fn();
  const props = createComfySettingsSelectProps(
    { form: 'primeVue', component: { name: 'Select' } },
    { ariaLabel: 'Destination', options, value: 'user', onChange },
  );
  expect(props).toMatchObject({
    'aria-label': 'Destination',
    appendTo: 'body',
    disabled: false,
    modelValue: 'user',
    optionLabel: 'label',
    optionValue: 'value',
    options,
  });
  expect(props['onUpdate:modelValue']).toBe(onChange);
});

test("Comfy's own select receives named options, a stacked popover and only text selections", () => {
  const onChange = jest.fn();
  const describe = (form: 'singleSelect' | 'translatedSingleSelect'): Record<string, unknown> =>
    createComfySettingsSelectProps(
      { form, component: {} },
      { ariaLabel: 'Destination', disabled: true, options, value: 'shared', onChange },
    );
  const named = describe('translatedSingleSelect');
  expect(named).toMatchObject({
    'aria-label': 'Destination',
    accessibleLabel: 'Destination',
    contentStyle: { zIndex: 2100 },
    disabled: true,
    modelValue: 'shared',
    options: [
      { name: 'Personal', value: 'user' },
      { name: 'Shared', value: 'shared' },
    ],
  });
  expect(named).not.toHaveProperty('appendTo');
  expect(describe('singleSelect')).not.toHaveProperty('accessibleLabel');
  const select = named['onUpdate:modelValue'] as (value: unknown) => void;
  select(undefined);
  select(4);
  expect(onChange).not.toHaveBeenCalled();
  select('user');
  expect(onChange).toHaveBeenCalledWith('user');
});
