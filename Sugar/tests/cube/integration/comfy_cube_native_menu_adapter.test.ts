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
/** Verify final native menu filtering for Cube operands only. */

import { jest } from '@jest/globals';
import { ComfyCubeNativeMenuAdapter } from '../../../frontend/comfyui/ui/affordance/ComfyCubeNativeMenuAdapter.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';

test('filters structural Cube menu items and preserves ordinary Subgraphs', () => {
  const nativeNodeMenu = jest.fn((_node: unknown) => [
    { content: 'Convert to Subgraph' },
    { content: 'Edit Subgraph Widgets', callback: jest.fn() },
    { content: 'Unpack Subgraph' },
    { content: 'Delete' },
  ]);
  const canvas = {
    selectedItems: new Set<unknown>(),
    getNodeMenuOptions: nativeNodeMenu,
    getCanvasMenuOptions: () => [{ content: 'Convert to Subgraph' }, { content: 'Add Node' }],
  };
  const adapter = new ComfyCubeNativeMenuAdapter(canvas);
  adapter.install();
  const cube = cubeNode();
  const ordinary = { isSubgraphNode: () => true, subgraph: {} };

  expect(canvas.getNodeMenuOptions(cube)).toEqual([{ content: 'Delete' }]);
  expect(canvas.getNodeMenuOptions(ordinary)).toHaveLength(4);
  canvas.selectedItems.add(cube);
  expect(canvas.getCanvasMenuOptions()).toEqual([{ content: 'Add Node' }]);
  adapter.dispose();
  expect(canvas.getNodeMenuOptions).toBe(nativeNodeMenu);
});

/** Build one complete marked Cube node. */
function cubeNode(): CubeNode {
  return {
    id: 'cube-1',
    type: 'definition',
    title: 'Cube',
    pos: [0, 0],
    size: [720, 480],
    properties: {
      sugarcubes_kind: 'cube',
      sugarcubes_cube: { instance_id: 'cube-1' },
      sugarcubes_surface: {},
    },
    inputs: [],
    outputs: [],
    subgraph: {
      id: 'definition',
      name: 'Cube',
      _nodes: [],
      inputs: [],
      outputs: [],
    } as unknown as CubeNode['subgraph'],
    isSubgraphNode: () => true,
    connect() {},
    serialize: () => ({}),
  };
}

test('the native menu reads a replaced selection after the captured host callback returns', () => {
  const cube = cubeNode();
  const calls: unknown[] = [];
  const nativeOptions = [{ content: 'Convert to Subgraph' }, { content: 'Keep' }];
  const canvas = {
    selectedItems: new Set<unknown>(),
    getNodeMenuOptions() {
      calls.push(this);
      return nativeOptions;
    },
    getCanvasMenuOptions() {
      calls.push(this);
      this.selectedItems = new Set([cube]);
      return nativeOptions;
    },
  };
  const originalNodeMenu = canvas.getNodeMenuOptions;
  const originalCanvasMenu = canvas.getCanvasMenuOptions;
  const adapter = new ComfyCubeNativeMenuAdapter(canvas);
  adapter.install();
  adapter.install();
  expect(canvas.getNodeMenuOptions()).toBe(nativeOptions);
  expect(canvas.getCanvasMenuOptions()).toEqual([{ content: 'Keep' }]);
  expect(calls).toEqual([canvas, canvas]);
  adapter.dispose();
  expect(canvas.getCanvasMenuOptions).toBe(originalCanvasMenu);
  expect(canvas.getNodeMenuOptions).toBe(originalNodeMenu);
});

