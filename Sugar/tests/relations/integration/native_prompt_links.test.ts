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
/** Prove semantic prompt links through native Cube ownership and workflow order. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { WorkflowSessionStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowSessionStore.js';
import { WorkflowSeedHistory } from '../../../frontend/comfyui/ui/execution/application/WorkflowSeedHistory.js';
import { RelationHostLifecycle } from '../../../frontend/comfyui/ui/relations/RelationHostLifecycle.js';
import { PromptWidgetBinding } from '../../../frontend/comfyui/ui/prompt_editor/PromptWidgetBinding.js';
import { CubeSurfaceChangeObserver } from '../../../frontend/comfyui/ui/surface/CubeSurfaceChangeObserver.js';
import type { ObservableNativeSubgraph } from '../../../frontend/comfyui/ui/surface/NativeSubgraphChangeObserver.js';
import { WorkflowRelations } from '../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js';
import { NativeRelationWorkflowPort } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWorkflowPort.js';
import { NativeRelationInventory } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationInventory.js';
import { compatibleNodes } from '../../../frontend/comfyui/ui/relations/domain/RelationResolver.js';
import { projectWorkflowMasonry } from '../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js';
import type { NativeGraphNode } from '../../../frontend/comfyui/ui/cube/ComfyCubeGraphBuilder.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import { nativeCube } from '../support/native_cube.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import {
  CubeRelationPresenter,
  type RelationCardView,
} from '../../../frontend/comfyui/ui/relations/presentation/CubeRelationPresenter.js';
import { ComfyCubeChainCommitHost } from '../../../frontend/comfyui/ui/cube/chain/ComfyCubeChainCommitHost.js';
import { CubeNodeCatalog } from '../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js';
import { ensureRelationStyles } from '../../../frontend/comfyui/ui/relations/presentation/RelationStyles.js';
import { NativeRelationVisibility } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationVisibility.js';
import {
  isNativeWidgetLocallyRepresented,
  isNativeWidgetPresented,
} from '../../../frontend/comfyui/ui/surface/NativeWidgetPresentation.js';

afterEach(() => {
  document.body.replaceChildren();
  document.getElementById('sc-relation-styles')?.remove();
});

test('publishes one scoped native refresh after value and visibility changes in the same turn', async () => {
  const a = nativeCube('a', [prompt('positive', 'Positive', 'a')], 0);
  const b = nativeCube('b', [prompt('positive', 'Positive', 'b')], 800);
  const graph: ComfyGraph = { _nodes: [a, b], extra: {} };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const inventory = port.inventory();
  const listener = jest.fn();
  document.addEventListener('sugarcubes-native-node-card-change', listener);
  try {
    const first = inventory.nodes[0]!.id;
    const second = inventory.nodes[1]!.id;
    port.refresh([first]);
    port.refresh([first, second]);
    expect(listener).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: { kind: 'nodes', nodes: [a.subgraph._nodes[0], b.subgraph._nodes[0]] },
      }),
    );
  } finally {
    document.removeEventListener('sugarcubes-native-node-card-change', listener);
  }
});

test('discards a queued native refresh when its workflow is replaced', async () => {
  const a = nativeCube('a', [prompt('positive', 'Positive', 'a')], 0);
  let graph: ComfyGraph = { _nodes: [a], extra: {} };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const nodeId = port.inventory().nodes[0]!.id;
  const listener = jest.fn();
  document.addEventListener('sugarcubes-native-node-card-change', listener);
  try {
    port.refresh([nodeId]);
    graph = { _nodes: [], extra: {} };
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('sugarcubes-native-node-card-change', listener);
  }
});

test('a Cube removed after its values changed is no longer refreshed', async () => {
  const kept = nativeCube('kept', [prompt('positive', 'Positive', 'a')], 0);
  const removed = nativeCube('removed', [prompt('positive', 'Positive', 'b')], 800);
  const graph: ComfyGraph = { _nodes: [kept, removed], extra: {} };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const ids = port.inventory().nodes.map((node) => node.id);
  const listener = jest.fn();
  document.addEventListener('sugarcubes-native-node-card-change', listener);
  try {
    port.refresh(ids);
    graph._nodes = [kept];
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ detail: { kind: 'nodes', nodes: [kept.subgraph._nodes[0]] } }),
    );
  } finally {
    document.removeEventListener('sugarcubes-native-node-card-change', listener);
  }
});

/** Identify the same string node by prompt role instead of treating every multiline value as equivalent. */
function prompt(id: string, role: 'Positive' | 'Negative', value: string): NativeGraphNode {
  return {
    id,
    type: 'StringConstant',
    title: `${role} Prompt`,
    mode: 0,
    pos: [0, 0],
    size: [330, 140],
    properties: {},
    inputs: [],
    outputs: [{ name: 'STRING', type: 'STRING' }],
    widgets: [{ name: 'value', type: 'customtext', value, options: { multiline: true } }],
    connect() {},
  };
}

