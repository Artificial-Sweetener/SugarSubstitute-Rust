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
import { describe, expect, jest, test } from '@jest/globals';
import { ComfyCubeRootMutationAdapter } from '../../../frontend/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js';
import { createComfyCubeHistoryAdapter } from '../../../frontend/comfyui/ui/cube/ComfyCubeHistoryAdapter.js';
import { ComfyCubeVersionReplacementAdapter } from '../../../frontend/comfyui/ui/cube/version/ComfyCubeVersionReplacementAdapter.js';
import type { CubeVersionBoundaryMap } from '../../../frontend/comfyui/ui/cube/version/CubeVersionBoundaryMap.js';
import { CubeNodeCatalog } from '../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import type { ComfyLink, GraphId } from '../../../frontend/comfyui/ui/types/graph.js';

const emptyMap = (): CubeVersionBoundaryMap => ({
  inputIdBySlot: new Map(),
  inputSlotById: new Map(),
  outputIdBySlot: new Map(),
  outputSlotById: new Map(),
});

function cube(version: string): CubeNode {
  return {
    id: 'instance',
    title: 'Demo',
    pos: [0, 0],
    size: [400, 300],
    properties: {
      sugarcubes_kind: 'cube',
      sugarcubes_cube: { instance_id: 'instance', cube_version: version },
    },
    inputs: [],
    outputs: [],
    subgraph: {
      id: `definition-${version}`,
      name: 'Demo',
      _nodes: [],
      inputs: [],
      outputs: [],
    } as unknown as CubeNode['subgraph'],
    isSubgraphNode: () => true,
    serialize: () => ({}),
    connect: jest.fn(),
  };
}

