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
/** Verify the shared Comfy root mutation boundary preserves host ownership. */

import { jest } from '@jest/globals';
import { ComfyCubeRootMutationAdapter } from '../../../frontend/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import { NativeSubgraphChangeObserver } from '../../../frontend/comfyui/ui/surface/NativeSubgraphChangeObserver.js';

test('binds root mutations and narrows dynamic link values', () => {
  const node = { id: 'cube' } as CubeNode;
  const add = jest.fn();
  const remove = jest.fn();
  const getNodeById = jest.fn(() => node);
  const getLink = jest.fn((id: unknown) => (id === 1 ? { id: 1 } : 'invalid'));
  const adapter = new ComfyCubeRootMutationAdapter({ add, remove, getNodeById, getLink });

  adapter.add(node);
  adapter.remove(node);

  expect(add).toHaveBeenCalledWith(node);
  expect(remove).toHaveBeenCalledWith(node, { preserveSubgraphDefinitions: true });
  expect(adapter.getNodeById('cube')).toBe(node);
  expect(adapter.getLink(1)).toEqual({ id: 1 });
  expect(adapter.getLink(2)).toBeNull();
});

test('notifies observers installed after adapter construction and after observer replacement', async () => {
  const node = { id: 'cube' } as CubeNode;
  const graph = { add: jest.fn(), remove: jest.fn(), getNodeById: jest.fn(), getLink: jest.fn() };
  const adapter = new ComfyCubeRootMutationAdapter(graph);
  const relations = jest.fn();
  const outputs = jest.fn();
  const relationObserver = new NativeSubgraphChangeObserver(graph, relations);
  let outputObserver = new NativeSubgraphChangeObserver(graph, outputs);
  adapter.add(node);
  await Promise.resolve();
  expect(relations).toHaveBeenCalledWith([{ kind: 'add', info: node }]);
  expect(outputs).toHaveBeenCalledWith([{ kind: 'add', info: node }]);
  outputObserver.dispose();
  outputObserver = new NativeSubgraphChangeObserver(graph, outputs);
  adapter.remove(node);
  await Promise.resolve();
  expect(relations).toHaveBeenLastCalledWith([{ kind: 'remove', info: node }]);
  expect(outputs).toHaveBeenLastCalledWith([{ kind: 'remove', info: node }]);
  outputObserver.dispose();
  relationObserver.dispose();
});

test('fails closed if a required host method becomes unavailable', () => {
  const graph = { add: jest.fn(), remove: jest.fn(), getNodeById: jest.fn(), getLink: jest.fn() };
  const adapter = new ComfyCubeRootMutationAdapter(graph);
  Reflect.set(graph, 'add', null);
  expect(() => adapter.add({ id: 'cube' } as CubeNode)).toThrow('LGraph.add is unavailable.');
});

test('root link lookup follows a replacement hook and reports removal at the next call', () => {
  const graph = {
    add: jest.fn(),
    remove: jest.fn(),
    getNodeById: jest.fn(),
    getLink: () => ({ id: 1 }),
  };
  const adapter = new ComfyCubeRootMutationAdapter(graph);
  const link = { id: 2 };
  graph.getLink = function () {
    expect(this).toBe(graph);
    return link;
  };
  expect(adapter.getLink(2)).toBe(link);
  Reflect.set(graph, 'getLink', null);
  expect(() => adapter.getLink(2)).toThrow('LGraph.getLink is unavailable.');
});

/** Build a root graph whose Cube instantiates a definition nesting another definition. */
function definitionTree() {
  const nested = { id: 'nested', _nodes: [] as object[] };
  const inner = { isSubgraphNode: () => true, subgraph: nested };
  const definition = { id: 'definition', _nodes: [inner] };
  const cube = {
    id: 'cube',
    isSubgraphNode: () => true,
    subgraph: definition,
  } as unknown as CubeNode;
  const subgraphs = new Map<string, object>([
    ['definition', definition],
    ['nested', nested],
  ]);
  const releaseSubgraphs = jest.fn((released: { id: string }[]) => {
    for (const item of released) subgraphs.delete(item.id);
  });
  const graph = {
    _nodes: [] as object[],
    subgraphs,
    add: jest.fn(),
    remove: jest.fn(),
    releaseSubgraphs,
    getNodeById: jest.fn(),
    getLink: jest.fn(),
  };
  return { graph, cube, definition, nested, releaseSubgraphs };
}

test('removes a Cube keeping its definition so a rolled-back transaction can restore it', () => {
  const { graph, cube } = definitionTree();
  new ComfyCubeRootMutationAdapter(graph).remove(cube);
  expect(graph.remove).toHaveBeenCalledWith(cube, { preserveSubgraphDefinitions: true });
});

test('releases a finally removed Cube definition and its nested definitions once unused', () => {
  const { graph, cube, definition, nested, releaseSubgraphs } = definitionTree();
  const adapter = new ComfyCubeRootMutationAdapter(graph);

  adapter.releaseDefinitions([cube]);
  adapter.releaseDefinitions([cube]);

  expect(releaseSubgraphs).toHaveBeenCalledTimes(1);
  expect(releaseSubgraphs).toHaveBeenCalledWith([nested, definition]);
});

test('keeps a definition another live Cube still instantiates', () => {
  const { graph, cube, definition, releaseSubgraphs } = definitionTree();
  graph._nodes.push({ isSubgraphNode: () => true, subgraph: definition });

  new ComfyCubeRootMutationAdapter(graph).releaseDefinitions([cube]);

  expect(releaseSubgraphs).not.toHaveBeenCalled();
});

test('leaves release to removal itself on hosts without a release method', () => {
  const { graph, cube } = definitionTree();
  const { releaseSubgraphs: _released, ...olderHost } = graph;

  expect(() =>
    new ComfyCubeRootMutationAdapter(olderHost).releaseDefinitions([cube]),
  ).not.toThrow();
  expect(olderHost.subgraphs.size).toBe(2);
});