test.each([false, true])(
  'promotes both prompt inputs and retains later selectors with native visibility ownership %s',
  (nativeWidgetVisibility) => {
    const aPositive = prompt('positive', 'Positive', 'a positive');
    const aNegative = prompt('negative', 'Negative', 'a negative');
    const bPositive = prompt('positive', 'Positive', 'b positive');
    const bNegative = prompt('negative', 'Negative', 'b negative');
    const a = nativeCube('a', [aPositive, aNegative], 0);
    const b = nativeCube('b', [bPositive, bNegative], 800);
    const graph: ComfyGraph = { _nodes: [b, a], extra: {} };
    const port = new NativeRelationWorkflowPort(
      () => graph,
      document,
      console,
      () => null,
    );
    const relations = new WorkflowRelations(port);
    const snapshot = relations.reconcile();
    ensureRelationStyles(document);
    const views: RelationCardView[] = snapshot.nodes.map((contract) => {
      const root = document.createElement('article');
      const header = document.createElement('header');
      const title = document.createElement('div');
      title.textContent = contract.label;
      header.append(title);
      const row = document.createElement('div');
      row.append(document.createElement('textarea'));
      root.append(header, row);
      document.body.append(root);
      return {
        nodeId: contract.id,
        surface: {
          nativeWidgetVisibility,
          root,
          header,
          rows: new Map([['value', row]]),
          canvas: null,
          canvasFields: new Map(),
          canvasTitle: false,
        },
      };
    });
    const presenter = new CubeRelationPresenter(document, relations, () => views, jest.fn(), {
      mount: () => {
        throw new Error('Prompt rows use native title choices');
      },
      mountChoice: () => ({ update: jest.fn(), dispose: jest.fn() }),
    });
    presenter.reconcile();
    const node = (cubeId: string, role: string) =>
      snapshot.nodes.find((n) => n.cubeId === cubeId && n.promptRole === role)!;
    expect(snapshot.nodes.filter((n) => n.linkable)).toHaveLength(4);
    expect(compatibleNodes(node('a', 'positive'), node('b', 'negative'))).toBe(false);
    expect(snapshot.state.nodeLinks[node('b', 'positive').id]).toBe(node('a', 'positive').id);
    expect(snapshot.state.nodeLinks[node('b', 'negative').id]).toBe(node('a', 'negative').id);
    expect(bPositive.widgets?.[0]?.value).toBe('a positive');
    expect(bNegative.widgets?.[0]?.value).toBe('a negative');
    relations.setFieldValue(node('a', 'positive').fields[0]!.id, '<b>updated prompt</b>');
    expect(bPositive.widgets?.[0]?.value).toBe('<b>updated prompt</b>');
    expect(bNegative.widgets?.[0]?.value).toBe('a negative');
    a.pos = [1000, 0];
    b.pos = [0, 0];
    const reordered = relations.reconcile();
    expect(reordered.nodes.map((n) => n.cubeId)).toEqual(['b', 'b', 'a', 'a']);
    expect(reordered.state.nodeLinks[node('b', 'positive').id]).toBeNull();
    expect(reordered.state.nodeLinks[node('b', 'negative').id]).toBeNull();
    expect(reordered.state.nodeLinks[node('a', 'positive').id]).toBe(node('b', 'positive').id);
    expect(reordered.state.nodeLinks[node('a', 'negative').id]).toBe(node('b', 'negative').id);
    presenter.reconcile();
    for (const role of ['positive', 'negative']) {
      const first = views.find((view) => view.nodeId === node('b', role).id)!;
      const later = views.find((view) => view.nodeId === node('a', role).id)!;
      expect(first.surface.rows.get('value')?.hasAttribute('data-sc-relation-hidden')).toBe(false);
      expect(first.surface.rows.get('value')?.querySelector('textarea')).not.toBeNull();
      expect(first.surface.root.querySelector<HTMLElement>('.sc-node-link')?.hidden).toBe(true);
      expect(later.surface.root.querySelector<HTMLElement>('.sc-node-link')?.hidden).toBe(false);
      expect(later.surface.rows.get('value')?.hasAttribute('data-sc-relation-hidden')).toBe(
        !nativeWidgetVisibility,
      );
    }
    expect(projectWorkflowMasonry(graph, [a, b]).map((section) => section.cube?.id)).toEqual([
      'b',
      'a',
    ]);
    expect(bPositive.widgets?.[0]?.value).toBe('<b>updated prompt</b>');
    relations.linkNode(node('a', 'positive').id, null);
    presenter.reconcile();
    expect(aPositive.widgets?.[0]?.value).toBe('<b>updated prompt</b>');
    const independent = views.find((view) => view.nodeId === node('a', 'positive').id)!;
    expect(independent.surface.rows.get('value')?.hasAttribute('data-sc-relation-hidden')).toBe(
      false,
    );
    expect(independent.surface.root.querySelector<HTMLElement>('.sc-node-link')?.hidden).toBe(
      false,
    );
    presenter.dispose();
  },
);

