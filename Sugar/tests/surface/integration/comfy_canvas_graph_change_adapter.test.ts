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
/** Verify graph navigation publishes changes without a timer. */

import { bindComfySubgraphOpener } from '../../../frontend/comfyui/ui/surface/ComfySubgraphNavigation.js';
import { jest } from '@jest/globals';
import { ComfyCanvasGraphChangeAdapter } from '../../../frontend/comfyui/ui/surface/ComfyCanvasGraphChangeAdapter.js';

test('publishes host and extension graph transitions and restores Comfy ownership', () => {
  const root = { id: 'root' };
  const nested = { id: 'nested' };
  const originalSetGraph = jest.fn(function (this: { graph: object | null }, graph: object): void {
    this.graph = graph;
  });
  const canvas = {
    graph: null as object | null,
    setGraph: originalSetGraph,
  };
  const adapter = new ComfyCanvasGraphChangeAdapter(canvas);
  const changed = jest.fn();
  adapter.subscribe(changed);

  canvas.setGraph(root);
  adapter.setGraph(nested);

  expect(canvas.graph).toBe(nested);
  expect(originalSetGraph).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenCalledTimes(2);
  adapter.dispose();
  expect(canvas.setGraph).toBe(originalSetGraph);

  canvas.setGraph(root);
  expect(changed).toHaveBeenCalledTimes(2);
});

test('does not publish a failed host graph transition', () => {
  const failure = new Error('navigation failed');
  const canvas = {
    setGraph: jest.fn((_graph: object) => {
      throw failure;
    }),
  };
  const adapter = new ComfyCanvasGraphChangeAdapter(canvas);
  const changed = jest.fn();
  adapter.subscribe(changed);

  expect(() => canvas.setGraph({ id: 'nested' })).toThrow(failure);
  expect(changed).not.toHaveBeenCalled();
  adapter.dispose();
});

test('delegates same-graph undo view restoration without publishing another navigation', () => {
  const graph = { id: 'root' };
  const canvas = {
    graph,
    setGraph: jest.fn(function (this: { graph: object }, value: object): void {
      this.graph = value;
    }),
  };
  const adapter = new ComfyCanvasGraphChangeAdapter(canvas);
  const changed = jest.fn();
  adapter.subscribe(changed);
  canvas.setGraph(graph);
  expect(changed).not.toHaveBeenCalled();
  canvas.setGraph({ id: 'other' });
  expect(changed).toHaveBeenCalledTimes(1);
  adapter.dispose();
});

test('native navigation keeps the captured receiver, return value and later hook ownership', () => {
  const root = { id: 'root' };
  const nested = { id: 'nested' };
  const option = { preserveSelection: true };
  const acknowledgement = { completed: true };
  const native = jest.fn(function (this: { graph: object }, next: object, _option: object) {
    this.graph = next;
    return acknowledgement;
  });
  const canvas = { graph: root, setGraph: native as (next: object, option: object) => object };
  const adapter = new ComfyCanvasGraphChangeAdapter(canvas);
  const observed: object[] = [];
  const unsubscribe = adapter.subscribe(() => observed.push(canvas.graph));
  const foreign = { graph: root };
  expect(canvas.setGraph.call(foreign, nested, option)).toBe(acknowledgement);
  expect(native.mock.contexts).toEqual([canvas]);
  expect(native.mock.calls).toEqual([[nested, option]]);
  expect(foreign.graph).toBe(root);
  expect(observed).toEqual([nested]);
  canvas.setGraph(nested, option);
  expect(observed).toEqual([nested]);
  unsubscribe();
  canvas.setGraph(root, option);
  expect(observed).toEqual([nested]);
  const successor = () => root;
  canvas.setGraph = successor;
  adapter.dispose();
  adapter.dispose();
  expect(canvas.setGraph).toBe(successor);
});

test('the Cube runtime checks the native accessor and keeps the method it captures', () => {
  const first = jest.fn<(...args: unknown[]) => unknown>();
  const failure = new Error('native graph entry failed');
  const captured = jest.fn<(...args: unknown[]) => unknown>().mockReturnValue('native result');
  const replacement = jest.fn<(...args: unknown[]) => unknown>();
  const read = jest
    .fn<() => typeof captured | null>()
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(captured)
    .mockReturnValue(replacement);
  const canvas = {
    get openSubgraph() {
      return read();
    },
  };
  const open = bindComfySubgraphOpener(canvas, 'runtime');
  const graph = {},
    cube = {};
  expect(open?.(graph, cube)).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(captured.mock.contexts[0]).toBe(canvas);
  expect(captured.mock.calls[0]?.[0]).toBe(graph);
  expect(captured.mock.calls[0]?.[1]).toBe(cube);
  captured.mockImplementation(() => {
    throw failure;
  });
  expect(() => open?.(graph, cube)).toThrow(failure);
  expect(first).not.toHaveBeenCalled();
  expect(replacement).not.toHaveBeenCalled();
});

test('an unavailable native opener leaves the existing editor fallback to its caller', () => {
  expect(bindComfySubgraphOpener(undefined, 'action')).toBeUndefined();
  expect(bindComfySubgraphOpener({}, 'runtime')).toBeUndefined();
  const read = jest
    .fn<() => (() => void) | null>()
    .mockReturnValueOnce(() => {})
    .mockReturnValue(null);
  expect(
    bindComfySubgraphOpener(
      {
        get openSubgraph() {
          return read();
        },
      },
      'runtime',
    ),
  ).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
});
