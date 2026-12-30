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
import {
  createComfySettingsSelectProps,
  createComfySettingsTagEntryVNode,
} from '../../../frontend/comfyui/ui/controls/ComfySettingsSelect.js';

interface Node {
  component: unknown;
  props: Record<string, unknown>;
  children: unknown;
}
const vue = {
  render: () => undefined,
  h: (component: unknown, props: Record<string, unknown>, children?: unknown): Node => ({
    component,
    props,
    children,
  }),
};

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
  // PrimeVue draws the frame itself.
  expect(props.class).toBe('sugarcubes-comfy-settings-select');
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
    class: 'sugarcubes-comfy-settings-select sc-settings-choice',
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

test("Comfy's own tag input shows each value, offers suggestions as a datalist and reports edits", () => {
  const parts = {
    form: 'tagsInput' as const,
    root: { __name: 'TagsInput' },
    input: { __name: 'TagsInputInput' },
    item: { __name: 'TagsInputItem' },
    itemDelete: { __name: 'TagsInputItemDelete' },
    itemText: { __name: 'TagsInputItemText' },
  };
  const onChange = jest.fn(),
    onComplete = jest.fn();
  const host = createComfySettingsTagEntryVNode(
    vue,
    parts,
    {
      ariaLabel: 'Supported models',
      placeholder: 'Type a model family',
      suggestions: ['SDXL', 'Flux'],
      values: ['SD 1.5'],
      onChange,
      onComplete,
    },
    'suggestions-1',
  ) as Node;
  const [tags, list] = host.children as Node[];
  expect(tags!.component).toBe(parts.root);
  expect(tags!.props).toMatchObject({
    alwaysEditing: true,
    class: 'sc-settings-tags',
    disabled: false,
    modelValue: ['SD 1.5'],
  });
  expect(list).toMatchObject({ component: 'datalist', props: { id: 'suggestions-1' } });
  expect((list!.children as Node[]).map((option) => option.props.value)).toEqual(['SDXL', 'Flux']);
  const slot = (tags!.children as { default(scope: unknown): Node[] }).default({ isEmpty: false });
  expect(slot.map((node) => node.component)).toEqual([parts.item, parts.input]);
  expect(slot[0]!.props).toEqual({ key: 'SD 1.5', value: 'SD 1.5' });
  const item = (slot[0]!.children as { default(): Node[] }).default();
  expect(item.map((node) => node.component)).toEqual([parts.itemText, parts.itemDelete]);
  expect(slot[1]!.props).toMatchObject({
    'aria-label': 'Supported models',
    isEmpty: false,
    list: 'suggestions-1',
    placeholder: 'Type a model family',
  });
  const field = document.createElement('input');
  field.value = 'fl';
  (slot[1]!.props.onInput as (event: unknown) => void)({ target: field });
  expect(onComplete).toHaveBeenLastCalledWith('fl');
  (tags!.props['onUpdate:modelValue'] as (values: unknown) => void)(['SD 1.5', 'Flux', 7]);
  expect(onChange).toHaveBeenCalledWith(['SD 1.5', 'Flux']);
  expect(onComplete).toHaveBeenLastCalledWith('');
});

test("Comfy's complete tag editor takes the values itself and the suggesting field through its input slot", () => {
  const editor = { __name: 'TagEditor' },
    input = { __name: 'TagsInputInput' };
  const host = createComfySettingsTagEntryVNode(
    vue,
    { form: 'tagEditor', editor, input },
    {
      ariaLabel: 'Supported models',
      suggestions: ['SDXL'],
      values: ['SD 1.5'],
      onChange: jest.fn(),
      onComplete: jest.fn(),
    },
    'suggestions-2',
  ) as Node;
  const [tags, list] = host.children as Node[];
  expect(tags!.component).toBe(editor);
  expect(tags!.props).toMatchObject({
    alwaysEditing: true,
    class: 'sc-settings-tags',
    modelValue: ['SD 1.5'],
  });
  const [field] = (tags!.children as { input(scope: unknown): Node[] }).input({ isEmpty: true });
  expect(field!.component).toBe(input);
  expect(field!.props).toMatchObject({ isEmpty: true, list: 'suggestions-2' });
  expect(list!.props.id).toBe('suggestions-2');
});

test('a PrimeVue autocomplete keeps its multiple-value props and completion query', () => {
  const autoComplete = { name: 'AutoComplete' };
  const onComplete = jest.fn();
  const node = createComfySettingsTagEntryVNode(
    vue,
    { form: 'primeVue', autoComplete },
    {
      ariaLabel: 'Supported models',
      suggestions: ['SDXL'],
      values: ['Flux'],
      onChange: jest.fn(),
      onComplete,
    },
    'unused',
  ) as Node;
  expect(node.component).toBe(autoComplete);
  expect(node.props).toMatchObject({
    appendTo: 'body',
    modelValue: ['Flux'],
    multiple: true,
    suggestions: ['SDXL'],
  });
  (node.props.onComplete as (event: unknown) => void)({ query: 'sd' });
  expect(onComplete).toHaveBeenCalledWith('sd');
});
