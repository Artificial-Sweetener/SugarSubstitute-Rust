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
/** Prove the overlay's host callbacks keep the host working, release cleanly and respect other wrappers. */
import { expect, jest, test } from '@jest/globals';
import { OverlayGraphHookLifecycle } from '../../../frontend/comfyui/ui/overlays/OverlayGraphHookLifecycle.js';

type Callback = (this: unknown, ...args: unknown[]) => unknown;
const canvasMembers = [
  'onAfterChange',
  'onNodeMoved',
  'processMouseDown',
  'processMouseUp',
] as const;

/** A host canvas class whose four callbacks live on the prototype, as LiteGraph's do. */
function hostCanvas() {
  const calls: [string, unknown, unknown[]][] = [];
  const prototype: Record<string, Callback> = {};
  for (const name of canvasMembers)
    prototype[name] = function (this: unknown, ...args: unknown[]) {
      calls.push([name, this, args]);
      return `${name} result`;
    };
  const graph = { _nodes: [] };
  const canvas = Object.assign(Object.create(prototype) as Record<string, unknown>, { graph });
  return { canvas, prototype, graph, calls };
}

function lifecycle(canvas: object) {
  const errors: unknown[] = [];
  const collapse = jest.fn(function (this: { flags: { collapsed?: boolean } }) {
    this.flags.collapsed = !this.flags.collapsed;
    return 'collapsed';
  });
  const nodePrototype: Record<string, unknown> = { collapse };
  const clean = jest.fn(() => 'cleaned');
  const app = { canvas, clean };
  const target = {
    snapshotManagedGroupBounds: jest.fn(() => new Map()),
    commitSelectedGroupBounds: jest.fn(() => null),
    commitManagedGroupBoundsChanges: jest.fn(() => []),
    ensureOverlayHook: jest.fn(),
    enqueueNodeMove: jest.fn(),
    flushNodeMoves: jest.fn(),
    scheduleBoundsReconcile: jest.fn(),
    clearGroupDragState: jest.fn(),
    captureGroupDragState: jest.fn(),
    commitGroupDrag: jest.fn(() => null),
    onNodeCollapseToggled: jest.fn(),
  };
  const proximity = {
    resetOverlayState: jest.fn(),
    schedulePreview: jest.fn(),
    isProximityEnabled: () => false,
  };
  const chrome = { handleMouseDown: jest.fn(() => false), handlePointerMove: jest.fn() };
  const requestDirtyRefresh = jest.fn();
  const hooks = new OverlayGraphHookLifecycle({
    adapter: {
      getApp: () => app,
      getLiteGraph: () => ({ LGraphNode: { prototype: nodePrototype } }),
      getConsole: () => ({ error: (_message: unknown, error: unknown) => errors.push(error) }),
    },
    scheduler: { timeout: jest.fn(() => null) },
    target,
    proximity,
    chrome,
    proximityPointerMoves: { attach: jest.fn() },
    proximityGraphMutations: { attach: jest.fn() },
    events: null,
    requestDirtyRefresh,
    containmentService: null,
    collisionService: null,
  } as unknown as ConstructorParameters<typeof OverlayGraphHookLifecycle>[0]);
  const install = (): void => {
    hooks.ensureGraphHooks();
    hooks.ensureCollapseHook();
    hooks.ensureCleanHook();
  };
  return {
    hooks,
    install,
    target,
    chrome,
    errors,
    app,
    clean,
    nodePrototype,
    collapse,
    requestDirtyRefresh,
  };
}

test('a SugarCubes failure inside a wrapped callback is reported and the host callback still runs', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  overlay.install();
  const failure = new Error('overlay bookkeeping failed');
  overlay.target.snapshotManagedGroupBounds.mockImplementation(() => {
    throw failure;
  });
  overlay.chrome.handleMouseDown.mockImplementation(() => {
    throw failure;
  });
  overlay.target.enqueueNodeMove.mockImplementation(() => {
    throw failure;
  });
  const event = { type: 'pointerdown' };
  const after = host.canvas.onAfterChange as Callback;
  const down = host.canvas.processMouseDown as Callback;
  const moved = host.canvas.onNodeMoved as Callback;
  expect(after.call(host.canvas, 'a', 1)).toBe('onAfterChange result');
  expect(down.call(host.canvas, event)).toBe('processMouseDown result');
  expect(moved.call(host.canvas, 'node')).toBe('onNodeMoved result');
  expect(host.calls).toEqual([
    ['onAfterChange', host.canvas, ['a', 1]],
    ['processMouseDown', host.canvas, [event]],
    ['onNodeMoved', host.canvas, ['node']],
  ]);
  expect(overlay.errors).toEqual([failure, failure, failure, failure]);
  // The work after the host's change still ran, until its own failure.
  expect(overlay.target.ensureOverlayHook).toHaveBeenCalledTimes(1);
});

