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

/** Replay the installed declaration forms against controlled module exports. */
import { beforeEach, afterEach, expect, jest, test } from '@jest/globals';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';
const controls = ['WidgetInputNumber', 'WidgetSelect', 'WidgetInputText', 'WidgetToggleSwitch'];
const entry = (name: string, index: number) =>
  'c' +
  String(index) +
  '=p(()=>v(()=>import("./' +
  name +
  '-next.js"),__vite__mapDeps([1]),import.meta.url))';
let source = '';
const read = jest.fn(async () => source);
let generation = { read };
const load = jest.fn(async (url: string): Promise<UnknownRecord> => {
  const __name = url.split('/').pop()?.split('-')[0];
  return {
    default: {
      __name,
      props: { widgetId: {}, displayLabel: {}, modelValue: {} },
      emits: ['update:modelValue'],
      setup: jest.fn(),
    },
  };
});
jest.unstable_mockModule('../../../frontend/comfyui/ui/surface/ComfyRuntimeDiscovery.js', () => ({
  comfyRuntimeDiscovery: () => generation,
}));
jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js',
  () => ({
    loadComfyVueRenderRuntime: async () => ({ render: jest.fn(), h: jest.fn() }),
    installedImporter: () => load,
  }),
);
const { loadComfyNativeWidgetRuntime: acquire } = await import(
  '../../../frontend/comfyui/ui/surface/ComfyNativeWidgetRuntime.js'
);
beforeEach(() => {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/assets/index-fixture.js';
  document.head.replaceChildren(script);
  generation = { read };
  source = controls.map(entry).join(',');
});
afterEach(() => {
  document.head.replaceChildren();
  jest.clearAllMocks();
});
test('the complete registry loads once and a quoted decoy cannot select an unrelated widget', async () => {
  source = '"./WidgetSelect-decoy.js";' + source;
  const [a, b] = await Promise.all([acquire(document), acquire(document)]);
  expect(a).toBe(b);
  expect([...a.components.keys()]).toEqual(controls);
  expect(load).toHaveBeenCalledTimes(4);
  expect(load.mock.calls.every(([url]) => url.endsWith('-next.js'))).toBe(true);
  for (const component of a.components.values()) expect(component.setup).not.toHaveBeenCalled();
});
test('a second widget owner or unrelated factory blocks every import', async () => {
  source += ',' + entry('WidgetSelect', 5).replace('next', 'extra');
  await expect(acquire(document)).rejects.toThrow(/ambiguous/i);
  generation = { read };
  source = controls.map(entry).join(',').replace('=p(', '=unrelated(');
  await expect(acquire(document)).rejects.toThrow(/incomplete/i);
  expect(load).not.toHaveBeenCalled();
});
test('a widget with conflicting inputs cannot bind and remains negative for that application', async () => {
  load.mockResolvedValueOnce({
    default: {
      __name: 'WidgetInputNumber',
      props: { widget: {}, widgetId: {}, displayLabel: {}, modelValue: {} },
      emits: ['update:modelValue'],
      setup: jest.fn(),
    },
  });
  await expect(acquire(document)).rejects.toThrow(/incompatible/i);
  await expect(acquire(document)).rejects.toThrow(/incompatible/i);
  expect(load).toHaveBeenCalledTimes(1);
  generation = { read };
  await expect(acquire(document)).resolves.toHaveProperty('components');
  expect(load).toHaveBeenCalledTimes(5);
});

test('an accessor cannot act as a widget module binding', async () => {
  const getter = jest.fn();
  load.mockResolvedValueOnce(Object.defineProperty({}, 'default', { get: getter }));
  await expect(acquire(document)).rejects.toThrow(/incompatible/i);
  expect(getter).not.toHaveBeenCalled();
});
