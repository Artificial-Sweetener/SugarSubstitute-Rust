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
/**
 * Prove two model choices never read alike: files with identical metadata and files with the same
 * filename in different folders each show and announce their own file, and the person can pick
 * each by pointer and by keyboard.
 */
import { nextTick } from 'vue';
import { jest } from '@jest/globals';
import { ModelFixtureResizeObserver } from '../support/resize_observer.js';
import { mountModelPicker } from '../../../frontend/comfyui/ui/model_library/vue/ModelPickerVueRuntime.js';
import { modelPickerChoices } from '../../../frontend/comfyui/ui/model_library/ModelPickerChoices.js';
import type { ModelPickerBinding } from '../../../frontend/comfyui/ui/model_library/ModelPickerBinding.js';
import type { ModelCatalogItem } from '../../../frontend/comfyui/ui/model_library/ModelCatalog.js';

beforeAll(() =>
  Object.defineProperty(window, 'ResizeObserver', {
    value: ModelFixtureResizeObserver,
    configurable: true,
  }),
);
afterEach(() => {
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

/** One installed checkpoint at `value`, named by provider metadata. */
function model(value: string, title: string, version: string, id: string): ModelCatalogItem {
  const item = modelPickerChoices([], 'checkpoints', [value])[0];
  if (!item) throw new Error('Missing model choice.');
  return { ...item, id: id.repeat(64), title, version };
}

// Two files the provider gave the same page and version, and two files sharing a filename.
const twins = [
  model('one.safetensors', 'Shared', 'v1', 'a'),
  model('two.safetensors', 'Shared', 'v1', 'b'),
];
const namesakes = [
  model('Realism/portrait.safetensors', 'portrait', '', 'c'),
  model('Anime/portrait.safetensors', 'portrait', '', 'd'),
];
const unique = model('landscape.safetensors', 'Landscape', 'v3', 'e');
const items = [...twins, ...namesakes, unique];

/** Mount a picker over every fixture model with `initial` chosen. */
function mountPicker(initial: string) {
  const root = document.createElement('div');
  document.body.append(root);
  let value = initial;
  const writes = jest.fn((next: string) => {
    value = next;
  });
  const listeners = new Set<() => void>();
  const binding: ModelPickerBinding = {
    anchor: root,
    kind: 'checkpoints',
    label: 'ckpt_name',
    options: items.map((item) => item.value),
    readValue: () => value,
    writeValue: writes,
    disabled: () => false,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const picker = mountModelPicker(root, binding, items);
  const input = root.querySelector('input');
  if (!input) throw new Error('Missing input.');
  return { picker, input, writes };
}

/** The open wall's tiles by the value each commits. */
function tiles(): Map<string, HTMLElement> {
  return new Map(
    [...document.querySelectorAll<HTMLElement>('.sc-model-tile')].map((tile) => [
      tile.dataset.modelValue ?? '',
      tile,
    ]),
  );
}

test('every option shows its file and announces a name no other option has, without hover', async () => {
  const { picker, input } = mountPicker(unique.value);
  try {
    input.click();
    await nextTick();
    const shown = tiles();
    expect(
      [...shown].map(([value, tile]) => [value, tile.querySelector('.sc-model-file')?.textContent]),
    ).toEqual(
      expect.arrayContaining([
        ['one.safetensors', 'one.safetensors'],
        ['two.safetensors', 'two.safetensors'],
        ['Realism/portrait.safetensors', 'Realism/portrait.safetensors'],
        ['Anime/portrait.safetensors', 'Anime/portrait.safetensors'],
        ['landscape.safetensors', 'landscape.safetensors'],
      ]),
    );
    const names = [...shown.values()].map((tile) => tile.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(items.length);
    expect(shown.get('two.safetensors')?.getAttribute('aria-label')).toBe(
      'Shared, v1, two.safetensors',
    );
    expect(shown.get('Anime/portrait.safetensors')?.getAttribute('aria-label')).toBe(
      'portrait, Anime/portrait.safetensors',
    );
    // A search shows fewer options; each keeps the label that tells it from all of them.
    input.value = 'Realism';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect([...tiles().keys()]).toEqual(['Realism/portrait.safetensors']);
    expect(document.querySelector('.sc-model-file')?.textContent).toBe(
      'Realism/portrait.safetensors',
    );
  } finally {
    picker.dispose();
  }
});

test('a pointer picks the intended twin and the closed field names its file', async () => {
  const { picker, input, writes } = mountPicker(unique.value);
  try {
    expect(input.value).toBe('Landscape - v3');
    input.click();
    await nextTick();
    tiles().get('two.safetensors')?.click();
    await nextTick();
    expect(writes.mock.calls).toEqual([['two.safetensors']]);
    expect(input.value).toBe('Shared - v1 (two.safetensors)');
    input.click();
    await nextTick();
    tiles().get('Realism/portrait.safetensors')?.click();
    await nextTick();
    expect(writes.mock.calls.at(-1)).toEqual(['Realism/portrait.safetensors']);
    expect(input.value).toBe('portrait (Realism/portrait.safetensors)');
  } finally {
    picker.dispose();
  }
});

test('the keyboard picks each namesake by its folder and each twin by its file', async () => {
  const { picker, input, writes } = mountPicker(unique.value);
  const choose = async (query: string): Promise<void> => {
    input.click();
    await nextTick();
    input.value = query;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    await nextTick();
  };
  try {
    await choose('Anime/portrait');
    await choose('one.safetensors');
    expect(writes.mock.calls).toEqual([['Anime/portrait.safetensors'], ['one.safetensors']]);
    expect(input.value).toBe('Shared - v1 (one.safetensors)');
  } finally {
    picker.dispose();
  }
});
