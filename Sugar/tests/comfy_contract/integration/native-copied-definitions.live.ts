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

import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';

import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';

interface Widget {
  name: string;
  value: unknown;
  callback?(value: number, canvas: unknown, node: unknown): void;
}
interface Node {
  id: string | number;
  title: string;
  type: string;
  subgraph: Definition;
  widgets: Widget[];
  properties: Record<string, unknown> & { sugarcubes_cube: { instance_id: string } };
  clone(): Node;
  _internalConfigureAfterSlots?: () => void;
  displayType?: string;
}
interface Definition {
  id: string;
  _nodes: Node[];
  asSerialisable(): unknown;
}
interface Graph {
  _nodes: Node[];
  subgraphs: Map<string, Definition>;
  serialize(): unknown;
  clear(): void;
  add(n: Node): void;
}
interface Host {
  graph: Graph;
  canvas: {
    selectItems(n: Node[]): void;
    copyToClipboard(): void | Promise<void>;
    pasteFromClipboard(): void | Promise<void>;
  };
  loadGraphData(v: unknown): Promise<void>;
  graphToPrompt(): Promise<{
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  }>;
}

async function original(page: Page) {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
}
async function clipboardPair(page: Page) {
  await original(page);
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    h.canvas.selectItems([h.graph._nodes[0]!]);
    await h.canvas.copyToClipboard();
    await h.canvas.pasteFromClipboard();
  });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        return (app as unknown as Host).graph._nodes.length;
      }),
    )
    .toBe(2);
}
for (const [id, title, promoted] of [
  ['S37', 'the native clipboard copy retains an independent editable Cube definition', false],
  ['S38', 'the promoted input of a native clipboard copy binds only its own inner target', true],
] as const) {
  test(title, async ({ loaded: page }, info) => {
    await clipboardPair(page);
    const observed = await page.evaluate(async (promoted) => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      const sample = async () => {
        const prompt = (await h.graphToPrompt()).output;
        return h.graph._nodes.map((n) => {
          const inner = n.subgraph._nodes.find((s) => s.type === 'EmptyImage')!;
          const key = String(n.id) + ':' + String(inner.id),
            target = prompt[key];
          return {
            root: n.id,
            definition: n.subgraph.id,
            instance: n.properties.sugarcubes_cube.instance_id,
            inner: inner.id,
            nativeHeight: inner.widgets.find((w) => w.name === 'height')?.value,
            outerWidth: n.widgets.find((w) => w.name === 'input.width')?.value,
            loweredKey: key,
            executed: target?.class_type === 'EmptyImage' ? target.inputs : null,
          };
        });
      };
      const before = await sample(),
        copy = h.graph._nodes[1]!;
      const node = promoted ? copy : copy.subgraph._nodes.find((n) => n.type === 'EmptyImage')!,
        widget = node.widgets.find((w) => w.name === (promoted ? 'input.width' : 'height'))!;
      widget.value = promoted ? 96 : 48;
      widget.callback?.(promoted ? 96 : 48, h.canvas, node);
      const edited = await sample();
      await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
      const reopened = await sample();
      // The first change used the native callback. Repeat on the reloaded copy through the
      // installed editor and check that undo reaches exactly its previous saved value.
      const base = '/extensions/SugarCubes/comfyui/ui/graph/';
      const edits: typeof import('../../../frontend/comfyui/ui/graph/ComfyWidgetTransaction.js') =
        await import(base + 'ComfyWidgetTransaction.js');
      const fields: typeof import('../../../frontend/comfyui/ui/graph/ComfyWidgetChange.js') =
        await import(base + 'ComfyWidgetChange.js');
      const tracker = (
        app as unknown as {
          extensionManager: {
            workflow: {
              activeWorkflow: {
                changeTracker: { undoQueue: unknown[]; checkState(): void; undo(): Promise<void> };
              };
            };
          };
        }
      ).extensionManager.workflow.activeWorkflow.changeTracker;
      const replay = h.graph._nodes[1]!;
      const subject = promoted
        ? replay
        : replay.subgraph._nodes.find((n) => n.type === 'EmptyImage')!;
      const field = subject.widgets.find((w) => w.name === (promoted ? 'input.width' : 'height'))!;
      const native = subject as unknown as ComfyNode;
      tracker.checkState();
      const start = tracker.undoQueue.length;
      const value = promoted ? 112 : 64;
      const transact = edits.captureComfyWidgetTransaction(native);
      transact(() =>
        fields.commitComfyWidgetEdit(
          native,
          field as unknown as ComfyWidget,
          value,
          field.value,
          'canvas',
        ),
      );
      tracker.checkState();
      const changed = await sample();
      const steps = tracker.undoQueue.length - start;
      if (steps === 1) await tracker.undo();
      const undone = await sample();
      return {
        before,
        edited,
        reopened,
        history: { start, steps, changed, undone, finish: tracker.undoQueue.length },
      };
    }, promoted);
    const { before, edited, reopened } = observed;
    const values = (rows: typeof before) =>
      rows.map((n) =>
        promoted ? [n.outerWidth, n.executed?.width] : [n.nativeHeight, n.executed?.height],
      );
    const actual = {
      definitionsSeparate: reopened[0]?.definition !== reopened[1]?.definition,
      instancesSeparate: reopened[0]?.instance !== reopened[1]?.instance,
      idsStable: before.every(
        (n, i) => n.instance === reopened[i]?.instance && n.definition === reopened[i]?.definition,
      ),
      original: values(before)[0],
      edited: values(edited),
      saved: values(reopened),
    };
    await observeInstalledBehavior(info, observed, actual);
    const { history } = observed;
    expect(history.steps).toBe(1);
    expect(history.finish).toBe(history.start);
    expect(history.undone).toEqual(reopened);
    expect(history.changed[0]).toEqual(reopened[0]);
    const next = promoted ? 112 : 64;
    expect(values(history.changed)[1]).toEqual([next, next]);
    expect(history.changed[1]?.instance).toBe(reopened[1]?.instance);
    expect(history.changed[1]?.definition).toBe(reopened[1]?.definition);
    const source = promoted ? 512 : 16,
      changed = promoted ? 96 : 48;
    expect(
      actual,
      id +
        ': editing the native copy changes only its bound target and independent saved instance across graph reloading',
    ).toEqual({
      definitionsSeparate: true,
      instancesSeparate: true,
      idsStable: true,
      original: [source, source],
      edited: [
        [source, source],
        [changed, changed],
      ],
      saved: [
        [source, source],
        [changed, changed],
      ],
    });
  });
}

