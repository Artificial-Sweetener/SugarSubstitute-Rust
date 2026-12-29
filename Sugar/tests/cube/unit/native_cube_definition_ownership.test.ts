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
/** Prove copied native definitions are isolated atomically and reconciliation is idempotent. */
import { expect, jest, test } from '@jest/globals';
import { NativeCubeDefinitionOwnership } from '../../../frontend/comfyui/ui/cube/graph/NativeCubeDefinitionOwnership.js';
import type { NativeCubeSubgraph } from '../../../frontend/comfyui/ui/cube/ComfyCubeGraphBuilder.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';

/** Provide the host definition capabilities used by isolation without a renderer. */
function definition(id: string): NativeCubeSubgraph {
  return {
    id,
    name: 'Cube',
    _nodes: [],
    inputs: [],
    outputs: [],
    inputNode: {},
    outputNode: {},
    add() {},
    remove() {},
    addInput: () => ({ connect() {} }),
    addOutput: () => ({ connect() {} }),
    configure() {},
    asSerialisable: () => ({ id, name: 'Cube', nodes: [{ id: 1, type: 'Inner' }] }),
  };
}

/** Retain native root identity and metadata while supplying mutable definition state. */
function cube(id: string, subgraph: NativeCubeSubgraph): CubeNode {
  return {
    id,
    type: subgraph.id,
    title: 'Cube',
    pos: [1, 2],
    size: [720, 480],
    properties: {
      sugarcubes_kind: 'cube',
      sugarcubes_cube: { instance_id: id },
      sugarcubes_surface: {},
    },
    inputs: [],
    outputs: [],
    subgraph,
    isSubgraphNode: () => true,
    connect() {},
    serialize: () => ({}),
  };
}

test('retains original roots and metadata and does not clone again after repeated reorder', () => {
  const original = definition('original');
  const first = cube('first', original);
  const second = cube('second', original);
  const registry = new Map([[original.id, original]]);
  const createSubgraph = jest.fn((data: UnknownRecord) => {
    const created = definition(String(data.id));
    registry.set(created.id, created);
    return created;
  });
  const owner = new NativeCubeDefinitionOwnership(
    { subgraphs: registry, createSubgraph },
    () => 'isolated',
    (id) => {
      registry.delete(id);
    },
  );
  owner.reconcile([first, second]);
  const isolated = second.subgraph;
  owner.reconcile([second, first]);
  owner.reconcile([first, second]);
  expect(createSubgraph).toHaveBeenCalledTimes(1);
  expect(first.subgraph).toBe(original);
  expect(second.subgraph).toBe(isolated);
  expect(second).toMatchObject({ id: 'second', type: 'isolated', pos: [1, 2] });
  expect(second.properties.sugarcubes_cube).toEqual({ instance_id: 'second' });
});

test('removes a registered partial definition when native configuration fails', () => {
  const original = definition('original');
  const first = cube('first', original);
  const second = cube('second', original);
  const surface = second.properties.sugarcubes_surface;
  const registry = new Map([[original.id, original]]);
  const owner = new NativeCubeDefinitionOwnership(
    {
      subgraphs: registry,
      createSubgraph(data: UnknownRecord) {
        const created = definition(String(data.id));
        created.configure = () => {
          throw new Error('configuration failed');
        };
        registry.set(created.id, created);
        return created;
      },
    },
    () => 'isolated',
    (id) => {
      registry.delete(id);
    },
  );
  expect(() => owner.reconcile([first, second])).toThrow('configuration failed');
  expect(registry.size).toBe(1);
  expect(second.subgraph).toBe(original);
  expect(second.type).toBe(original.id);
  expect(second.properties.sugarcubes_surface).toBe(surface);
});

test('restores earlier assignments when a later copied definition fails', () => {
  const original = definition('original');
  const first = cube('first', original);
  const second = cube('second', original);
  const third = cube('third', original);
  const surface = second.properties.sugarcubes_surface;
  const registry = new Map([[original.id, original]]);
  let next = 0;
  const owner = new NativeCubeDefinitionOwnership(
    {
      subgraphs: registry,
      createSubgraph(data: UnknownRecord) {
        const created = definition(String(data.id));
        if (registry.size === 2)
          created.configure = () => {
            throw new Error('third failed');
          };
        registry.set(created.id, created);
        return created;
      },
    },
    () => `isolated-${++next}`,
    (id) => {
      registry.delete(id);
    },
  );
  expect(() => owner.reconcile([first, second, third])).toThrow('third failed');
  expect(registry.size).toBe(1);
  expect(second.subgraph).toBe(original);
  expect(third.subgraph).toBe(original);
  expect(second.type).toBe(original.id);
  expect(second.properties.sugarcubes_surface).toBe(surface);
});