test('the host callback keeps its own errors and rejections', async () => {
  const host = hostCanvas();
  const native = new Error('native failure');
  host.prototype.onAfterChange = () => {
    throw native;
  };
  const rejected = Promise.reject(new Error('native rejection'));
  rejected.catch(() => undefined);
  host.prototype.processMouseUp = () => rejected;
  const overlay = lifecycle(host.canvas);
  overlay.install();
  expect(() => (host.canvas.onAfterChange as Callback).call(host.canvas)).toThrow(native);
  expect((host.canvas.processMouseUp as Callback).call(host.canvas)).toBe(rejected);
  await expect(rejected).rejects.toThrow('native rejection');
  expect(overlay.errors).toEqual([]);
});

test('release puts back every host member it replaced, newest first, and stops its retries', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  const ownClean = overlay.app.clean;
  overlay.install();
  for (const name of canvasMembers) expect(Object.hasOwn(host.canvas, name)).toBe(true);
  expect(overlay.app.clean).not.toBe(ownClean);
  expect(overlay.nodePrototype.collapse).not.toBe(overlay.collapse);
  overlay.hooks.dispose();
  // Inherited members become inherited again; own members get their own value back.
  for (const name of canvasMembers) expect(Object.hasOwn(host.canvas, name)).toBe(false);
  expect(overlay.app.clean).toBe(ownClean);
  expect(overlay.nodePrototype.collapse).toBe(overlay.collapse);
  expect(overlay.nodePrototype.__sugarcubes_collapse_hooked).toBeUndefined();
  expect(overlay.nodePrototype.__sugarcubes_collapse_manager).toBeUndefined();
  overlay.hooks.ensureGraphHooks();
  overlay.hooks.ensureCleanHook();
  overlay.hooks.ensureCollapseHook();
  expect(Object.hasOwn(host.canvas, 'onAfterChange')).toBe(false);
  expect(overlay.app.clean).toBe(ownClean);
});

test.each(['before', 'after'] as const)(
  'another extension installed %s SugarCubes keeps its receiver, arguments, return and cleanup',
  (order) => {
    const host = hostCanvas();
    const overlay = lifecycle(host.canvas);
    const seen: [unknown, unknown[]][] = [];
    let extensionInstalled: Callback | null = null;
    const installExtension = (): void => {
      const previous = host.canvas.onAfterChange as Callback;
      extensionInstalled = function (this: unknown, ...args: unknown[]) {
        seen.push([this, args]);
        return previous.call(this, ...args);
      };
      host.canvas.onAfterChange = extensionInstalled;
    };
    if (order === 'before') installExtension();
    overlay.install();
    if (order === 'after') installExtension();

    expect((host.canvas.onAfterChange as Callback).call(host.canvas, 'x')).toBe(
      'onAfterChange result',
    );
    expect(seen).toEqual([[host.canvas, ['x']]]);
    expect(overlay.target.snapshotManagedGroupBounds).toHaveBeenCalledTimes(1);

    overlay.hooks.dispose();
    // The extension's wrapper survives either way and SugarCubes no longer acts inside the chain.
    expect(host.canvas.onAfterChange).toBe(extensionInstalled);
    expect((host.canvas.onAfterChange as Callback).call(host.canvas, 'y')).toBe(
      'onAfterChange result',
    );
    expect(seen).toEqual([
      [host.canvas, ['x']],
      [host.canvas, ['y']],
    ]);
    expect(host.calls.filter(([name]) => name === 'onAfterChange')).toHaveLength(2);
    expect(overlay.target.snapshotManagedGroupBounds).toHaveBeenCalledTimes(1);
  },
);

test('a collapse keeps its receiver and result and a failing collapse observer does not stop it', () => {
  const host = hostCanvas();
  const overlay = lifecycle(host.canvas);
  overlay.install();
  const failure = new Error('collapse bookkeeping failed');
  overlay.target.onNodeCollapseToggled.mockImplementation(() => {
    throw failure;
  });
  const node = { flags: { collapsed: false } };
  const collapse = overlay.nodePrototype.collapse as Callback;
  expect(collapse.call(node, true)).toBe('collapsed');
  expect(overlay.collapse.mock.contexts[0]).toBe(node);
  expect(node.flags.collapsed).toBe(true);
  expect(overlay.errors).toEqual([failure]);
});
