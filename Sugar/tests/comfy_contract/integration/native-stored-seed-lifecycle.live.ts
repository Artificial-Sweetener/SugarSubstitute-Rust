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
import { command, waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

interface Tracker {
  activeState: ReturnType<SeedGraph['serialize']>;
  undoQueue: unknown[];
  captureCanvasState(): void;
  updateModified(): void;
  reset(): void;
  undo(): Promise<void>;
}
interface SeedGraph {
  _nodes: { id: string; type: string; title: string }[];
  add(n: object): void;
  serialize(): {
    nodes: unknown[];
    links: unknown[];
    groups: unknown[];
    extra?: { sugarcubes_relations?: unknown };
  };
}
interface Host {
  activateRootGraph?: (graph: SeedGraph) => void;
  graph: SeedGraph;
  canvas: { graph: SeedGraph; centerOnNode(n: object): void };
  extensionManager: {
    workflow: { activeWorkflow: { path: string; isModified: boolean; changeTracker: Tracker } };
  };
  graphToPrompt(): Promise<{
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  }>;
}
interface Action {
  name: string;
  args: unknown[];
  after(callback: (result: unknown) => void): void;
}
interface Store {
  $onAction(listener: (context: Action) => void): () => void;
  setValue(id: string, value: unknown): void;
  getWidgetRenderState(id: string): { control: string };
  getWidget(id: string): { value: unknown } | undefined;
}

for (const renderer of ['litegraph', 'vue'] as const) {
  test(
    `${renderer} delayed seed action survives a workflow switch and field remount`,
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await waitForWorkflowRestore(page);
      const vue = renderer === 'vue';
      await setting(page, 'Comfy.VueNodes.Enabled', !vue);
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
      await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
      const scene = await page.evaluateHandle(async () => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as Host;
        const base = '/extensions/SugarCubes/comfyui/ui/';
        const {
          WorkflowRelations,
        }: typeof import('../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js') =
          await import(base + 'relations/application/WorkflowRelations.js');
        const {
          readNativeWidgetMount,
        }: typeof import('../../../frontend/comfyui/ui/surface/NativeWidgetMountBoundary.js') =
          await import(base + 'surface/NativeWidgetMountBoundary.js');
        const {
          ComfyStoredWidgetMount,
        }: typeof import('../../../frontend/comfyui/ui/surface/ComfyStoredWidgetMount.js') =
          await import(base + 'surface/ComfyStoredWidgetMount.js');
        const {
          hostComfyStore,
        }: typeof import('../../../frontend/comfyui/ui/core/ComfyPiniaStores.js') = await import(
          base + 'core/ComfyPiniaStores.js'
        );
        const store = hostComfyStore(document, 'widgetValue') as Store;
        let owner: InstanceType<typeof WorkflowRelations> | undefined;
        const p = WorkflowRelations.prototype;
        const reconcile = p.reconcile;
        const write = p.setOverrideValue;
        const mode = p.setSeedMode;
        const edits: unknown[] = [];
        p.reconcile = function (...args) {
          owner = this;
          return reconcile.apply(this, args);
        };
        p.setOverrideValue = function (...args) {
          edits.push(['value', ...args]);
          return write.apply(this, args);
        };
        p.setSeedMode = function (...args) {
          edits.push(['mode', ...args]);
          return mode.apply(this, args);
        };
        const group = () => owner?.snapshot().groups.find((g) => g.key === 'seed');
        const field = () => {
          const root = document.querySelector<HTMLElement>(
            '.sc-override-control[data-override-key="seed"]',
          );
          if (!root) return null;
          const mount = readNativeWidgetMount(root);
          const props = mount?.vnode.props as
            | {
                widgetId?: string;
                widget?: { controlWidget?: { update: (value: string) => void } };
                'onUpdate:modelValue': (v: number) => void;
              }
            | undefined;
          if (!props) return null;
          const control = props.widgetId
            ? store.getWidgetRenderState(props.widgetId)?.control
            : props.widget?.controlWidget?.update;
          return control ? { root, control, props } : null;
        };
        // Hold only the completion registered by SugarCubes for the chosen control.
        // The action itself still runs through Pinia and the installed value store.
        let armed: string | undefined;
        const held: (() => void)[] = [];
        const original = ComfyStoredWidgetMount.prototype.props;
        ComfyStoredWidgetMount.prototype.props = function (...args) {
          const follow = store.$onAction;
          store.$onAction = function (listener) {
            return follow.call(this, (context) => {
              if (!armed || context.name !== 'setValue' || context.args[0] !== armed)
                return listener(context);
              listener({
                ...context,
                after: (callback) => context.after((result) => held.push(() => callback(result))),
              });
            });
          };
          try {
            return original.apply(this, args);
          } finally {
            store.$onAction = follow;
          }
        };
        const workflow = () => h.extensionManager.workflow.activeWorkflow;
        const add = (label: string) => {
          const node = window.LiteGraph!.createNode('RandomNoise') as unknown as {
            title: string;
            pos: number[];
            id: string;
          };
          node.pos = [140, 140];
          h.graph.add(node);
          node.title = label;
          h.canvas.centerOnNode(node);
          return node.id;
        };
        const enable = (value: number) => {
          owner!.setOverrideEnabled('seed', true);
          owner!.setOverrideValue('seed', value);
          owner!.setSeedMode('seed', 'fixed');
        };
        const capture = () => {
          const graph = h.graph;
          const doc = workflow();
          const native = field()!;
          const snapshot = () => {
            // A retained root represents a new workflow after a tab switch. The old
            // workflow then owns the inactive tracker's saved state.
            const { nodes, links, groups, extra } =
              graph === h.graph && doc.path !== workflow().path
                ? doc.changeTracker.activeState
                : graph.serialize();
            return { path: doc.path, nodes, links, groups, relations: extra?.sugarcubes_relations };
          };
          return { native, graph, doc, snapshot };
        };
        const hold = () => {
          const control = field()!.control;
          if (typeof control === 'function') {
            held.push(() => control('increment'));
            return { pending: held.length, route: 'record' };
          }
          armed = control;
          store.setValue(armed, 'increment');
          const value = store.getWidget(armed)?.value;
          armed = undefined;
          return { pending: held.length, value, route: 'store' };
        };
        const release = () => {
          const jobs = held.splice(0);
          for (const job of jobs) job();
          return jobs.length;
        };
        const baseline = () => {
          const t = workflow().changeTracker;
          t.captureCanvasState();
          t.reset();
          t.updateModified();
          edits.length = 0;
        };
        const settle = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        const read = async (old: ReturnType<typeof capture>) => {
          await settle();
          const t = workflow().changeTracker;
          t.captureCanvasState();
          const prompt = (await h.graphToPrompt()).output;
          return {
            oldGraph: old.snapshot(),
            newGraph: capture().snapshot(),
            dirty: workflow().isModified,
            undo: t.undoQueue.length,
            oldDirty: old.doc.isModified,
            oldUndo: old.doc.changeTracker.undoQueue.length,
            prompt,
            mode: group()?.seedMode,
          };
        };
        const stop = () => {
          ComfyStoredWidgetMount.prototype.props = original;
          p.reconcile = reconcile;
          p.setOverrideValue = write;
          p.setSeedMode = mode;
        };
        return {
          h,
          group,
          field,
          workflow,
          add,
          enable,
          capture,
          hold,
          release,
          baseline,
          read,
          edits,
          stop,
        };
      });
      try {
        const prepare = async (label: string, value: number, rendered: boolean) => {
          await command(page, 'Comfy.NewBlankWorkflow');
          const id = await scene.evaluate((s, title) => s.add(title), label);
          await expect.poll(() => scene.evaluate((s) => !!s.group())).toBe(true);
          await scene.evaluate((s, v) => s.enable(v), value);
          await expect.poll(() => scene.evaluate((s) => s.field()?.root.isConnected)).toBe(true);
          await expect(page.locator('.lg-node[data-node-id="' + id + '"]')).toHaveCount(
            rendered ? 1 : 0,
          );
          expect(await scene.evaluate((s) => s.h.canvas.graph === s.h.graph)).toBe(true);
        };
        await prepare('Old noise', 107, !vue);
        const old = await scene.evaluateHandle((s) => s.capture());
        const pending = await scene.evaluate((s) => s.hold());
        expect(pending.pending).toBe(1);
        if (pending.route === 'store') expect(pending.value).toBe('increment');
        await setting(page, 'Comfy.VueNodes.Enabled', vue);
        await prepare('New noise', 207, vue);
        const facts = await scene.evaluate((s, o) => {
          const fresh = s.capture();
          s.baseline();
          return {
            distinctRoots: typeof s.h.activateRootGraph === 'function',
            switched: o.doc.path !== fresh.doc.path,
            replaced: o.graph !== fresh.graph,
            remounted:
              !o.native.root.isConnected &&
              fresh.native.root !== o.native.root &&
              fresh.native.control !== o.native.control,
          };
        }, old);
        if (facts.distinctRoots) expect(facts.replaced).toBe(true);
        const read = () => scene.evaluate((s, o) => s.read(o), old);
        const before = await read();
        const delivered = await scene.evaluate((s) => s.release());
        const afterStale = await read();
        const stale = await scene.evaluate((s) => s.edits.slice());
        await scene.evaluate((s) => s.field()!.props['onUpdate:modelValue'](309));
        const fresh = await read();
        const edits = await scene.evaluate((s) => s.edits.slice());
        await scene.evaluate((s) => s.workflow().changeTracker.undo());
        await expect.poll(() => scene.evaluate((s) => s.field()?.root.isConnected)).toBe(true);
        const undone = await read();
        const condition =
          pending.route === 'store' && facts.replaced
            ? 'remount-' + renderer
            : 'seed-' + pending.route + '-' + renderer;
        const data = {
          condition,
          renderer,
          pending,
          ...facts,
          held: pending.pending === 1,
          delivered: delivered === 1,
          before,
          afterStale,
          stale,
          edits,
          writes: edits.length,
          fresh,
          undone,
        };
        const seed = (v: typeof before) =>
          Object.values(v.prompt).find((x) => x.class_type === 'RandomNoise')?.inputs.noise_seed;
        const result = {
          switched: facts.switched,
          remounted: facts.remounted,
          delivered,
          stale,
          edits,
          seeds: [before, fresh, undone].map(seed),
          dirty: [before.dirty, fresh.dirty, undone.dirty],
          entries: fresh.undo - before.undo,
        };
        await observeInstalledBehavior(info, data, result);
        expect(afterStale).toEqual(before);
        expect(fresh.oldGraph).toEqual(before.oldGraph);
        expect(undone).toEqual(before);
        expect(result).toEqual({
          switched: true,
          remounted: true,
          delivered: 1,
          stale: [],
          edits: [['value', 'seed', 309]],
          seeds: [207, 309, 207],
          dirty: [false, true, false],
          entries: 1,
        });
      } finally {
        await scene.evaluate((s) => s.stop());
      }
    },
  );
}
