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
/** Prove host app-mode validation, precise notifications, and subscription teardown. */
import { expect, jest, test } from '@jest/globals';
import { captureComfyStoreSubscription } from '../../../frontend/comfyui/ui/core/ComfyStoreSubscription.js';
import { createComfyAppModeSource } from '../../../frontend/comfyui/ui/core/ComfyAppMode.js';

test.each([null, {}, { extensionManager: null }, { extensionManager: { workflow: 42 } }])(
  'supports older hosts without an app-mode store: %p',
  (host) => {
    const source = createComfyAppModeSource(host);
    expect(source.active).toBe(false);
    const changed = jest.fn();
    source.subscribe(changed)();
    expect(changed).not.toHaveBeenCalled();
  },
);

test('reads initial and active modes and ignores unrelated workflow mutations', () => {
  let notify = (): void => undefined;
  const unsubscribe = jest.fn();
  const workflow = {
    activeWorkflow: { initialMode: 'app', activeMode: undefined as string | undefined },
    $subscribe: jest.fn((listener: () => void) => {
      notify = listener;
      return unsubscribe;
    }),
  };
  const source = createComfyAppModeSource({ extensionManager: { workflow } });
  expect(source.active).toBe(true);
  const changed = jest.fn();
  const release = source.subscribe(changed);
  expect(workflow.$subscribe).toHaveBeenCalledWith(expect.any(Function), {
    detached: true,
    flush: 'sync',
  });
  for (const mode of [
    'app',
    'builder:arrange',
    'graph',
    'builder:inputs',
    'builder:outputs',
    'app',
  ]) {
    workflow.activeWorkflow.activeMode = mode;
    notify();
    expect(source.active).toBe(mode === 'app' || mode === 'builder:arrange');
  }
  expect(changed.mock.calls).toEqual([[false], [true]]);
  release();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  workflow.activeWorkflow.activeMode = 'graph';
  notify();
  expect(changed).toHaveBeenCalledTimes(2);
});

test('keeps the validated workflow store while reading the current document for every mode decision', () => {
  const reads: string[] = [];
  let selected = 'app';
  const workflow = Object.defineProperty({}, 'activeWorkflow', {
    get() {
      reads.push('document');
      return {
        activeMode: reads.filter((read) => read === 'document').length % 2 ? 'unknown' : selected,
      };
    },
  });
  let managerReads = 0;
  const manager = Object.defineProperty({}, 'workflow', {
    get() {
      reads.push('store');
      return reads.filter((read) => read === 'store').length === 1 ? {} : workflow;
    },
  });
  const app = Object.defineProperty({}, 'extensionManager', {
    get() {
      reads.push('manager');
      return ++managerReads === 1 ? {} : manager;
    },
  });
  const source = createComfyAppModeSource(app);
  expect(reads).toEqual(['manager', 'manager', 'store', 'store']);
  expect(source.active).toBe(true);
  selected = 'graph';
  expect(source.active).toBe(false);
  expect(reads).toEqual([
    'manager',
    'manager',
    'store',
    'store',
    'document',
    'document',
    'document',
    'document',
  ]);
});

test('propagates a host getter failure before installing workflow subscriptions', () => {
  const failure = new Error('workspace starting');
  const host = {
    get extensionManager(): unknown {
      throw failure;
    },
  };
  expect(() => createComfyAppModeSource(host)).toThrow(failure);
});

test('preserves the native failure when a validated manager or store disappears on its second read', () => {
  let managerReads = 0;
  expect(() =>
    createComfyAppModeSource({
      get extensionManager() {
        return ++managerReads === 1 ? {} : null;
      },
    }),
  ).toThrow(TypeError);
  expect(managerReads).toBe(2);
  let storeReads = 0;
  const mode = createComfyAppModeSource({
    extensionManager: {
      get workflow() {
        return ++storeReads === 1 ? {} : null;
      },
    },
  });
  expect(() => mode.active).toThrow(TypeError);
  expect(() => mode.subscribe(() => undefined)).toThrow(TypeError);
  expect(storeReads).toBe(2);
});

test('captured subscriptions keep the store receiver, flush phase and raw teardown', () => {
  const listener = jest.fn();
  const stop = { host: 'retired' };
  const attach = jest.fn((_listener: () => void, _options: object) => stop);
  let reads = 0;
  const store = {
    get $subscribe() {
      return ++reads === 1 ? attach : undefined;
    },
  };
  const subscribe = captureComfyStoreSubscription(store);
  expect(subscribe?.(listener, 'sync')).toBe(stop);
  expect(subscribe?.(listener, 'post')).toBe(stop);
  expect(attach.mock.contexts).toEqual([store, store]);
  expect(attach.mock.calls).toEqual([
    [listener, { detached: true, flush: 'sync' }],
    [listener, { detached: true, flush: 'post' }],
  ]);
  expect(attach.mock.calls[0]?.[1]).not.toBe(attach.mock.calls[1]?.[1]);
  expect(captureComfyStoreSubscription(store)).toBeNull();
  expect(reads).toBe(2);
});
