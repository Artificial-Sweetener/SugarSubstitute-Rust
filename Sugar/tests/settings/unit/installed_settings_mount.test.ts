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

/** Exercise competing projections and application changes with the module boundary controlled. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { advanceComfyRuntimeReadiness } from '../../../frontend/comfyui/ui/core/ComfyRuntimeReadiness.js';
import type { ComfySettingsSelectComponent } from '../../../frontend/comfyui/ui/surface/ComfySettingsComponents.js';

const select: ComfySettingsSelectComponent = { form: 'primeVue', component: { name: 'Select' } };
const load = jest.fn(async (): Promise<ComfySettingsSelectComponent> => select);
const render = jest.fn<(vnode: unknown, target: HTMLElement) => void>();
const vue = jest.fn(async () => ({
  h: (_component: unknown, props: unknown) => ({ props }),
  render,
}));
jest.unstable_mockModule('../../../frontend/comfyui/ui/surface/ComfySettingsComponents.js', () => ({
  loadComfySettingsSelectComponent: load,
  loadComfySettingsTagEntryComponents: jest.fn(),
}));
jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js',
  () => ({ loadComfyVueRenderRuntime: vue }),
);
const { InstalledComfySettingsSelectRenderer } = await import(
  '../../../frontend/comfyui/ui/controls/ComfySettingsSelect.js'
);

function installed() {
  const entry = document.createElement('script');
  entry.type = 'module';
  entry.src = '/assets/index-settings.js';
  document.head.append(entry);
  const root = document.createElement('div');
  root.id = 'vue-app';
  const replace = () => Object.assign(root, { __vue_app__: { _context: {} } });
  replace();
  const first = document.createElement('div');
  const second = document.createElement('div');
  document.body.append(root, first, second);
  const props = {
    ariaLabel: 'Storage',
    value: 'user',
    options: [{ value: 'user', label: 'Personal' }],
    onChange: jest.fn(),
  };
  const mount = (target: HTMLElement) =>
    new InstalledComfySettingsSelectRenderer(document).mountSingle(target, props);
  return { mount, first, second, props, replace, entry };
}
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
  advanceComfyRuntimeReadiness(document);
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

test('two Settings owners share one flight and only the current owner can clear or edit its target', async () => {
  const { mount, first, second, props, replace } = installed();
  const one = mount(first);
  const two = mount(second);
  await settled();
  expect(render).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenCalledTimes(1);
  expect(vue).toHaveBeenCalledTimes(1);
  const stale = render.mock.calls[0]?.[0] as {
    props: { 'onUpdate:modelValue': (value: string) => void };
  };
  const next = mount(first);
  one.unmount();
  await settled();
  expect(render).toHaveBeenCalledTimes(4);
  stale.props['onUpdate:modelValue']('retired');
  expect(props.onChange).not.toHaveBeenCalled();
  replace();
  two.update(props);
  next.update(props);
  await settled();
  expect(load).toHaveBeenCalledTimes(2);
  expect(vue).toHaveBeenCalledTimes(2);
  two.unmount();
  next.unmount();
  expect(render.mock.calls.filter(([node]) => node === null)).toHaveLength(5);
  advanceComfyRuntimeReadiness(document);
  await settled();
  expect(load).toHaveBeenCalledTimes(2);
});

test('an invalidated Settings import cannot publish over its replacement or into a detached target', async () => {
  let finish: (value: ComfySettingsSelectComponent) => void = () => undefined;
  load.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { mount, first, second } = installed();
  const a = mount(first);
  const b = mount(second);
  second.remove();
  advanceComfyRuntimeReadiness(document);
  await settled();
  finish(select);
  await settled();
  expect(render).toHaveBeenCalledTimes(1);
  expect(render).toHaveBeenCalledWith(expect.anything(), first);
  a.unmount();
  b.unmount();
  expect(render).toHaveBeenCalledTimes(2);
});

test('Settings failures remain local to a generation and warm updates never traverse scripts', async () => {
  const { mount, first, props, entry } = installed();
  const report = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  load.mockRejectedValueOnce(new Error('offline'));
  const handle = mount(first);
  await settled();
  expect(first.dataset.comfySettingsControlState).toBe('unavailable');
  handle.update(props);
  await settled();
  expect(load).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledTimes(1);
  advanceComfyRuntimeReadiness(document);
  await settled();
  expect(first.dataset.comfySettingsControlState).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
  const scripts = jest.spyOn(document, 'scripts', 'get');
  for (let i = 0; i < 200; i++) handle.update(props);
  await settled();
  expect(scripts).not.toHaveBeenCalled();
  expect(render).toHaveBeenCalledTimes(2);
  entry.src = '/assets/index-next.js';
  handle.update(props);
  await settled();
  expect(load).toHaveBeenCalledTimes(3);
  handle.unmount();
});