test('Cubes from a file keep exactly the links it recorded, and a linked prompt keeps its card', () => {
  const aPositive = prompt('positive', 'Positive', 'a positive');
  const aNegative = prompt('negative', 'Negative', 'a negative');
  const bPositive = prompt('positive', 'Positive', 'b positive');
  const bNegative = prompt('negative', 'Negative', 'b negative');
  const a = nativeCube('a', [aPositive, aNegative], 0);
  const b = nativeCube('b', [bPositive, bNegative], 800);
  const graph: ComfyGraph = { _nodes: [a, b], extra: {} };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const relations = new WorkflowRelations(port);
  const nodes = relations.reconcile().nodes;
  const node = (cubeId: string, role: string) =>
    nodes.find((n) => n.cubeId === cubeId && n.promptRole === role)!;

  // The file linked only the negative prompt; the positive prompt is the later Cube's own.
  relations.adoptNodeLinks(
    ['b'],
    [{ target: node('b', 'negative').id, source: node('a', 'negative').id }],
  );
  const links = relations.snapshot().state.nodeLinks;
  expect(links[node('b', 'positive').id]).toBeNull();
  expect(links[node('b', 'negative').id]).toBe(node('a', 'negative').id);
  expect(bPositive.widgets?.[0]?.value).toBe('b positive');
  expect(bNegative.widgets?.[0]?.value).toBe('a negative');

  // The linked prompt's box folds away and its card stays for the link choice in its title;
  // the independent prompt keeps its box.
  const visibility = new NativeRelationVisibility();
  visibility.reconcile(relations.snapshot(), port.inventorySource);
  expect(isNativeWidgetPresented(bPositive.widgets![0]!)).toBe(true);
  expect(isNativeWidgetPresented(bNegative.widgets![0]!)).toBe(false);
  expect(isNativeWidgetLocallyRepresented(bNegative.widgets![0]!)).toBe(true);

  // Unlinking gives the later Cube the prompt it had of its own, in its box again.
  relations.linkNode(node('b', 'negative').id, null);
  visibility.reconcile(relations.snapshot(), port.inventorySource);
  expect(isNativeWidgetPresented(bNegative.widgets![0]!)).toBe(true);
  expect(bNegative.widgets?.[0]?.value).toBe('b negative');
  expect(aNegative.widgets?.[0]?.value).toBe('a negative');
  visibility.dispose();
});

/** Supply a Cube whose loader feeds one model patch with a strength of its own. */
function patchedCube(id: string, strength: number, x: number): [CubeNode, NativeGraphNode] {
  const loader: NativeGraphNode = {
    id: 'loader',
    type: 'ModelLoader',
    title: 'Models',
    pos: [0, 0],
    size: [330, 140],
    properties: { sugarcubes_symbol: 'loader' },
    inputs: [],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets: [],
    connect() {},
  };
  const patch: NativeGraphNode = {
    id: 'patch',
    type: 'ModelPatch',
    title: 'Model Patch',
    mode: 0,
    pos: [0, 200],
    size: [330, 140],
    properties: { sugarcubes_symbol: 'patch' },
    inputs: [{ name: 'model', type: 'MODEL', link: 1 }],
    outputs: [{ name: 'MODEL', type: 'MODEL' }],
    widgets: [{ name: 'strength', type: 'number', value: strength }],
    connect() {},
  };
  const cube = nativeCube(id, [loader, patch], x);
  cube.subgraph!.links = new Map([
    [1, { id: 1, origin_id: 'loader', origin_slot: 0, target_id: 'patch', target_slot: 0 }],
  ]);
  return [cube, patch];
}