describe('ComfyCubeVersionReplacementAdapter', () => {
  test('replaces one catalog entry inside one balanced history boundary', () => {
    const source = cube('1.0.0');
    const target = cube('2.0.0');
    const nodes = new Set<CubeNode>([source]);
    const catalog = new CubeNodeCatalog();
    catalog.add(source);
    const beforeChange = jest.fn();
    const afterChange = jest.fn();
    const replaceSelection = jest.fn();
    const adapter = new ComfyCubeVersionReplacementAdapter({
      graph: new ComfyCubeRootMutationAdapter({
        add: (node: CubeNode) => void nodes.add(node),
        remove: (node: CubeNode) => void nodes.delete(node),
        getNodeById: () => source,
        getLink: () => null,
      }),
      catalog,
      history: { beforeChange, afterChange },
      selection: { replace: replaceSelection },
      logger: console,
    });

    adapter.replace({ source, target, sourceBoundaries: emptyMap(), targetBoundaries: emptyMap() });

    expect([...nodes]).toEqual([target]);
    expect(catalog.get('instance')).toBe(target);
    expect(beforeChange).toHaveBeenCalledTimes(1);
    expect(afterChange).toHaveBeenCalledTimes(1);
    expect(replaceSelection).toHaveBeenCalledWith(source, target);
  });

  test('releases the replaced definition once final, and the target definition after a rollback', () => {
    const graphFor = (failInsertion: boolean, source: CubeNode) => {
      const releaseDefinitions = jest.fn();
      let present: CubeNode | null = source;
      const graph = new ComfyCubeRootMutationAdapter({
        add: (node: CubeNode) => {
          if (failInsertion && node.subgraph.id === 'definition-2.0.0') {
            present = node;
            throw new Error('Interrupted version insertion');
          }
          present = node;
        },
        remove: (node: CubeNode) => {
          if (present === node) present = null;
        },
        getNodeById: () => present,
        getLink: () => null,
      });
      graph.releaseDefinitions = releaseDefinitions;
      return { graph, releaseDefinitions };
    };
    const replaceWith = (failInsertion: boolean) => {
      const source = cube('1.0.0');
      const target = cube('2.0.0');
      const catalog = new CubeNodeCatalog();
      catalog.add(source);
      const { graph, releaseDefinitions } = graphFor(failInsertion, source);
      const adapter = new ComfyCubeVersionReplacementAdapter({
        graph,
        catalog,
        history: {},
        selection: { replace: jest.fn() },
        logger: { error: jest.fn() },
      });
      let failure = '';
      try {
        adapter.replace({
          source,
          target,
          sourceBoundaries: emptyMap(),
          targetBoundaries: emptyMap(),
        });
      } catch (error: unknown) {
        failure = String(error);
      }
      return { source, target, releaseDefinitions, failure };
    };

    const replaced = replaceWith(false);
    expect(replaced.releaseDefinitions.mock.calls).toEqual([[[replaced.source]]]);

    const interrupted = replaceWith(true);
    expect(interrupted.failure).toContain('Interrupted version insertion');
    expect(interrupted.releaseDefinitions).not.toHaveBeenCalled();
  });

  test('fails before mutation when a connected boundary is absent from the target', () => {
    const source = cube('1.0.0');
    source.inputs.push({ name: 'prompt', link: 7 });
    const target = cube('2.0.0');
    const catalog = new CubeNodeCatalog();
    catalog.add(source);
    const add = jest.fn();
    const remove = jest.fn();
    const links = new Map<GraphId, ComfyLink>([
      [7, { id: 7, origin_id: 'outside', origin_slot: 0, target_id: 'instance', target_slot: 0 }],
    ]);
    const adapter = new ComfyCubeVersionReplacementAdapter({
      graph: new ComfyCubeRootMutationAdapter({
        add,
        remove,
        getNodeById: () => source,
        getLink: (id: GraphId) => links.get(id) ?? null,
      }),
      catalog,
      history: {},
      selection: { replace: jest.fn() },
      logger: console,
    });

    expect(() =>
      adapter.replace({
        source,
        target,
        sourceBoundaries: { ...emptyMap(), inputIdBySlot: new Map([[0, 'prompt-id']]) },
        targetBoundaries: emptyMap(),
      }),
    ).toThrow("cannot preserve connected input 'prompt'");
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(catalog.get('instance')).toBe(source);
  });

  test('does not mutate catalog state when source removal fails', () => {
    const source = cube('1.0.0');
    const target = cube('2.0.0');
    const catalog = new CubeNodeCatalog();
    catalog.add(source);
    const add = jest.fn();
    const adapter = new ComfyCubeVersionReplacementAdapter({
      graph: new ComfyCubeRootMutationAdapter({
        add,
        remove: () => {
          throw new Error('remove failed');
        },
        getNodeById: () => source,
        getLink: () => null,
      }),
      catalog,
      history: {},
      selection: { replace: jest.fn() },
      logger: console,
    });

    expect(() =>
      adapter.replace({
        source,
        target,
        sourceBoundaries: emptyMap(),
        targetBoundaries: emptyMap(),
      }),
    ).toThrow('remove failed');
    expect(add).not.toHaveBeenCalled();
    expect(catalog.get('instance')).toBe(source);
  });
});

/** Exercise real root and history adapters with independently replaceable host methods. */
function versionEdit() {
  const source = cube('1.0.0'),
    target = cube('2.0.0');
  const catalog = new CubeNodeCatalog();
  catalog.add(source);
  const nodes = new Set([source]);
  const native = {
    add(node: CubeNode) {
      nodes.add(node);
    },
    remove(node: CubeNode) {
      nodes.delete(node);
    },
    getNodeById(id: GraphId) {
      return [...nodes].find((n) => n.id === id) ?? null;
    },
    getLink() {
      return null;
    },
  };
  const selected = new Set([source]);
  const graph = new ComfyCubeRootMutationAdapter(native);
  const canvas = { emitBeforeChange: jest.fn(), emitAfterChange: jest.fn(), setDirty: jest.fn() };
  const history = createComfyCubeHistoryAdapter({ canvas, graph: native });
  const logger = { error: jest.fn() };
  const sourceMap = { ...emptyMap(), inputIdBySlot: new Map([[0, 'prompt']]) };
  const targetMap = { ...emptyMap(), inputSlotById: new Map([['prompt', 0]]) };
  const adapter = new ComfyCubeVersionReplacementAdapter({
    graph,
    catalog,
    history,
    logger,
    selection: {
      replace(a, b) {
        selected.delete(a);
        selected.add(b);
      },
    },
  });
  return {
    native,
    graph,
    nodes,
    source,
    target,
    canvas,
    logger,
    catalog,
    selected,
    replace: () =>
      adapter.replace({ source, target, sourceBoundaries: sourceMap, targetBoundaries: targetMap }),
  };
}