test(
  'every further copy of a Cube with a nested graph is complete and leaves the first one alone',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const place = 'use "Artificial-Sweetener/Base-Cubes/NestedSwatch.cube" as ';
    await importIntoBlank(page, place + 'First');
    const observed = await page.evaluate(async (place) => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      const nested = (cube: Node) => cube.subgraph._nodes.find((node) => node.subgraph)!;
      // What ComfyUI would run for each Cube: its two inner nodes and the link between them.
      const read = async () => {
        const prompt = Object.entries((await h.graphToPrompt()).output);
        return h.graph._nodes.map((cube) => {
          const own = prompt.filter(([key]) => key.startsWith(String(cube.id) + ':'));
          const image = own.find(([, node]) => node.class_type === 'EmptyImage');
          const invert = own.find(([, node]) => node.class_type === 'ImageInvert');
          return {
            title: cube.title,
            definition: nested(cube).subgraph.id,
            nodes: nested(cube).subgraph._nodes.map((node) => String(node.id)),
            width: image?.[1].inputs.width,
            height: image?.[1].inputs.height,
            inverts: (invert?.[1].inputs.image as unknown[] | undefined)?.[0] === image?.[0],
          };
        });
      };
      const first = h.graph._nodes[0]!;
      const image = nested(first).subgraph._nodes.find((node) => node.type === 'EmptyImage')!;
      const height = image.widgets.find((widget) => widget.name === 'height')!;
      height.value = 48;
      height.callback?.(48, h.canvas, image);
      const edited = await read();
      // A second copy from a script, a third from ComfyUI's node list as the Cube library adds it.
      await window.SugarCubes.importSugarScript(place + 'Second');
      const lite = window.LiteGraph as unknown as {
        registered_node_types: Record<string, { title?: string }>;
        createNode(type: string): Node;
      };
      const type = Object.keys(lite.registered_node_types).find(
        (key) =>
          key.startsWith('SugarCubes.Cube.') &&
          lite.registered_node_types[key]?.title === 'NestedSwatch',
      )!;
      h.graph.add(lite.createNode(type));
      const placed = await read();
      await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
      return { edited, placed, reopened: await read() };
    }, place);
    const rows = (cubes: typeof observed.placed) =>
      cubes.map((cube) => [cube.title, cube.width, cube.height, cube.inverts]);
    const actual = {
      edited: rows(observed.edited),
      placed: rows(observed.placed),
      reopened: rows(observed.reopened),
      definitions: new Set(observed.placed.map((cube) => cube.definition)).size,
      nodes: new Set(observed.placed.flatMap((cube) => cube.nodes)).size,
    };
    await observeInstalledBehavior(info, observed, actual);
    const cubes = [
      ['First', 32, 48, true],
      ['Second', 32, 16, true],
      ['NestedSwatch', 32, 16, true],
    ];
    expect(
      actual,
      'S194: each placed copy runs its own complete nested graph and an edit inside the first one stays',
    ).toEqual({
      edited: [cubes[0]],
      placed: cubes,
      reopened: cubes,
      definitions: 3,
      nodes: 6,
    });
  },
);

