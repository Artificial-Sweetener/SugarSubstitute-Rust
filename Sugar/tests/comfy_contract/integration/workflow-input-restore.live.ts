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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { LINKED_IMAGES_WORKFLOW, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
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

/** The parts of an open workflow this scenario reads through Comfy's own workflow store. */
interface OpenWorkflow {
  filename: string;
  changeTracker: {
    activeState: { nodes: { title?: string }[] };
    captureCanvasState(): void;
  } | null;
  load(): Promise<unknown>;
}

/** Comfy's app as a workflow is opened in a tab of its own. */
interface TabbedComfy {
  loadGraphData(data: unknown, clean: boolean, view: boolean, name: string): Promise<void>;
  rootGraph: { beforeChange(): void; afterChange(): void; nodes: ComfyNode[] };
  extensionManager: {
    workflow: { activeWorkflow: OpenWorkflow; openWorkflows: OpenWorkflow[] };
  };
}

test(
  'opening a workflow whose picture is still being checked leaves the previous tab its own draft',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    let answer = (): void => undefined;
    const answered = new Promise<void>((done) => {
      answer = done;
    });
    await page.route(
      (address) =>
        address.pathname.endsWith('/view') && address.search.includes('compatibility-held.png'),
      async (route) => {
        await answered;
        await route.fulfill({ status: 200, contentType: 'image/png', body: '' });
      },
    );
    const node = {
      id: 1,
      pos: [100, 100],
      size: [300, 200],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      properties: {},
    };
    const graph = (item: object) => ({
      version: 0.4,
      last_node_id: 1,
      last_link_id: 0,
      nodes: [{ ...node, ...item }],
      links: [],
      groups: [],
      config: {},
      extra: {},
    });
    const source = { kind: 'file', file: 'compatibility-held.png' };
    const entry = { id: 'one', label: 'Image 1', source };
    const image = { version: 2, field: 'image', files: [source.file], entries: [entry] };
    await page.evaluate(
      async ([previous, next]) => {
        const { app } = await import('/scripts/app.js');
        const comfy = app as unknown as TabbedComfy;
        await comfy.loadGraphData(previous, true, true, 'Draft owner');
        const { rootGraph, extensionManager } = comfy;
        rootGraph.beforeChange();
        rootGraph.nodes[0]!.widgets![0]!.value = 640;
        rootGraph.afterChange();
        extensionManager.workflow.activeWorkflow.changeTracker?.captureCanvasState();
        // Comfy now owes the edited tab a delayed draft; the next workflow opens before it is due.
        void comfy.loadGraphData(next, true, true, 'Held picture');
      },
      [
        graph({
          type: 'EmptyLatentImage',
          title: 'Edited tab',
          outputs: [{ name: 'LATENT', type: 'LATENT', links: null }],
          widgets_values: [512, 512, 1],
        }),
        graph({
          type: 'LoadImage',
          title: 'Opened tab',
          outputs: [
            { name: 'IMAGE', type: 'IMAGE', links: null },
            { name: 'MASK', type: 'MASK', links: null },
          ],
          properties: {
            sugarcubes_canvas_images: {
              version: 1,
              fields: { image: { ...image, selected: entry.id } },
            },
          },
          widgets_values: [source.file, 'image'],
        }),
      ],
    );
    const shown = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const comfy = app as unknown as TabbedComfy;
        const active = comfy.extensionManager.workflow.activeWorkflow;
        return { tab: active.filename, graph: comfy.rootGraph.nodes[0]?.title ?? null };
      });
    const measured: { opened?: unknown; kept?: unknown } = {};
    try {
      // Comfy saves drafts under its active tab: that tab must follow the graph it shows even
      // while the opened workflow's picture has not been answered for.
      await expect
        .poll(async () => {
          measured.opened = await shown();
          return measured.opened;
        })
        .toEqual({ tab: 'Held picture', graph: 'Opened tab' });
      answer();
      await waitForWorkflowRestore(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkflowRestore(page);
      measured.kept = await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const comfy = app as unknown as TabbedComfy;
        const titles: Record<string, string | null> = {};
        for (const workflow of comfy.extensionManager.workflow.openWorkflows) {
          if (!workflow.changeTracker) await workflow.load();
          titles[workflow.filename] = workflow.changeTracker?.activeState.nodes[0]?.title ?? null;
        }
        return { owner: titles['Draft owner'], opened: titles['Held picture'] };
      });
      expect(measured.kept).toEqual({ owner: 'Edited tab', opened: 'Opened tab' });
    } finally {
      answer();
      await observeInstalledBehavior(info, measured, measured);
    }
  },
);
