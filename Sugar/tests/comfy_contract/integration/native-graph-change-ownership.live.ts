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

import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, importIntoBlank } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import type { ComfyCubeRuntime } from '../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeContract.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
import type { WorkflowOutputSource } from '../../../frontend/comfyui/ui/execution/domain/WorkflowOutput.js';
interface GraphNode {
  id: string | number;
  title: string;
  pos: number[];
  subgraph: NativeGraph;
  properties: { sugarcubes_cube: { cube_version: string; instance_id: string } };
  inputs: { name: string; link: number | null }[];
  outputs: { name: string; links: number[] | null }[];
  connect(out: number, n: GraphNode, input: number): unknown;
}
interface NativeGraph extends Record<string, unknown> {
  _nodes: GraphNode[];
  outputs: Boundary[];
  add(n: GraphNode): void;
  addOutput(name: string, type: string): Boundary;
  beforeChange(): void;
  afterChange(): void;
  serialize(): { links: [number, string | number, number, string | number, number, string][] };
}
interface Boundary {
  name: string;
  connect(slot: unknown, node: GraphNode): void;
}
async function linkedCubes(page: Page) {
  await waitForWorkflowRestore(page);
  const capture = await page.evaluateHandle(async () => {
    const url = '/extensions/SugarCubes/comfyui/ui/cube/ComfyCubeRuntimeLifecycle.js';
    const {
      ComfyCubeRuntimeLifecycle,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeLifecycle.js') =
      await import(url);
    const p = ComfyCubeRuntimeLifecycle.prototype,
      require = p.require;
    let current: ComfyCubeRuntime | null = null;
    p.require = function () {
      current = require.call(this);
      return current;
    };
    return {
      get: () => current,
      release: () => {
        p.require = require;
      },
    };
  });
  await importIntoBlank(
    page,
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Source\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as Filter',
  );
  return capture.evaluateHandle(async (c) => {
    const { app } = await import('/scripts/app.js');
    const graph = app.graph as unknown as NativeGraph,
      source = graph._nodes.find((n) => n.title === 'Source')!,
      filter = graph._nodes.find((n) => n.title === 'Filter')!;
    const rt = c.get();
    if (!rt) throw Error('The native import did not acquire a Cube runtime');
    c.release();
    const newNode = (type: string, x: number) => {
      const n = window.LiteGraph!.createNode(type) as unknown as GraphNode;
      n.pos = [x, 350];
      graph.add(n);
      return n;
    };
    const width = newNode('PrimitiveInt', 70),
      preview = newNode('PreviewImage', 1470);
    width.connect(0, source, 0);
    source.connect(0, filter, 0);
    filter.connect(0, preview, 0);
    const identity = (n: GraphNode) => n.properties.sugarcubes_cube.instance_id;
    const first = identity(source),
      second = identity(filter);
    const edges = () =>
      graph
        .serialize()
        .links.map((x) => [String(x[1]), x[2], String(x[3]), x[4]])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const version = (n: unknown) =>
      (n as GraphNode)?.properties?.sugarcubes_cube?.cube_version ?? null;
    const roleEdges = () => {
      const labels = new Map(
        graph._nodes.map((n) => [
          String(n.id),
          n.title === source.title
            ? 'source'
            : n.title === filter.title
              ? 'filter'
              : n === width
                ? 'width'
                : n === preview
                  ? 'preview'
                  : n.title,
        ]),
      );
      return edges()
        .map(([from, out, to, input]) => [
          labels.get(String(from)),
          out,
          labels.get(String(to)),
          input,
        ])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    };
    const read = () => ({
      wires: edges(),
      roles: roleEdges(),
      catalog: rt.nodes.list().map((n) => ({
        id: String(n.id),
        instance: identity(n as unknown as GraphNode),
        version: version(n),
      })),
      present: [width, source, filter, preview].map((n) => graph._nodes.includes(n)),
    });
    return { rt, graph, source, filter, preview, width, first, second, read };
  });
}
/** Count the Cubes in the graph, their mounted faces and the faces presenting Comfy's own field cards. */
async function cubeFacePresentation(
  page: Page,
): Promise<{ cubes: number; faces: number; fieldCards: number }> {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const cubes = (app.graph as unknown as NativeGraph)._nodes.filter(
      (n) => n.properties?.sugarcubes_cube,
    );
    const face = (n: GraphNode) =>
      document.querySelector(`.lg-node[data-node-id="${String(n.id)}"] .sugarcubes-cube-face`);
    return {
      cubes: cubes.length,
      faces: cubes.filter(face).length,
      fieldCards: cubes.filter((n) => face(n)?.querySelector('.sugarcubes-native-node-card'))
        .length,
    };
  });
}
test('interrupted removal of adjacent installed Cubes restores every native endpoint slot and catalog member', async ({
  loaded: page,
}, info) => {
  const scene = await linkedCubes(page);
  const state = await scene.evaluate(async (s) => {
    const uri = '/extensions/SugarCubes/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js';
    const {
      ComfyCubeRootMutationAdapter,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js') =
      await import(uri);
    const before = s.read(),
      p = ComfyCubeRootMutationAdapter.prototype,
      remove = p.remove;
    let count = 0,
      reason = '';
    p.remove = function (n) {
      if (++count === 2) {
        window.dispatchEvent(new Event('compatibility-native-reconnection'));
        throw Error('Interrupted second native removal');
      }
      return remove.call(this, n);
    };
    const url = '/extensions/SugarCubes/comfyui/ui/cube/chain/ComfyCubeChainCommitHost.js';
    const {
      ComfyCubeChainCommitHost,
    }: typeof import('../../../frontend/comfyui/ui/cube/chain/ComfyCubeChainCommitHost.js') =
      await import(url);
    const host = ComfyCubeChainCommitHost.prototype,
      commit = host.commit;
    host.commit = function () {
      return commit.call(this, {
        creations: [],
        additions: [],
        removals: [s.first, s.second],
        positions: new Map(),
        links: { remove: [], add: [] },
      });
    };
    try {
      s.rt.chain.append(s.source as unknown as CubeNode);
    } catch (e) {
      reason = String(e);
    } finally {
      p.remove = remove;
      host.commit = commit;
    }
    return { before, after: s.read(), count, reason };
  });
  const { before, after } = state;
  const outcome = {
    original: before.roles,
    interrupted: state.count === 2 && state.reason.includes('Interrupted second native removal'),
    wires: JSON.stringify(before.wires) === JSON.stringify(after.wires),
    objects: after.present,
    catalog:
      before.catalog.length === 2 &&
      before.catalog.every((c) =>
        after.catalog.some((a) => a.id === c.id && a.instance === c.instance),
      ),
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'Rollback preserves both original native Cube objects, their catalog IDs and all three directed wires with their original slots',
  ).toEqual({
    original: [
      ['filter', 0, 'preview', 0],
      ['source', 0, 'filter', 0],
      ['width', 0, 'source', 0],
    ],
    interrupted: true,
    wires: true,
    objects: [true, true, true, true],
    catalog: true,
  });
  await expect
    .poll(() => cubeFacePresentation(page), {
      message:
        "Both Cubes keep a mounted face; Source presents its fields and Filter's only node has none",
    })
    .toEqual({ cubes: 2, faces: 2, fieldCards: 1 });
});
test('a real version switch and interrupted reverse switch retain the neighbors wires and exact live Cube catalog entry', async ({
  loaded: page,
}, info) => {
  const scene = await linkedCubes(page);
  const state = await scene.evaluate(async (s) => {
    const uri = '/extensions/SugarCubes/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js';
    const {
      ComfyCubeRootMutationAdapter,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeRootMutationAdapter.js') =
      await import(uri);
    const before = s.read();
    let error = '',
      rollback = '',
      insertions = 0;
    let replaced: CubeNode | null = null;
    try {
      replaced = await s.rt.versionSwitch.switch(s.source as unknown as CubeNode, '0.9.0');
    } catch (e) {
      error = String(e);
    }
    const switched = s.read();
    const p = ComfyCubeRootMutationAdapter.prototype,
      add = p.add;
    if (replaced) {
      p.add = function (n) {
        if (++insertions === 1) {
          window.dispatchEvent(new Event('compatibility-native-reconnection'));
          throw Error('Interrupted version insertion');
        }
        return add.call(this, n);
      };
      try {
        await s.rt.versionSwitch.switch(replaced, '1.0.0');
      } catch (e) {
        rollback = String(e);
      } finally {
        p.add = add;
      }
    }
    const after = s.read();
    return {
      before,
      switched,
      after,
      error,
      rollback,
      insertions,
      replacement: replaced !== null && replaced !== (s.source as unknown),
      known: s.rt.nodes.get(s.first) === replaced,
      neighbor: s.rt.nodes.get(s.second) === (s.filter as unknown),
    };
  });
  const { before, switched, after } = state;
  const outcome = {
    changed: state.replacement && switched.catalog.some((c) => c.version === '0.9.0'),
    neighbors: after.present[0] && after.present[2] && after.present[3],
    initialWires: before.wires.length,
    switchedWires: JSON.stringify(switched.roles) === JSON.stringify(before.roles),
    restoredWires: JSON.stringify(after.wires) === JSON.stringify(switched.wires),
    interrupted: state.rollback.includes('Interrupted version insertion'),
    catalog:
      state.known &&
      state.neighbor &&
      after.catalog.length === 2 &&
      after.catalog.some((c) => c.version === '0.9.0'),
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'The live 0.9.0 replacement takes over the three wires. A failed return to 1.0.0 restores its exact catalog object, neighbors and wire slots',
  ).toEqual({
    changed: true,
    neighbors: true,
    initialWires: 3,
    switchedWires: true,
    restoredWires: true,
    interrupted: true,
    catalog: true,
  });
  await expect
    .poll(() => cubeFacePresentation(page), {
      message:
        "Both Cubes keep a mounted face; Source presents its fields and Filter's only node has none",
    })
    .toEqual({ cubes: 2, faces: 2, fieldCards: 1 });
});
test('reordering two exposed native outputs refreshes the output-canvas source order without replacing sibling nodes', async ({
  loaded: page,
}, info) => {
  const scene = await linkedCubes(page);
  const state = await scene.evaluate(async (s) => {
    const uri =
      '/extensions/SugarCubes/comfyui/ui/output_canvas/application/CanvasSourceInventory.js';
    const {
      CanvasSourceInventory,
    }: typeof import('../../../frontend/comfyui/ui/output_canvas/application/CanvasSourceInventory.js') =
      await import(uri);
    const p = CanvasSourceInventory.prototype,
      replace = p.replace;
    let captured: readonly WorkflowOutputSource[] = [];
    let writes = 0;
    p.replace = function (ctx, list) {
      captured = list;
      writes++;
      return replace.call(this, ctx, list);
    };
    const graph = s.source.subgraph;
    const originalNodes = graph._nodes.slice();
    const leaf =
      originalNodes.find((n) => n.outputs?.some((o) => o.name === 'IMAGE' || o.name === 'image')) ??
      originalNodes[0]!;
    const sample = () => ({
      out: graph.outputs.map((o) => o.name),
      all: captured.map((x) => ({ p: x.executionPath, n: x.cube?.outputName })),
      inventory: captured
        .filter((x) =>
          x.executionPath.startsWith('__sugarcubes_cube_output__:' + String(s.source.id) + ':'),
        )
        .map((x) => ({ path: x.executionPath, label: x.label, cube: x.cube, order: x.order })),
      writes,
    });
    const settle = async () => {
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    };
    try {
      const port = graph.addOutput('Alternate swatch', 'IMAGE');
      port.connect(leaf.outputs[0]!, leaf);
      graph.afterChange();
      await settle();
      const before = sample();
      window.dispatchEvent(
        new CustomEvent('compatibility-native-output-reorder', { detail: graph }),
      );
      graph.beforeChange();
      graph.outputs.reverse();
      graph.afterChange();
      await settle();
      return {
        before,
        after: sample(),
        members:
          originalNodes.length === graph._nodes.length &&
          originalNodes.every((n, i) => n === graph._nodes[i]),
      };
    } finally {
      p.replace = replace;
    }
  });
  const labels = (r: typeof state.before) => r.inventory.map((x) => x.cube?.outputName ?? x.label);
  const before = labels(state.before),
    after = labels(state.after);
  const outcome = {
    sameNodes: state.members,
    nativeOrder:
      state.after.out.length === 2 &&
      state.after.out.join('|') === state.before.out.slice().reverse().join('|'),
    refreshed: state.after.writes > state.before.writes,
    namesBefore: before,
    namesAfter: after,
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'Changing only the two native exposed output slots reverses their independently named source order and retains all native nodes',
  ).toEqual({
    sameNodes: true,
    nativeOrder: true,
    refreshed: true,
    namesBefore: ['image', 'Alternate swatch'],
    namesAfter: ['Alternate swatch', 'image'],
  });
});
