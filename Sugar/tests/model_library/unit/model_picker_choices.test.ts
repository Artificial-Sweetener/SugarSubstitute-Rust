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
/** Prove model search and display enrichment never change Comfy's allowable values. */
import {
  modelChoiceFolders,
  filterModelChoices,
  modelPickerChoices,
  orderModelsByTitle,
} from '../../../frontend/comfyui/ui/model_library/ModelPickerChoices.js';
import { effectScope, shallowRef } from 'vue';
import {
  ModelSearch,
  type SearchRequest,
} from '../../../frontend/comfyui/ui/model_library/ModelSearch.js';
import { useModelBrowsing } from '../../../frontend/comfyui/ui/model_library/vue/ModelBrowsing.js';
import { modelChoiceCompletion } from '../../../frontend/comfyui/ui/model_library/ModelPickerCompletion.js';

test('preserves exact values, missing metadata, nested folders, and sentinel choices', () => {
  const values = [
    'None',
    'Anima\\alpha.safetensors',
    'Anima\\Portrait\\beta.safetensors',
    'other/gamma.gguf',
  ];
  const items = modelPickerChoices([], 'loras', values);
  expect(items.map((item) => item.value)).toEqual([values[1], values[2], values[3], values[0]]);
  expect(modelChoiceFolders(items, '')).toEqual(['Anima', 'other']);
  expect(modelChoiceFolders(items, 'Anima')).toEqual(['Anima/Portrait']);
  expect(filterModelChoices(items, '', 'Anima').map((item) => item.title)).toEqual([
    'alpha',
    'beta',
  ]);
  expect(filterModelChoices(items, 'portrait beta', '').map((item) => item.value)).toEqual([
    values[2],
  ]);
  expect(modelChoiceCompletion(items[0], 'al')?.suffix).toBe('pha');
  expect(modelChoiceCompletion(items[0], 'something else')?.text).toBe('alpha');
});

test('orders LoRAs by the name each card shows, not by file name', () => {
  const titled = (value: string, title: string) => ({
    ...requireItem(modelPickerChoices([], 'loras', [value])[0]),
    title,
  });
  const items = [
    titled('Anima/2xy_seapall.safetensors', 'Seapall - Artist Style'),
    titled('Anima/420core.safetensors', '420core'),
    titled('Anima/ag_botis.safetensors', 'AG: Botis - Polished'),
    titled('Anima/zz_bluethebone.safetensors', 'bluethebone'),
    titled('Anima/b_dup.safetensors', 'Duplicate'),
    titled('Anima/a_dup.safetensors', 'duplicate'),
    // No page metadata: the picker titles it with its file name and orders it by that.
    ...modelPickerChoices([], 'loras', ['Anima/90s_vibrant.safetensors']),
  ];
  expect(orderModelsByTitle(items).map((item) => item.title)).toEqual([
    '420core',
    '90s_vibrant',
    'AG: Botis - Polished',
    'bluethebone',
    'Duplicate',
    'duplicate',
    'Seapall - Artist Style',
  ]);
  // Equal names keep a stable order by path.
  const tied = [titled('b/x.safetensors', 'Same'), titled('a/x.safetensors', 'Same')];
  expect(orderModelsByTitle(tied).map((item) => item.value)).toEqual([
    'a/x.safetensors',
    'b/x.safetensors',
  ]);
});

test('lists folders case-insensitively', () => {
  const items = modelPickerChoices([], 'loras', [
    'zeta/a.safetensors',
    'Anima/b.safetensors',
    'beta/c.safetensors',
  ]);
  expect(modelChoiceFolders(items, '')).toEqual(['Anima', 'beta', 'zeta']);
});

/** Narrow a fixture item that must exist. */
function requireItem<T>(item: T | undefined): T {
  if (item === undefined) throw new Error('fixture item missing');
  return item;
}

test('renders markup-like labels as unchanged text data', () => {
  const items = modelPickerChoices([], 'loras', ['<img src=x onerror=bad>.safetensors']);
  expect(items[0]?.title).toBe('<img src=x onerror=bad>');
});