test('isolates a separate definition only when Comfy stores one of its fields at another definition’s address', () => {
  const inner = (id: string, address: string): UnknownRecord => ({
    id,
    widgets: [{ name: 'width', widgetId: address }],
  });
  const build = (copyAddress: string, ownNode = false) => {
    const original = definition('original');
    const copy = definition('copy');
    original._nodes.push(inner('same-inner-id', 'root:same-inner-id:width') as never);
    copy._nodes.push(inner('same-inner-id', copyAddress) as never);
    if (ownNode) copy._nodes.push(inner('own-inner-id', 'root:own-inner-id:width') as never);
    const registry = new Map([
      [original.id, original],
      [copy.id, copy],
    ]);
    const createSubgraph = jest.fn((data: UnknownRecord) => {
      const created = definition(String(data.id));
      registry.set(created.id, created);
      return created;
    });
    const first = cube('first', original);
    const second = cube('second', copy);
    new NativeCubeDefinitionOwnership(
      { subgraphs: registry, createSubgraph },
      () => 'isolated',
      (id) => {
        registry.delete(id);
      },
    ).reconcile([first, second]);
    return { original, copy, first, second, createSubgraph };
  };
  // A pasted Cube on a host that addresses values by root workflow and inner node id.
  const shared = build('root:same-inner-id:width');
  expect(shared.createSubgraph).toHaveBeenCalledTimes(1);
  expect(shared.first.subgraph).toBe(shared.original);
  expect(shared.second.subgraph).not.toBe(shared.copy);
  // The same inner id under its own address is an ordinary separate Cube.
  const separate = build('root:other-inner-id:width');
  expect(separate.createSubgraph).not.toHaveBeenCalled();
  expect(separate.second.subgraph).toBe(separate.copy);
  // One shared address among inner nodes of its own is still one value for two Cubes.
  const partial = build('root:same-inner-id:width', true);
  expect(partial.createSubgraph).toHaveBeenCalledTimes(1);
  expect(partial.second.subgraph).not.toBe(partial.copy);
});

test.each(['original', 'missing', 'inherited', 'own-undefined'])(
  'restores type ownership (%s) and the original surface when the rollback hook also fails',
  (kind) => {
    const original = definition('original');
    const first = cube('source', original);
    const copy = cube('copy', original);
    if (kind !== 'original') Reflect.deleteProperty(copy, 'type');
    if (kind === 'inherited') Object.setPrototypeOf(copy, { type: 'inherited' });
    if (kind === 'own-undefined')
      Object.defineProperty(copy, 'type', { value: undefined, configurable: true, writable: true });
    const own = Object.getOwnPropertyDescriptor(copy, 'type');
    const surface = copy.properties.sugarcubes_surface;
    const registry = new Map([[original.id, original]]);
    const owner = new NativeCubeDefinitionOwnership(
      {
        subgraphs: registry,
        createSubgraph(data: UnknownRecord) {
          const clone = definition(String(data.id));
          registry.set(clone.id, clone);
          return clone;
        },
      },
      () => 'clone',
      (id) => registry.delete(id),
    );
    const errors = [new Error('assignment'), new Error('restoration')];
    const seen: unknown[] = [];
    Object.assign(copy, {
      _internalConfigureAfterSlots(this: CubeNode) {
        seen.push([this === copy, this.subgraph.id]);
        this.properties.sugarcubes_surface = { changed: true };
        throw errors[seen.length - 1];
      },
    });
    let failure: unknown;
    try {
      owner.reconcile([first, copy]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual(errors);
    expect(seen).toEqual([
      [true, 'clone'],
      [true, 'original'],
    ]);
    expect([...registry.keys()]).toEqual(['original']);
    expect(copy.subgraph).toBe(original);
    expect(copy.properties.sugarcubes_surface).toBe(surface);
    expect(Object.getOwnPropertyDescriptor(copy, 'type')).toEqual(own);
    expect(first.subgraph).toBe(original);
  },
);

test('resolves the promoted input refresh once per assignment and calls it on the copy', () => {
  const original = definition('original');
  const copy = cube('copy', original);
  const read = jest.fn<() => ((this: CubeNode) => void) | undefined>();
  const seen: unknown[] = [];
  read.mockReturnValueOnce(function (this: CubeNode) {
    seen.push([this === copy, this.subgraph.id]);
  });
  Object.defineProperty(copy, 'rebuildInputWidgetBindings', { get: read });
  const owner = new NativeCubeDefinitionOwnership(
    {
      subgraphs: new Map([[original.id, original]]),
      createSubgraph: (data: UnknownRecord) => definition(String(data.id)),
    },
    () => 'clone',
    () => undefined,
  );
  owner.reconcile([cube('source', original), copy]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(seen).toEqual([[true, 'clone']]);
});

test.each(['replace', 'remove', 'retire'])(
  'resolves the current copy factory after serialization (%s)',
  (mode) => {
    const original = definition('original');
    const first = cube('source', original);
    const copy = cube('copy', original);
    const registry = new Map([[original.id, original]]);
    const stale = jest.fn((data: UnknownRecord) => definition(String(data.id)));
    const invoked: unknown[] = [];
    const graph: {
      subgraphs: typeof registry;
      createSubgraph?: (data: UnknownRecord) => NativeCubeSubgraph;
    } = { subgraphs: registry, createSubgraph: stale };
    const discard = jest.fn<(id: string) => void>();
    const owner = new NativeCubeDefinitionOwnership(graph, () => 'clone', discard);
    const serialize = original.asSerialisable!.bind(original);
    original.asSerialisable = () => {
      const data = serialize();
      if (mode === 'retire') graph.subgraphs = new Map(registry);
      if (mode === 'remove') delete graph.createSubgraph;
      if (mode === 'replace')
        graph.createSubgraph = function (data) {
          invoked.push(this);
          const created = definition(String(data.id));
          this.subgraphs.set(created.id, created);
          return created;
        };
      return data;
    };
    const reconcile = () => owner.reconcile([first, copy]);
    if (mode === 'replace') {
      reconcile();
      expect(invoked).toHaveLength(1);
      expect(invoked[0]).toBe(graph);
      expect(copy.subgraph).toBe(registry.get('clone'));
    } else {
      expect(reconcile).toThrow('registration changed');
      expect(copy.subgraph).toBe(original);
      expect([...registry.keys()]).toEqual(['original']);
      expect([...graph.subgraphs.keys()]).toEqual(['original']);
    }
    expect(first.subgraph).toBe(original);
    expect(stale).not.toHaveBeenCalled();
    expect(discard).not.toHaveBeenCalled();
  },
);