test.each(['add', 'remove', 'getNodeById', 'getLink'] as const)(
  'a missing %s refuses the reversible change before opening history',
  (name) => {
    const f = versionEdit();
    if (name === 'getLink') {
      f.source.inputs = [{ name: 'prompt', type: 'STRING', link: 12 }];
    }
    Reflect.deleteProperty(f.native, name);
    expect(f.replace).toThrow(`LGraph.${name} is unavailable`);
    expect([...f.nodes]).toEqual([f.source]);
    expect(f.catalog.get('instance')).toBe(f.source);
    expect([...f.selected]).toEqual([f.source]);
    expect(f.canvas.emitBeforeChange).not.toHaveBeenCalled();
    expect(f.canvas.emitAfterChange).not.toHaveBeenCalled();
    expect(f.logger.error).not.toHaveBeenCalled();
  },
);

test.each(['add', 'remove'] as const)(
  'a listener throwing after native %s restores exactly the source',
  (name) => {
    const f = versionEdit();
    const failure = new Error('Listener after ' + name);
    const method = f.native[name];
    f.native[name] = function (node) {
      expect(this).toBe(f.native);
      method.call(this, node);
      if (node === (name === 'add' ? f.target : f.source)) throw failure;
    };
    expect(f.replace).toThrow(failure);
    expect([...f.nodes]).toEqual([f.source]);
    expect(f.catalog.get('instance')).toBe(f.source);
    expect([...f.selected]).toEqual([f.source]);
    expect(f.canvas.emitBeforeChange).toHaveBeenCalledTimes(1);
    expect(f.canvas.emitAfterChange).toHaveBeenCalledTimes(1);
    expect(f.logger.error).not.toHaveBeenCalled();
  },
);

test('a removed completion cannot strand a version switch after native entry', () => {
  const f = versionEdit();
  Reflect.deleteProperty(f.canvas, 'emitAfterChange');
  expect(f.replace).toThrow('emitAfterChange');
  expect([...f.nodes]).toEqual([f.source]);
  expect(f.catalog.get('instance')).toBe(f.source);
  expect(f.canvas.emitBeforeChange).not.toHaveBeenCalled();
});

test('the replacement calls the current methods on the original receiver in one edit', () => {
  const f = versionEdit();
  const method = f.native.add;
  const add = jest.fn(function (this: typeof f.native, node: CubeNode) {
    method.call(this, node);
  });
  f.native.add = add;
  f.replace();
  expect(add.mock.contexts).toEqual([f.native]);
  expect([...f.nodes]).toEqual([f.target]);
  expect(f.catalog.get('instance')).toBe(f.target);
  expect([...f.selected]).toEqual([f.target]);
  expect(f.canvas.emitBeforeChange).toHaveBeenCalledTimes(1);
  expect(f.canvas.emitAfterChange).toHaveBeenCalledTimes(1);
});

test('a live link for another target cannot be adopted by a version edit', () => {
  const f = versionEdit();
  const neighbor = cube('3.0.0');
  neighbor.id = 'other';
  f.nodes.add(neighbor);
  f.source.inputs = [{ name: 'prompt', type: 'STRING', link: 12 }];
  Reflect.set(f.native, 'getLink', () => ({
    id: 12,
    origin_id: 'other',
    origin_slot: 0,
    target_id: 'other',
    target_slot: 0,
  }));
  expect(f.replace).toThrow('does not belong');
  expect(f.canvas.emitBeforeChange).not.toHaveBeenCalled();
  expect([...f.nodes]).toEqual([f.source, neighbor]);
});

test('a history listener can replace the source before the first write', () => {
  const f = versionEdit();
  const other = cube('3.0.0');
  f.canvas.emitBeforeChange.mockImplementation(() => {
    f.nodes.delete(f.source);
    f.nodes.add(other);
  });
  expect(f.replace).toThrow('no longer');
  expect([...f.nodes]).toEqual([other]);
  expect(f.canvas.emitAfterChange).toHaveBeenCalledTimes(1);
  expect(f.logger.error).not.toHaveBeenCalled();
});