for (const [id, title, withoutType] of [
  [
    'S39',
    'an interrupted real Cube copy discards its newly registered definition and picker type',
    false,
  ],
  [
    'S44',
    'an interrupted native definition assignment restores an originally absent Cube type',
    true,
  ],
] as const) {
  test(title, async ({ loaded: page }, info) => {
    await original(page);
    const state = await page.evaluate(async (withoutType) => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      const uri = '/extensions/SugarCubes/comfyui/ui/cube/graph/';
      const {
        NativeCubeDefinitionOwnership,
      }: typeof import('../../../frontend/comfyui/ui/cube/graph/NativeCubeDefinitionOwnership.js') =
        await import(uri + 'NativeCubeDefinitionOwnership.js');
      const {
        discardNativeCubeDefinition,
      }: typeof import('../../../frontend/comfyui/ui/cube/graph/NativeCubeDefinitionRegistry.js') =
        await import(uri + 'NativeCubeDefinitionRegistry.js');
      const source = h.graph._nodes[0]!,
        copy = source.clone(),
        lite = window.LiteGraph as unknown as Record<string, unknown> & {
          registered_node_types: Record<string, unknown>;
        };
      const nativeType = { value: copy.type ?? null, own: Object.hasOwn(copy, 'type') };
      if (withoutType) {
        Reflect.deleteProperty(copy, 'type');
        // Recent SubgraphNode inherits type. Exercise the historical missing field on the
        // same native instance without changing the shared class or its graph methods.
        if (copy.type !== undefined) {
          Object.setPrototypeOf(
            copy,
            Object.create(Object.getPrototypeOf(copy), {
              type: { value: undefined, writable: true, configurable: true },
            }),
          );
        }
      }
      const initial = {
        definition: copy.subgraph.id,
        type: copy.type ?? null,
        owns: Object.hasOwn(copy, 'type'),
        surface: copy.properties.sugarcubes_surface,
        keys: [...h.graph.subgraphs.keys()],
      };
      const allocated: string[] = [],
        discarded: string[] = [];
      const owner = new NativeCubeDefinitionOwnership(
        h.graph,
        () => {
          const value = crypto.randomUUID();
          allocated.push(value);
          return value;
        },
        (key) => {
          discarded.push(key);
          discardNativeCubeDefinition(
            h.graph as unknown as Parameters<typeof discardNativeCubeDefinition>[0],
            lite,
            key,
          );
        },
      );
      const originalHook = copy._internalConfigureAfterSlots;
      let calls = 0;
      copy._internalConfigureAfterSlots = function () {
        calls++;
        if (calls === 1) throw new Error('Native copied slot binding interrupted');
        originalHook?.call(this);
      };
      let error: string | null = null;
      try {
        owner.reconcile([source, copy] as unknown as CubeNode[]);
      } catch (e) {
        error = String(e);
      }
      const end = {
        definition: copy.subgraph?.id,
        type: copy.type ?? null,
        owns: Object.hasOwn(copy, 'type'),
        surface: copy.properties.sugarcubes_surface,
        keys: [...h.graph.subgraphs.keys()],
      };
      const firstDiscarded = discarded.slice();
      const firstAllocated = allocated.slice();
      const firstCalls = calls;
      let repeat = null;
      if (withoutType) {
        const failures = [new Error('assignment failed'), new Error('restoration failed')];
        const seen: boolean[] = [];
        copy._internalConfigureAfterSlots = function () {
          seen.push(this === copy);
          throw failures[seen.length - 1];
        };
        let preserved = false;
        try {
          owner.reconcile([source, copy] as unknown as CubeNode[]);
        } catch (error) {
          preserved =
            error instanceof AggregateError &&
            error.errors.length === 2 &&
            error.errors.every((e, i) => e === failures[i]);
        }
        repeat = {
          preserved,
          seen,
          own: Object.hasOwn(copy, 'type'),
          type: copy.type ?? null,
          definition: copy.subgraph === source.subgraph,
          keys: [...h.graph.subgraphs.keys()],
          discarded: discarded.slice(firstDiscarded.length),
          allocated: allocated.slice(firstAllocated.length),
        };
      }
      const leakedTypes = allocated.filter((k) => Object.hasOwn(lite.registered_node_types, k));
      return {
        initial,
        nativeType,
        end,
        allocated: firstAllocated,
        discarded: firstDiscarded,
        leakedTypes,
        calls: firstCalls,
        repeat,
        error,
        source: source.subgraph.id,
      };
    }, withoutType);
    const actual = {
      interrupted: state.error?.includes('Native copied slot binding interrupted') ?? false,
      assignedThenRebound: state.calls === 2,
      discarded: state.discarded.length,
      registryRestored: JSON.stringify(state.initial.keys) === JSON.stringify(state.end.keys),
      leakedTypes: state.leakedTypes.length,
      definitionRestored: state.source === state.end.definition,
      typeRestored: state.initial.type === state.end.type,
      ownershipRestored: state.initial.owns === state.end.owns,
      surfaceRestored: JSON.stringify(state.initial.surface) === JSON.stringify(state.end.surface),
      originallyAbsent: !state.initial.owns && state.initial.type === null,
    };
    await observeInstalledBehavior(info, state, actual);
    if (withoutType) {
      expect(state.repeat).toMatchObject({
        preserved: true,
        seen: [true, true],
        own: false,
        type: null,
        definition: true,
        keys: state.initial.keys,
      });
      expect(state.repeat?.discarded).toHaveLength(1);
      expect(state.repeat?.allocated).toContain(state.repeat?.discarded[0]);
    }
    expect(
      actual,
      id +
        ': failing the copied native slot rebind must restore its original graph and type, retain neighboring definitions and remove the allocated registry entry',
    ).toMatchObject({
      interrupted: true,
      assignedThenRebound: true,
      discarded: 1,
      registryRestored: true,
      leakedTypes: 0,
      definitionRestored: true,
      typeRestored: true,
      ownershipRestored: true,
      surfaceRestored: true,
      ...(withoutType ? { originallyAbsent: true } : {}),
    });
  });
}