test('a linked node that is not a prompt folds to its card and link choice the same way', () => {
  const [a, aPatch] = patchedCube('a', 0.4, 0);
  const [b, bPatch] = patchedCube('b', 0.9, 800);
  const graph: ComfyGraph = { _nodes: [a, b], extra: {} };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const relations = new WorkflowRelations(port);
  const nodes = relations.reconcile().nodes;
  const patchOf = (cubeId: string) =>
    nodes.find((n) => n.cubeId === cubeId && n.classType === 'ModelPatch')!;
  const strength = bPatch.widgets![0]!;
  const visibility = new NativeRelationVisibility();

  relations.linkNode(patchOf('b').id, patchOf('a').id);
  visibility.reconcile(relations.snapshot(), port.inventorySource);
  expect(strength.value).toBe(0.4);
  expect(isNativeWidgetPresented(strength)).toBe(false);
  expect(isNativeWidgetLocallyRepresented(strength)).toBe(true);

  relations.linkNode(patchOf('b').id, null);
  visibility.reconcile(relations.snapshot(), port.inventorySource);
  expect(strength.value).toBe(0.9);
  expect(isNativeWidgetPresented(strength)).toBe(true);
  expect(aPatch.widgets![0]!.value).toBe(0.4);
  visibility.dispose();
});

test('a pasted Cube joins linking only once it has an identity of its own', () => {
  const a = nativeCube('a', [prompt('positive', 'Positive', 'a positive')], 0);
  const b = nativeCube('b', [prompt('positive', 'Positive', 'b positive')], 800);
  const pasted = nativeCube('b', [prompt('positive', 'Positive', 'b positive')], 1600);
  // Comfy gives a pasted node an id of its own; only the Cube identity is copied.
  pasted.id = 'pasted';
  const graph: ComfyGraph = { _nodes: [a, b], extra: {} };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const relations = new WorkflowRelations(port);
  const id = (cube: string) => JSON.stringify(['cube', cube, 'positive']);
  expect(relations.reconcile().state.nodeLinks).toEqual({ [id('a')]: null, [id('b')]: id('a') });

  // Comfy adds the copy still carrying the identity it was copied with.
  graph._nodes!.push(pasted);
  expect(relations.reconcile().state.nodeLinks).toEqual({ [id('a')]: null, [id('b')]: id('a') });

  // The node lifecycle gives the copy its own identity: it is linked as an added Cube is.
  pasted.properties.sugarcubes_cube = { instance_id: 'c' };
  expect(relations.reconcile().state.nodeLinks).toEqual({
    [id('a')]: null,
    [id('b')]: id('a'),
    [id('c')]: id('a'),
  });
});

test('excludes connected prompt widgets and resource inheritance and lists Cubes in the order they run', () => {
  const connected = prompt('connected', 'Positive', 'upstream owns this');
  connected.inputs = [{ name: 'value', widget: { name: 'value' }, link: 0 }];
  const loader: NativeGraphNode = {
    id: 'loader',
    type: 'ModelLoader',
    title: 'Positive Prompt model loader',
    pos: [0, 0],
    size: [330, 140],
    properties: {},
    inputs: [],
    outputs: [{ type: 'MODEL' }],
    widgets: [{ name: 'model', type: 'customtext', value: 'model', options: { multiline: true } }],
    connect() {},
  };
  const a = nativeCube('a', [connected, loader], 0);
  const b = nativeCube('b', [prompt('positive', 'Positive', 'b')], 800);
  const graph: ComfyGraph = { _nodes: [a, b] };
  const connections = [{ source: 'b', target: 'a' }];
  const inventory = new NativeRelationInventory(console).read(graph, connections);
  expect(inventory.nodes.filter((n) => n.linkable).map((n) => n.cubeId)).toEqual(['b']);
  expect(inventory.fields.some((f) => f.contract.value === 'upstream owns this')).toBe(false);
  expect(inventory.nodes.filter((n) => n.cubeId === 'a').every((n) => !n.linkable)).toBe(true);
  // b feeds a, so a reads after b wherever the two sit.
  expect(projectWorkflowMasonry(graph, [a, b], connections).map((s) => s.cube?.id)).toEqual([
    'b',
    'a',
  ]);
});

