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
/** Exercise lookup lifetimes and historical ID matching on Comfy graph objects. */
import {
  captureGraphNodeReader,
  findComfyGraphNode,
  requireGraphNodeReader,
} from '../../../frontend/comfyui/ui/graph/GraphQuery.js';
import type { ComfyGraph, GraphId } from '../../../frontend/comfyui/ui/types/graph.js';

test('node lookup preserves native receivers, replacement timing and the first matching live ID', () => {
  const first = { id: 2 };
  const second = { id: '2' };
  const calls: GraphId[] = [];
  const received: unknown[] = [];
  let reads = 0;
  const graph: ComfyGraph = {
    _nodes: [first, second],
    nodes: [{ id: 'public' }],
    get getNodeById() {
      const sequence = ++reads;
      return function (this: unknown, id: GraphId) {
        received.push(this);
        calls.push(id);
        return id === 'absent' || id === 2 ? false : { id: sequence };
      };
    },
  };
  expect(findComfyGraphNode(graph, null, 'recheck')).toBeNull();
  expect(reads).toBe(0);
  expect(findComfyGraphNode(graph, 'raw', 'capture')).toEqual({ id: 1 });
  expect(findComfyGraphNode(graph, 'raw', 'recheck')).toEqual({ id: 3 });
  expect(findComfyGraphNode(graph, 2, 'capture')).toBe(first);
  expect(findComfyGraphNode(graph, 'absent', 'capture')).toBeNull();
  const captured = captureGraphNodeReader(graph);
  const required = requireGraphNodeReader(graph);
  expect(captured?.('raw')).toEqual({ id: 6 });
  expect(required('raw')).toEqual({ id: 8 });
  expect(calls).toEqual(['raw', 'raw', 2, 'absent', 'raw', 'raw']);
  expect(received.every((owner) => owner === graph)).toBe(true);
  expect(captureGraphNodeReader(null)).toBeNull();
  expect(captureGraphNodeReader({ getNodeById: false })).toBeNull();
  expect(() => requireGraphNodeReader({})).toThrow('LGraph.getNodeById is unavailable.');
  expect(findComfyGraphNode({ nodes: [second] }, 2, 'capture')).toBe(second);
  expect(findComfyGraphNode({ _nodes: [], nodes: [second] }, 2, 'capture')).toBeNull();
});

test('validated subgraph lookup exposes a getter replacement that stopped being callable', () => {
  let reads = 0;
  const graph = {
    get getNodeById() {
      return ++reads === 1 ? () => ({ id: 1 }) : undefined;
    },
  };
  expect(() => findComfyGraphNode(graph, 1, 'recheck')).toThrow(TypeError);
  expect(reads).toBe(2);
  const live = { getNodeById: undefined as unknown };
  live.getNodeById = () => false;
  const required = requireGraphNodeReader(live);
  live.getNodeById = null;
  expect(() => required(1)).toThrow('LGraph.getNodeById is unavailable.');
});
