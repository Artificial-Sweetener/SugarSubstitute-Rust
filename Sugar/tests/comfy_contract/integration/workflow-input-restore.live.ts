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
/** Verify installed workflow lifecycle hooks across two native loads with reused node IDs. */
import { expect, test } from '../support/LiveComfy.js';
import { LINKED_IMAGES_WORKFLOW } from '../support/NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

test('reloading a workflow retires pending input notifications and tracks the restored loader once', async ({
  loaded: page,
}, info) => {
  const measured = await page.evaluate(async (workflow) => {
    const { app } = await import('/scripts/app.js');
    const directory = '/extensions/SugarCubes/comfyui/ui/';
    const {
      ComfyInputAssociations,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputAssociations.js') =
      await import(directory + 'input_canvas/infrastructure/ComfyInputAssociations.js');
    const {
      InputBindingController,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/application/InputBindingController.js') =
      await import(directory + 'input_canvas/application/InputBindingController.js');
    const {
      commitComfyWidgetEdit,
    }: typeof import('../../../frontend/comfyui/ui/graph/ComfyWidgetChange.js') = await import(
      directory + 'graph/ComfyWidgetChange.js'
    );
    const host = app as unknown as {
      loadGraphData(data: unknown): Promise<void>;
      graph: {
        getNodeById(id: number): ComfyNode & { disconnectInput(index: number): void };
        remove(node: ComfyNode): void;
      };
    };
    const loader = {
      ...workflow.nodes[0],
      id: 3,
      type: 'LoadImage',
      pos: [5000, 5000],
      outputs: [
        { name: 'IMAGE', type: 'IMAGE', links: [] },
        { name: 'MASK', type: 'MASK', links: [] },
      ],
      widgets_values: ['example.png'],
    };
    const graph = { ...workflow, last_node_id: 3, nodes: [...workflow.nodes, loader] };

    /** Observe delivery of a normal projected field commit to this exact native instance. */
    const edit = (node: ComfyNode, value: string) => {
      const widget = node.widgets?.find((field) => field.name === 'image');
      if (!widget) throw new Error('The loaded image node has no image widget.');
      const binding = InputBindingController.prototype;
      const adopt = binding.adoptFiles;
      let deliveries = 0;
      binding.adoptFiles = function (...args) {
        deliveries++;
        return adopt.apply(this, args);
      };
      try {
        commitComfyWidgetEdit(node, widget, value, widget.value, 'value');
      } finally {
        binding.adoptFiles = adopt;
      }
      return deliveries;
    };

    // Observe the instance Comfy activates. Creating an owner here would conceal a missing hook.
    const activations: InstanceType<typeof ComfyInputAssociations>[] = [];
    const editsBeforeReactivation: number[] = [];
    const prototype = ComfyInputAssociations.prototype;
    const start = prototype.start;
    prototype.start = function () {
      // Later surface discovery can bind a missed loader and conceal a lost loadedGraphNode.
      editsBeforeReactivation.push(edit(host.graph.getNodeById(3), ''));
      start.call(this);
      activations.push(this);
    };
    try {
      await host.loadGraphData(structuredClone(graph));
      const owner = activations.at(-1);
      if (!owner) throw new Error('Comfy finished loading without activating input associations.');
      const retired = host.graph.getNodeById(3);
      const previousTarget = host.graph.getNodeById(2);
      const delayed: VoidFunction[] = [];
      const enqueue = window.queueMicrotask;
      // Release this real disconnect's pending notifications after replacement, deterministically.
      window.queueMicrotask = (callback) => {
        delayed.push(callback);
      };
      try {
        previousTarget.disconnectInput(0);
      } finally {
        window.queueMicrotask = enqueue;
      }
      const oldWire = {
        disconnected: previousTarget.inputs?.[0]?.link == null,
        pendingEdges: owner.topology().edges.map(({ source, target }) => [source, target]),
        pendingCallbacks: delayed.length,
      };
      await host.loadGraphData(structuredClone(graph));
      const restored = host.graph.getNodeById(3);
      let refreshes = 0;
      const unsubscribe = owner.subscribeTopology(() => {
        refreshes++;
      });
      try {
        const restoredEdges = owner.topology().edges.map(({ source, target }) => [source, target]);
        for (const notify of delayed) notify();
        const staleRefreshes = refreshes;
        const oldEdits = edit(retired, 'example.png');
        const restoredEdits = edit(restored, 'example.png');
        const beforeDisconnect = refreshes;
        host.graph.getNodeById(2).disconnectInput(0);
        await Promise.resolve();
        const currentRefreshes = refreshes - beforeDisconnect;
        const currentEdges = owner.topology().edges;
        host.graph.remove(restored);
        return {
          oldWire,
          editsBeforeReactivation,
          replaced: retired !== restored,
          restoredEdges,
          staleRefreshes,
          oldEdits,
          restoredEdits,
          currentRefreshes,
          currentEdges,
          removedEdits: edit(restored, ''),
        };
      } finally {
        unsubscribe();
      }
    } finally {
      prototype.start = start;
    }
  }, LINKED_IMAGES_WORKFLOW);
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(measured.oldWire.disconnected).toBe(true);
  expect(measured.oldWire.pendingEdges).toEqual([['1', '2']]);
  expect(measured.oldWire.pendingCallbacks).toBeGreaterThan(0);
  expect(measured.replaced).toBe(true);
  expect(measured.editsBeforeReactivation).toEqual([1, 1]);
  expect(measured.restoredEdges).toEqual([['1', '2']]);
  expect(measured.staleRefreshes).toBe(0);
  expect(measured.oldEdits).toBe(0);
  expect(measured.restoredEdits).toBe(1);
  expect(measured.currentRefreshes).toBe(1);
  expect(measured.currentEdges).toEqual([]);
  expect(measured.removedEdits).toBe(0);
});