test.each(['field', 'chooser'] as const)(
  '%s rejects late matches and defers Enter until the current search completes',
  async (surface) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    const messages: SearchRequest[] = [];
    const worker = {
      postMessage(message: SearchRequest) {
        messages.push(message);
      },
      terminate() {},
      onmessage: null,
    } as unknown as Worker;
    const service = new ModelSearch(
      (error) => {
        throw error;
      },
      () => worker,
    );
    const scope = effectScope();
    const choices = shallowRef(modelPickerChoices([], 'loras', ['one/alpha.pt', 'two/beta.pt']));
    const selected: string[] = [];
    const respond = async (positions: number[]) => {
      worker.onmessage?.call(worker, new MessageEvent('message', { data: positions }));
      await Promise.resolve();
    };
    try {
      Object.defineProperty(globalThis, 'Worker', { configurable: true, value: class {} });
      const view = scope.run(() => useModelBrowsing(() => choices.value, surface, service));
      if (!view) throw Error('missing view');
      view.search('a');
      view.search('be');
      view.accept((item) => selected.push(item.value));
      await respond([0, 1]);
      expect(selected).toEqual([]);
      expect(messages[2]).toEqual({ surface, terms: ['be'], candidates: null });
      await respond([1]);
      expect(selected).toEqual(['two/beta.pt']);
      view.open('two');
      expect(view.visible.value).toHaveLength(1);
      expect(view.complete()).toBe(true);
      expect(view.query.value).toBe('beta');
      await respond([1]);
      choices.value = modelPickerChoices([], 'loras', [
        'one/alpha.pt',
        'two/beta.pt',
        'two/betamax.pt',
      ]);
      expect(messages.at(-2)).toMatchObject({ surface, changed: [{ value: 'two/betamax.pt' }] });
      await respond([1, 2]);
      expect(view.visible.value).toHaveLength(2);
      view.search('unmounted');
      view.accept((item) => selected.push(item.value));
      scope.stop();
      await respond([0]);
      expect(selected).toHaveLength(1);
    } finally {
      scope.stop();
      service.dispose();
      if (old) Object.defineProperty(globalThis, 'Worker', old);
      else Reflect.deleteProperty(globalThis, 'Worker');
    }
  },
);
test('the same catalog worker serves both picker surfaces and falls back on failure', async () => {
  let starts = 0;
  const errors: unknown[] = [];
  const worker = { postMessage() {}, terminate() {}, onmessage: null } as unknown as Worker;
  const service = new ModelSearch(
    (error) => errors.push(error),
    () => {
      starts++;
      return worker;
    },
  );
  const choices = modelPickerChoices([], 'loras', ['one/alpha.pt', 'two/beta.pt']);
  const first = service.browser('field', choices)('beta', () => true);
  const second = service.browser('chooser', choices)('alpha', () => true);
  worker.onmessage?.call(worker, new MessageEvent('message', { data: [1] }));
  worker.onmessageerror?.call(worker, new MessageEvent('messageerror'));
  expect(await first).toEqual([choices[1]]);
  expect(await second).toEqual([choices[0]]);
  expect(starts).toBe(1);
  expect(errors).toHaveLength(1);
  service.dispose();
});

test('Comfy extension discovery preserves the host page message handler', async () => {
  const previous = window.onmessage;
  const received: unknown[] = [];
  window.onmessage = (event) => {
    received.push(event.data);
  };
  try {
    const handler = window.onmessage;
    await import('../../../frontend/comfyui/ui/model_library/ModelSearchWorker.js');
    expect(window.onmessage).toBe(handler);
    const reply = { protocol: 'sugarcubes.canvas', requestId: 1, type: 'context.reply' };
    window.dispatchEvent(new MessageEvent('message', { data: reply }));
    expect(received).toEqual([reply]);
  } finally {
    window.onmessage = previous;
  }
});