test('native configure and serialize delegate with the graph receiver and preserve a later hook owner', async ({
  loaded: page,
}, info) => {
  await original(page);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    type Data = Record<string, unknown>;
    type Hook = (this: NativeGraph, data: Data) => void;
    type NativeGraph = Graph & {
      configure(data: Data): void;
      onSerialize?: Hook | null;
      onConfigure?: Hook | null;
    };
    const graph = (app as unknown as Host).graph as NativeGraph;
    const path = '/extensions/SugarCubes/comfyui/ui/graph/ComfyGraphPersistence.js';
    const {
      captureCubeGraphConfigure,
      captureCubeGraphSerialize,
    }: typeof import('../../../frontend/comfyui/ui/graph/ComfyGraphPersistence.js') = await import(
      path
    );
    const saved = graph.serialize() as Data;
    const records: { operation: string; receiver: boolean; nodes: boolean }[] = [];
    for (const [name, capture] of [
      ['onConfigure', captureCubeGraphConfigure],
      ['onSerialize', captureCubeGraphSerialize],
    ] as const) {
      const predecessor = graph[name];
      const previous: Hook = function (data) {
        records.push({
          operation: name,
          receiver: this === graph,
          nodes: Array.isArray(data.nodes),
        });
        predecessor?.call(this, data);
      };
      graph[name] = previous;
      try {
        const slot = capture(graph);
        const delegate = function (this: NativeGraph, data: Data) {
          slot.previous?.call(this, data);
        };
        slot.install(delegate);
        if (name === 'onConfigure') graph.configure(saved);
        else graph.serialize();
        slot.restoreIfCurrent(delegate);
        records.push({
          operation: name + ' restored',
          receiver: graph[name] === previous,
          nodes: graph._nodes.length === 1,
        });
        slot.install(delegate);
        const later: Hook = () => {};
        graph[name] = later;
        slot.restoreIfCurrent(delegate);
        records.push({
          operation: name + ' kept replacement',
          receiver: graph[name] === later,
          nodes: graph._nodes.length === 1,
        });
      } finally {
        if (predecessor === undefined) Reflect.deleteProperty(graph, name);
        else graph[name] = predecessor;
      }
    }
    return records;
  });
  await observeInstalledBehavior(info, { calls: state }, state);
  expect(
    state,
    'S36: native persistence delegates with the native graph and workflow, restores the captured hook, and preserves a later extension owner',
  ).toEqual(
    ['onConfigure', 'onSerialize'].flatMap((name) =>
      [name, name + ' restored', name + ' kept replacement'].map((operation) => ({
        operation,
        receiver: true,
        nodes: true,
      })),
    ),
  );
});