test('records prompt promotion and Cube placement in one native history transaction', () => {
  const aPrompt = prompt('positive', 'Positive', 'shared contents');
  const bPrompt = prompt('positive', 'Positive', 'dormant contents');
  const a = nativeCube('a', [aPrompt], 0);
  const b = nativeCube('b', [bPrompt], 800);
  const beforeChange = jest.fn();
  const afterChange = jest.fn();
  const graph: ComfyGraph = {
    _nodes: [a, b],
    extra: {},
    beforeChange,
    afterChange,
    serialize: () => ({
      nodes: [a, b].map((cube) => ({ id: cube.id, pos: cube.pos, properties: cube.properties })),
    }),
  };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  const relations = new WorkflowRelations(port);
  const original = relations.reconcile();
  const aId = original.nodes.find((node) => node.cubeId === 'a')!.id;
  const bId = original.nodes.find((node) => node.cubeId === 'b')!.id;
  beforeChange.mockClear();
  afterChange.mockClear();
  const entryBefore = jest.fn();
  const entryAfter = jest.fn(() => {
    expect(port.load().nodeLinks[bId]).toBeNull();
    expect(port.load().nodeLinks[aId]).toBe(bId);
    expect(bPrompt.widgets?.[0]?.value).toBe('shared contents');
    expect(a.pos?.[0]).toBe(800);
    expect(b.pos?.[0]).toBe(0);
  });
  const nodes = new CubeNodeCatalog();
  nodes.add(a as CubeNode);
  nodes.add(b as CubeNode);
  const host = new ComfyCubeChainCommitHost({
    graph: {
      add() {},
      remove() {},
      assertReversibleTopology() {},
      releaseDefinitions() {},
      getNodeById: () => null,
      getLink: () => null,
    },
    nodes,
    history: { beforeChange: entryBefore, afterChange: entryAfter, setDirtyCanvas() {} },
    construction: { construct: unused, discard: () => undefined },
    definitions: { stage: unused, discard: () => undefined },
    reconcile: () => port.joinTransaction(() => relations.reconcile()),
    announce: () => graph.afterChange?.(),
  });
  host.commit({
    creations: [],
    additions: [],
    removals: [],
    positions: new Map([
      ['a', [800, 0]],
      ['b', [0, 0]],
    ]),
    links: { remove: [], add: [] },
  });
  expect(entryBefore).toHaveBeenCalledTimes(1);
  expect(entryAfter).toHaveBeenCalledTimes(1);
  expect(beforeChange).not.toHaveBeenCalled();
  expect(afterChange).toHaveBeenCalledTimes(1);
  const fail = new Error('external mutation failed');
  expect(() =>
    port.joinTransaction(() => {
      throw fail;
    }),
  ).toThrow(fail);
  port.transaction(() => undefined);
  expect(beforeChange).toHaveBeenCalledTimes(1);
  expect(afterChange).toHaveBeenCalledTimes(2);
});

/** No Cube is constructed in this proof. */
function unused(): never {
  throw new Error('No Cube is constructed here.');
}

test('nested relation writes resolve one live finish hook on the original graph even when the write throws', () => {
  const events: string[] = [];
  const graphs: ComfyGraph[] = [];
  const graph: ComfyGraph = {
    beforeChange() {
      graphs.push(this);
      events.push('before');
    },
    afterChange() {
      throw new Error('stale finish');
    },
  };
  let current: ComfyGraph = graph;
  const port = new NativeRelationWorkflowPort(
    () => current,
    document,
    console,
    () => null,
  );
  expect(() =>
    port.transaction(() => {
      current = {};
      graph.afterChange = function () {
        graphs.push(this);
        events.push('finish');
      };
      port.transaction(() => {
        events.push('nested write');
        throw new Error('write failed');
      });
    }),
  ).toThrow('write failed');
  expect(events).toEqual(['before', 'nested write', 'finish']);
  expect(graphs).toEqual([graph, graph]);
  expect(port.editing).toBe(false);
  const write = jest.fn();
  current = { beforeChange: 7 } as unknown as ComfyGraph;
  expect(() => port.transaction(write)).toThrow(TypeError);
  expect(write).not.toHaveBeenCalled();
  expect(port.editing).toBe(false);
  current = {};
  port.transaction(write);
  expect(write).toHaveBeenCalledTimes(1);
});