test.each(['before', 'after'])('keeps the peer installed %s the Cube menu filter', (order) => {
  const cube = cubeNode();
  const nativeOptions = [{ content: 'Convert to Subgraph' }, { content: 'Keep' }];
  const canvas = {
    selectedItems: new Set([cube]),
    getNodeMenuOptions: (_node: unknown) => nativeOptions,
    getCanvasMenuOptions: () => nativeOptions,
  };
  const adapter = new ComfyCubeNativeMenuAdapter(canvas);
  if (order === 'after') adapter.install();
  const nodeMenu = canvas.getNodeMenuOptions;
  const canvasMenu = canvas.getCanvasMenuOptions;
  const peerNode = jest.fn((node: unknown) => nodeMenu.call(canvas, node));
  const peerCanvas = jest.fn(() => canvasMenu.call(canvas));
  canvas.getNodeMenuOptions = peerNode;
  canvas.getCanvasMenuOptions = peerCanvas;
  if (order === 'before') adapter.install();

  expect(canvas.getNodeMenuOptions(cube)).toEqual([{ content: 'Keep' }]);
  expect(canvas.getCanvasMenuOptions()).toEqual([{ content: 'Keep' }]);
  adapter.dispose();
  expect(canvas.getNodeMenuOptions).toBe(peerNode);
  expect(canvas.getCanvasMenuOptions).toBe(peerCanvas);
  expect(canvas.getNodeMenuOptions(cube)).toBe(nativeOptions);
  expect(canvas.getCanvasMenuOptions()).toBe(nativeOptions);
  expect(peerNode).toHaveBeenCalledTimes(2);
  expect(peerCanvas).toHaveBeenCalledTimes(2);
});

test('releases forwarded menu methods on a canvas with no own properties', () => {
  const host = {
    selectedItems: new Set(),
    getNodeMenuOptions: () => [],
    getCanvasMenuOptions: () => [],
  };
  const canvas = new Proxy(
    {},
    {
      get: (_, key) => Reflect.get(host, key),
      set: (_, key, value) => Reflect.set(host, key, value),
    },
  );
  const original = { ...host };
  const adapter = new ComfyCubeNativeMenuAdapter(canvas);
  adapter.install();
  expect(host.getNodeMenuOptions).not.toBe(original.getNodeMenuOptions);
  expect(host.getCanvasMenuOptions).not.toBe(original.getCanvasMenuOptions);
  adapter.dispose();
  expect(host).toEqual(original);
});

test('restores inherited menu methods and rolls back a partial installation', () => {
  const proto = {
    selectedItems: new Set(),
    getNodeMenuOptions: () => [],
    getCanvasMenuOptions: () => [],
  };
  const canvas: typeof proto = Object.create(proto);
  const adapter = new ComfyCubeNativeMenuAdapter(canvas);
  adapter.install();
  adapter.dispose();
  expect(Object.hasOwn(canvas, 'getNodeMenuOptions')).toBe(false);
  expect(Object.hasOwn(canvas, 'getCanvasMenuOptions')).toBe(false);
  Object.defineProperty(canvas, 'getCanvasMenuOptions', { value: proto.getCanvasMenuOptions });
  expect(() => adapter.install()).toThrow(TypeError);
  expect(Object.hasOwn(canvas, 'getNodeMenuOptions')).toBe(false);
});

test('native menu acquisition stops at the first unavailable capability', () => {
  for (const unavailable of ['selectedItems', 'getNodeMenuOptions', 'getCanvasMenuOptions']) {
    const reads: string[] = [];
    const canvas = new Proxy(
      {
        selectedItems: new Set(),
        getNodeMenuOptions: () => [],
        getCanvasMenuOptions: () => [],
      },
      {
        get(target, key, receiver) {
          reads.push(String(key));
          return key === unavailable ? undefined : Reflect.get(target, key, receiver);
        },
      },
    );
    expect(() => new ComfyCubeNativeMenuAdapter(canvas)).toThrow(
      'Comfy native menu integration is unavailable.',
    );
    const order = ['selectedItems', 'getNodeMenuOptions', 'getCanvasMenuOptions'];
    expect(reads).toEqual(order.slice(0, order.indexOf(unavailable) + 1));
  }
});
