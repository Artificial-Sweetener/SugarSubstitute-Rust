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

type GraphMethod = 'getNodeById' | 'getLink' | 'add' | 'remove';
const methods: readonly GraphMethod[] = ['getNodeById', 'getLink', 'add', 'remove'];

/** A root graph whose four methods record their receiver and the version that answered. */
function versionedGraph() {
  const calls: [GraphMethod, string, unknown][] = [];
  const graph: Record<string, unknown> = {};
  const install = (name: GraphMethod, version: string): void => {
    graph[name] = function (this: unknown, ...args: unknown[]) {
      calls.push([name, version, this]);
      return name === 'getLink' ? { id: args[0], version } : version;
    };
  };
  for (const name of methods) install(name, 'v1');
  return { graph, calls, install };
}

function invoke(adapter: ComfyCubeRootMutationAdapter, name: GraphMethod): void {
  const node = { id: 7 } as CubeNode;
  if (name === 'add') adapter.add(node);
  else if (name === 'remove') adapter.remove(node);
  else if (name === 'getNodeById') adapter.getNodeById(7);
  else adapter.getLink(7);
}

test.each(methods)(
  '%s alone follows its replacement on the bound graph while the other methods keep theirs',
  (name) => {
    const { graph, calls, install } = versionedGraph();
    const adapter = new ComfyCubeRootMutationAdapter(graph);
    install(name, 'v2');
    for (const each of methods) invoke(adapter, each);
    expect(calls).toEqual(methods.map((each) => [each, each === name ? 'v2' : 'v1', graph]));
  },
);

test.each(methods)(
  '%s alone fails when its method is removed and the others still work',
  (name) => {
    const { graph, calls } = versionedGraph();
    const adapter = new ComfyCubeRootMutationAdapter(graph);
    Reflect.deleteProperty(graph, name);
    expect(() => invoke(adapter, name)).toThrow(`LGraph.${name} is unavailable.`);
    for (const each of methods.filter((other) => other !== name)) invoke(adapter, each);
    expect(calls.map(([each]) => each)).toEqual(methods.filter((other) => other !== name));
  },
);

test('a graph without a required method is refused when the adapter binds', () => {
  for (const name of methods) {
    const { graph } = versionedGraph();
    Reflect.deleteProperty(graph, name);
    expect(() => new ComfyCubeRootMutationAdapter(graph)).toThrow(`LGraph.${name} is unavailable.`);
  }
});

test('a replaced graph receives nothing from the adapter of the runtime it retired', () => {
  const retired = versionedGraph();
  const adapter = new ComfyCubeRootMutationAdapter(retired.graph);
  const subgraphs = new Map();
  const releaseSubgraphs = jest.fn();
  Object.assign(retired.graph, { subgraphs, releaseSubgraphs, _nodes: [] });
  adapter.retire();
  for (const name of methods)
    expect(() => invoke(adapter, name)).toThrow(
      'Comfy root graph of this Cube runtime was replaced',
    );
  expect(() => adapter.releaseDefinitions([{ id: 'cube' } as CubeNode])).toThrow(
    'Comfy root graph of this Cube runtime was replaced',
  );
  expect(retired.calls).toEqual([]);
  expect(releaseSubgraphs).not.toHaveBeenCalled();
  // The runtime built for the next graph addresses only that graph.
  const next = versionedGraph();
  for (const name of methods) invoke(new ComfyCubeRootMutationAdapter(next.graph), name);
  expect(next.calls.every(([, , receiver]) => receiver === next.graph)).toBe(true);
  expect(retired.calls).toEqual([]);
});

test('a presented root change invalidates all old operations before disposal, even after return', () => {
  const first = versionedGraph(),
    next = versionedGraph();
  let presented = first.graph;
  const adapter = new ComfyCubeRootMutationAdapter(first.graph, () => presented);
  presented = next.graph;
  for (const name of methods) expect(() => invoke(adapter, name)).toThrow('replaced');
  presented = first.graph;
  expect(() => adapter.assertReversibleTopology()).toThrow('replaced');
  expect(first.calls).toEqual([]);
  expect(next.calls).toEqual([]);
});

test('rollback re-registers the original definition before insertion on hosts that drop it', () => {
  const { graph, cube, definition, nested } = definitionTree();
  graph.remove.mockImplementation(() => {
    graph.subgraphs.delete('definition');
    throw Error('after removal');
  });
  graph.add.mockImplementation(() => {
    expect(graph.subgraphs.get('definition')).toBe(definition);
  });
  const adapter = new ComfyCubeRootMutationAdapter(graph);
  expect(() => adapter.remove(cube)).toThrow('after removal');
  adapter.add(cube);
  expect(graph.subgraphs.get('nested')).toBe(nested);
  expect(graph.add).toHaveBeenCalledTimes(1);
});

test('rollback refuses to overwrite another definition registered under the old id', () => {
  const { graph, cube } = definitionTree();
  const replacement = { id: 'definition' };
  graph.remove.mockImplementation(() => {
    graph.subgraphs.set('definition', replacement);
  });
  const adapter = new ComfyCubeRootMutationAdapter(graph);
  adapter.remove(cube);
  expect(() => adapter.add(cube)).toThrow('definition');
  expect(graph.subgraphs.get('definition')).toBe(replacement);
  expect(graph.add).not.toHaveBeenCalled();
});
