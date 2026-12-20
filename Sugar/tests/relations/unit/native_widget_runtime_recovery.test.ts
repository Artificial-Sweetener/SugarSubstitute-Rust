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
/** Prove shared fields wait for Comfy's widget assets instead of failing while the page connects. */
import { advanceComfyRuntimeReadiness } from '../../../frontend/comfyui/ui/core/ComfyRuntimeReadiness.js';
import { expect, jest, test } from '@jest/globals';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';
import type { OverrideGroup } from '../../../frontend/comfyui/ui/relations/domain/RelationContracts.js';
import { ComfyRuntimeAssetUnavailableError } from '../../../frontend/comfyui/ui/surface/ComfyRuntimeAssetRequest.js';
import { readNativeWidgetMount } from '../../../frontend/comfyui/ui/surface/NativeWidgetMountBoundary.js';

const numberComponent = { __name: 'WidgetInputNumber' };
const runtime = {
  render: jest.fn(),
  h: jest.fn((type: unknown, props: UnknownRecord) => ({ type, props })),
  components: new Map([['WidgetInputNumber', numberComponent]]),
};
const load = jest.fn<() => Promise<typeof runtime>>();
jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/surface/ComfyNativeWidgetRuntime.js',
  () => ({ loadComfyNativeWidgetRuntime: load }),
);
const { NativeRelationWidgetRenderer } = await import(
  '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js'
);

function group(): OverrideGroup {
  const domain = { kind: 'number' as const, minimum: 0, maximum: 100, step: 1, integer: true };
  return {
    key: 'steps',
    label: 'Steps',
    domain,
    enabled: true,
    value: 20,
    seedMode: 'fixed',
    members: ['a', 'b'].map((id) => ({
      id,
      nodeId: id,
      cubeId: id,
      label: id,
      name: 'steps',
      semantic: 'steps',
      domain,
      value: 20,
    })),
  };
}

test('a widget asset the connection has yet to deliver is retried, not reported, and the field mounts', async () => {
  jest.useFakeTimers();
  try {
    const app = document.createElement('div');
    app.id = 'vue-app';
    Reflect.set(app, '__vue_app__', { _context: {} });
    const root = document.createElement('div');
    document.body.append(app, root);
    load
      .mockRejectedValueOnce(
        new ComfyRuntimeAssetUnavailableError('/assets/WidgetToggleSwitch.js', new TypeError()),
      )
      .mockResolvedValue(runtime);
    const reportError = jest.fn();
    const renderer = new NativeRelationWidgetRenderer(document, reportError);

    const mount = renderer.mount(root, group(), jest.fn(), jest.fn());
    await jest.advanceTimersByTimeAsync(5_000);
    expect(load).toHaveBeenCalledTimes(1);
    advanceComfyRuntimeReadiness(document);
    await jest.advanceTimersByTimeAsync(0);

    expect(reportError).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(2);
    expect(readNativeWidgetMount(root)?.vnode.type).toBe(numberComponent);
    mount.dispose();
  } finally {
    jest.useRealTimers();
  }
});

test('only the newest widget can write after takeover or a readiness change', async () => {
  document.body.replaceChildren();
  const app = document.createElement('div');
  app.id = 'vue-app';
  Reflect.set(app, '__vue_app__', { _context: {} });
  const root = document.createElement('div');
  document.body.append(app, root);
  const report = jest.fn();
  const change = jest.fn();
  load.mockClear().mockResolvedValue(runtime);
  runtime.h.mockClear();
  runtime.render.mockClear();
  const settle = async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  };
  const renderer = new NativeRelationWidgetRenderer(document, report);
  const first = renderer.mount(root, group(), change, jest.fn());
  await settle();
  const edit = () =>
    runtime.h.mock.calls.at(-1)?.[1]['onUpdate:modelValue'] as (value: number) => void;
  const stale = edit();
  const second = renderer.mount(root, group(), change, jest.fn());
  await settle();
  first.dispose();
  const previous = edit();
  stale(4);
  previous(7);
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenLastCalledWith(7);
  advanceComfyRuntimeReadiness(document);
  await settle();
  previous(8);
  edit()(11);
  expect(change).toHaveBeenCalledTimes(2);
  expect(change).toHaveBeenLastCalledWith(11);
  const current = edit();
  second.dispose();
  current(9);
  advanceComfyRuntimeReadiness(document);
  await settle();
  expect(change).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenCalledTimes(3);
  expect(report).not.toHaveBeenCalled();
  expect(runtime.render.mock.calls.filter(([vnode]) => vnode === null)).toHaveLength(3);
  expect(readNativeWidgetMount(root)).toBeFalsy();
});