test('clearing the real graph retires the managed Cube and its ordinary neighbor in one removal batch', async ({
  loaded: page,
}, info) => {
  await original(page);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const graph = (app as unknown as Host).graph;
    const path = '/extensions/SugarCubes/comfyui/ui/surface/NativeSubgraphChangeObserver.js';
    const {
      NativeSubgraphChangeObserver,
    }: typeof import('../../../frontend/comfyui/ui/surface/NativeSubgraphChangeObserver.js') =
      await import(path);
    const ordinary = () => window.LiteGraph!.createNode('EmptyImage') as unknown as Node;
    graph.add(ordinary());
    const before = graph._nodes.map((n) => ({ id: n.id, cube: !!n.properties?.sugarcubes_cube }));
    const deliveries: unknown[][] = [];
    const sub = new NativeSubgraphChangeObserver(
      graph,
      (changes) =>
        deliveries.push(
          changes.map((change) => ({
            kind: change.kind,
            who: (change.info as Node | null)?.id ?? null,
          })),
        ),
      (kind) => kind === 'remove',
    );
    graph.clear();
    await Promise.resolve();
    const after = graph._nodes.map((n) => n.id),
      afterClear = deliveries.length;
    sub.dispose();
    graph.add(ordinary());
    graph.clear();
    await Promise.resolve();
    return { before, after, deliveries, afterClear };
  });
  const actual = {
    retired: state.before.map((n) => n.cube).sort(),
    empty: state.after.length === 0,
    deliveries: state.deliveries,
    beforeRelease: state.afterClear,
  };
  await observeInstalledBehavior(info, state, actual);
  expect(
    actual,
    'native-graph-clear-observer: both members retire in one bulk removal and subsequent native clears stay silent after release',
  ).toEqual({
    retired: [false, true],
    empty: true,
    deliveries: [[{ kind: 'remove', who: null }]],
    beforeRelease: 1,
  });
});

test('Cube display identity remains instance local and releases the exact native display descriptor', async ({
  loaded: page,
}, info) => {
  await original(page);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js'),
      h = app as unknown as Host;
    const dir = '/extensions/SugarCubes/comfyui/ui/';
    const {
      CubeNodeCatalog,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js') = await import(
      dir + 'cube/node/CubeNodeCatalog.js'
    );
    const {
      CubeNodeProductIdentityPresenter,
    }: typeof import('../../../frontend/comfyui/ui/affordance/CubeNodeProductIdentityPresenter.js') =
      await import(dir + 'affordance/CubeNodeProductIdentityPresenter.js');
    const ordinary = window.LiteGraph!.createNode('EmptyImage') as unknown as Node,
      other = ordinary.displayType;
    return [false, true].map((withDescriptor) => {
      const cube = h.graph._nodes[0]!.clone(),
        catalog = new CubeNodeCatalog();
      Reflect.deleteProperty(cube, 'displayType');
      const hostRead = () => 'Native graph inspector type';
      if (withDescriptor)
        Object.defineProperty(cube, 'displayType', {
          get: hostRead,
          enumerable: true,
          configurable: true,
        });
      const before = cube.displayType,
        type = cube.type;
      catalog.add(cube as unknown as CubeNode);
      const presenter = new CubeNodeProductIdentityPresenter(catalog),
        active = cube.displayType;
      presenter.dispose();
      const descriptor = Object.getOwnPropertyDescriptor(cube, 'displayType');
      return {
        withDescriptor,
        active,
        restored: before === cube.displayType,
        ordinaryUntouched: other === ordinary.displayType && ordinary.displayType !== 'SugarCube',
        structuralTypeUnchanged: cube.type === type,
        exact: withDescriptor
          ? descriptor?.get === hostRead && descriptor.enumerable && descriptor.configurable
          : descriptor === undefined,
      };
    });
  });
  await observeInstalledBehavior(info, { forms: state }, state);
  expect(
    state,
    'S92: the generic inspector sees SugarCube only on a decorated instance and release restores native ownership, getter and flags',
  ).toEqual(
    [false, true].map((withDescriptor) => ({
      withDescriptor,
      active: 'SugarCube',
      restored: true,
      ordinaryUntouched: true,
      structuralTypeUnchanged: true,
      exact: true,
    })),
  );
});