test('the supplied chain order decides the first master for disconnected tied Cubes', () => {
  const a = nativeCube('a', [prompt('positive', 'Positive', 'a')], 0);
  const b = nativeCube('b', [prompt('positive', 'Positive', 'b')], 0);
  const graph: ComfyGraph = { _nodes: [a, b], extra: {} };
  let order = ['b', 'a'];
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
    () => [],
    () => order,
  );
  const relations = new WorkflowRelations(port);
  const snapshot = relations.reconcile();
  expect(snapshot.nodes.map((node) => node.cubeId)).toEqual(['b', 'a']);
  expect(snapshot.state.nodeLinks[snapshot.nodes[1]!.id]).toBe(snapshot.nodes[0]!.id);
  order = ['a', 'b'];
  expect(relations.reconcile().nodes.map((node) => node.cubeId)).toEqual(order);
});

test('live presentation joins on trimmed IDs but the durable catalog rejects missing identity', () => {
  const cube = nativeCube('host', [prompt('positive', 'Positive', 'a')], 0);
  const graph: ComfyGraph = { _nodes: [cube] };
  for (const [raw, expected] of [
    [' a ', 'a'],
    [' ', 'host'],
    [null, 'host'],
    [7, 'host'],
  ] as const) {
    Object.assign(cube.properties!.sugarcubes_cube as object, { instance_id: raw });
    expect(projectWorkflowMasonry(graph, [cube])[0]?.id).toBe('cube:' + expected);
    expect(new NativeRelationInventory(console).read(graph).nodes[0]?.cubeId).toBe(expected);
    if (expected === 'host') expect(() => new CubeNodeCatalog().add(cube)).toThrow();
  }
});

test('opening an independent legacy script does not auto-link its matching prompts', () => {
  const a = nativeCube('a', [prompt('positive', 'Positive', 'a')], 0);
  const b = nativeCube('b', [prompt('positive', 'Positive', 'b')], 0);
  const graph: ComfyGraph = {
    _nodes: [a, b],
    extra: { sugarcubes_composition: { schema_version: 1, script_state: {}, value_relations: [] } },
  };
  const port = new NativeRelationWorkflowPort(
    () => graph,
    document,
    console,
    () => null,
  );
  for (const step of [1, 2]) {
    const snapshot = new WorkflowRelations(port).reconcile();
    expect(snapshot.nodes).toHaveLength(2);
    expect(snapshot.state.nodeLinks[snapshot.nodes[step - 1]!.id]).toBeNull();
  }
});

test('typing in a projected prompt skips its own card and boundary while external edits and topology still refresh', async () => {
  const field = prompt('positive', 'Positive', 'a');
  const cube = nativeCube('a', [field]);
  const graph: ComfyGraph & ObservableNativeSubgraph = cube.subgraph;
  graph.beforeChange = jest.fn();
  graph.afterChange = () => graph.onAfterChange?.(graph);
  const root = { _nodes: [cube], extra: {}, add: jest.fn(), remove: jest.fn() };
  const errors = jest.fn();
  const host = new RelationHostLifecycle({
    seeds: new WorkflowSeedHistory(),
    sessions: new WorkflowSessionStore(),
    app: { graph: root },
    document,
    logger: console,
    reportError: errors,
    getCardState: () => null,
  });
  const settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const changed = jest.fn();
  const observer = new CubeSurfaceChangeObserver(document, cube, changed);
  const widget = field.widgets![0]!;
  Object.defineProperty(widget, 'value', { configurable: false, writable: true, value: 'a' });
  const binding = new PromptWidgetBinding(document, field, widget, jest.fn());
  const refresh = jest.fn();
  document.addEventListener('sugarcubes-native-node-card-change', refresh);
  try {
    host.setup();
    await settle();
    changed.mockClear();
    refresh.mockClear();
    for (const text of ['ab', 'abc']) {
      binding.commit(text);
      await settle();
      expect(host.relations.snapshot().fields[0]?.value).toBe(text);
    }
    expect(changed).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    widget.value = 'external';
    graph.afterChange();
    await settle();
    expect(host.relations.snapshot().fields[0]?.value).toBe('external');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalled();
    changed.mockClear();
    graph.add?.({ id: 'other' });
    await settle();
    expect(changed).toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('sugarcubes-native-node-card-change', refresh);
    observer.dispose();
    binding.dispose();
    host.dispose();
  }
});
