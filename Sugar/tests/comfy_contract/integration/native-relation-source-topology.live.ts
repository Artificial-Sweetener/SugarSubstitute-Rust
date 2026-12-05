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
import { setting, importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import type { WorkflowRelations } from '../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface Node extends ComfyNode {
  id: number;
  title: string;
  subgraph: Graph;
  inputs: { name: string; link: number | null }[];
  widgets: { name: string; value: unknown; y?: number; last_y?: number }[];
  addInput(name: string, type: string): void;
  disconnectInput(slot: number): void;
  connect(slot: number, node: Node, input: number): unknown;
  properties: Record<string, unknown>;
}
interface Graph {
  _nodes: Node[];
  add(n: Node): void;
}
interface Application {
  graph: Graph;
  canvas: {
    draw(a: boolean, b: boolean): void;
    ds: { scale: number; offset: number[] };
    centerOnNode(n: Node): void;
    canvas: HTMLCanvasElement;
  };
}
async function relationScene(page: Page, fixture: string, names: string[], legacy = false) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', !legacy);
  const capture = await page.evaluateHandle(async () => {
    const path = '/extensions/SugarCubes/comfyui/ui/relations/application/WorkflowRelations.js';
    const {
      WorkflowRelations,
    }: typeof import('../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js') =
      await import(path);
    const original = WorkflowRelations.prototype.reconcile;
    let active: WorkflowRelations | undefined;
    WorkflowRelations.prototype.reconcile = function (...args) {
      active = this;
      return original.apply(this, args);
    };
    return {
      owner() {
        if (!active) throw Error('The installed SugarCubes workflow has no relation owner');
        return active;
      },
      release() {
        WorkflowRelations.prototype.reconcile = original;
      },
    };
  });
  await importIntoBlank(
    page,
    names
      .map((n) => 'use "Artificial-Sweetener/Base-Cubes/' + fixture + '.cube" as ' + n)
      .join('\n'),
  );
  return capture;
}

test('native whole-node sharing tracks the output slot and withdraws unresolved resource connections', async ({
  loaded: page,
}, info) => {
  const lease = await relationScene(page, 'PromptStudio', ['East', 'West', 'Target']);
  const result = await lease.evaluate(async (c) => {
    const { app } = await import('/scripts/app.js'),
      h = app as unknown as Application;
    const path = '/extensions/SugarCubes/comfyui/ui/relations/domain/RelationResolver.js';
    const {
      canLinkNode,
    }: typeof import('../../../frontend/comfyui/ui/relations/domain/RelationResolver.js') =
      await import(path);
    const wired = ['East', 'West', 'Target'].map((title, i) => {
      const cube = h.graph._nodes.find((n) => n.title === title)!,
        graph = cube.subgraph;
      const node = graph._nodes.find((n) => n.properties?.sugarcubes_symbol === 'text')!;
      const weights = window.LiteGraph!.createNode!('CheckpointLoaderSimple') as unknown as Node;
      weights.properties.sugarcubes_symbol = 'weights';
      graph.add(weights);
      node.addInput('resource', '*');
      const input = node.inputs.length - 1;
      weights.connect(i === 0 ? 0 : 1, node, input);
      return { node, weights, input };
    });
    const read = () => {
      const snapshot = c.owner().reconcile(),
        target = snapshot.nodes.find(
          (n) => n.cubeLabel === 'Target' && n.promptRole !== undefined,
        )!;
      const ids = wired.map(({ node, input }) => node.inputs[input]?.link);
      const offers = snapshot.nodes
        .filter((n) => canLinkNode(target, n, snapshot.nodes, snapshot.state))
        .map((n) => n.cubeLabel);
      return {
        offers,
        ids,
        identities: snapshot.nodes
          .filter((n) => n.promptRole !== undefined)
          .map((n) => [n.cubeLabel, n.configurationIdentity]),
        linkable: target.linkable,
      };
    };
    const target = wired[2]!;
    window.dispatchEvent(new CustomEvent('compatibility-relation-slot', { detail: target }));
    const original = read();
    target.node.disconnectInput(target.input);
    target.weights.connect(0, target.node, target.input);
    const rewired = read();
    target.node.disconnectInput(target.input);
    Object.defineProperty(target.node.inputs[target.input]!, 'link', {
      configurable: true,
      get: () => 941691,
      set() {},
    });
    const unresolved = read();
    c.release();
    return { original, rewired, unresolved };
  });
  const actual = [result.original, result.rewired, result.unresolved].map((v) => ({
    offers: v.offers,
    linkable: v.linkable,
  }));
  await observeInstalledBehavior(info, result, actual);
  expect(actual).toEqual([
    { offers: ['West'], linkable: true },
    { offers: ['East'], linkable: true },
    { offers: [], linkable: false },
  ]);
});

test(
  'native relation fields preserve distinct root titles and the selected field identity',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const capture = await relationScene(page, 'PromptStudio', ['Reference']);
    const scene = await capture.evaluateHandle(async (c) => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Application;
      const path =
        '/extensions/SugarCubes/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js';
      const {
        NativeRelationWidgetRenderer,
      }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js') =
        await import(path);
      const nodes = ['North panel', 'South panel'].map((title, i) => {
        const n = window.LiteGraph!.createNode!('EmptyImage') as unknown as Node;
        n.title = title;
        h.graph.add(n);
        n.widgets.find((w) => w.name === 'width')!.value = i ? 80 : 64;
        return n;
      });
      const fields = () => {
        const s = c.owner().reconcile();
        return nodes.map(
          (n) =>
            s.fields.find(
              (f) => f.nodeId === JSON.stringify(['node', String(n.id)]) && f.name === 'width',
            )!,
        );
      };
      const root = document.createElement('div');
      root.dataset.nativeRootFieldChooser = '';
      root.className = 'sc-field-relation';
      Object.assign(root.style, {
        position: 'fixed',
        left: '100px',
        top: '120px',
        width: '260px',
        zIndex: '1000',
      });
      document.body.append(root);
      let selected = '';
      const errors: string[] = [];
      const mount = new NativeRelationWidgetRenderer(document, (e) =>
        errors.push(String(e)),
      ).mountChoice(root, 'Native root field', (id) => {
        selected = id;
        c.owner().setFieldValue(id, 112);
        refresh();
      });
      const refresh = () =>
        mount.update(
          selected,
          fields().map((f) => ({ value: f.id, label: f.label, blockers: [] })),
        );
      window.dispatchEvent(new CustomEvent('compatibility-relation-title', { detail: nodes[0]! }));
      refresh();
      return {
        refresh,
        fallback() {
          Object.defineProperty(nodes[0]!, 'title', {
            value: undefined,
            configurable: true,
            writable: true,
          });
          refresh();
        },
        read: () => ({
          labels: fields().map((f) => f.label),
          selected: fields().findIndex((f) => f.id === selected),
          values: nodes.map((n) => n.widgets.find((w) => w.name === 'width')!.value),
          errors,
        }),
        release() {
          mount.dispose();
          root.remove();
          c.release();
        },
      };
    });
    const root = page.locator('[data-native-root-field-chooser]'),
      trigger = root.locator('[role=combobox],[data-testid=widget-select-default-trigger]').first();
    async function options(pick?: string) {
      if (
        !(await trigger.waitFor({ state: 'visible' }).then(
          () => true,
          () => false,
        ))
      )
        return [];
      if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
        await trigger.press('ArrowDown');
        await expect
          .poll(() => trigger.getAttribute('aria-expanded'))
          .toBe('true')
          .catch(() => {});
        if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
      }
      const rows = page.getByRole('option').filter({ visible: true });
      await rows
        .first()
        .waitFor({ state: 'visible' })
        .catch(() => {});
      const labels = (await rows.allTextContents()).map((s) => s.trim());
      const option = pick ? rows.filter({ hasText: pick }).last() : null;
      if (option && (await option.count())) await option.click();
      else await page.keyboard.press('Escape');
      return labels;
    }
    const namedInventory = await scene.evaluate((s) => s.read().labels);
    const named = await options();
    await scene.evaluate((s) => s.fallback());
    const fallback = await options('South panel');
    const state = await scene.evaluate((s) => s.read());
    await scene.evaluate((s) => s.release());
    const actual = {
      namedInventory,
      named,
      fallback,
      selected: state.selected,
      values: state.values,
    };
    await observeInstalledBehavior(info, { ...actual, state }, actual);
    expect(actual).toEqual({
      namedInventory: ['North panel · width', 'South panel · width'],
      named: ['North panel · width', 'South panel · width'],
      fallback: ['EmptyImage · width', 'South panel · width'],
      selected: 1,
      values: [64, 112],
    });
  },
);

test(
  'legacy relation controls follow the measured native row through zoom scroll and historical widget coordinates',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const capture = await relationScene(page, 'RelationSampler', ['West', 'East'], true);
    const measurements = await capture.evaluate(async (c) => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Application;
      const base = '/extensions/SugarCubes/comfyui/ui/relations/';
      const {
        nativeRelationCards,
      }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationCardAdapter.js') =
        await import(base + 'infrastructure/NativeRelationCardAdapter.js');
      const {
        CubeRelationPresenter,
      }: typeof import('../../../frontend/comfyui/ui/relations/presentation/CubeRelationPresenter.js') =
        await import(base + 'presentation/CubeRelationPresenter.js');
      const {
        NativeRelationWidgetRenderer,
      }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js') =
        await import(base + 'infrastructure/NativeRelationWidgetRenderer.js');
      const cube = h.graph._nodes.find((n) => n.title === 'East')!,
        face = cube.subgraph._nodes.find((n) => n.properties?.sugarcubes_symbol === 'sampler')!;
      const node = c
          .owner()
          .reconcile()
          .nodes.find((n) => n.cubeLabel === 'East')!,
        widget = face.widgets.find((w) => w.name === 'sampler_name')!;
      h.canvas.centerOnNode(cube);
      const errors: string[] = [],
        views = () =>
          nativeRelationCards(document, face, node.cubeId).map((surface) => ({
            nodeId: node.id,
            surface,
          }));
      const presenter = new CubeRelationPresenter(
        document,
        c.owner(),
        views,
        (e) => errors.push(String(e)),
        new NativeRelationWidgetRenderer(document, (e) => errors.push(String(e))),
      );
      const next = () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
      const take = async (scale: number, historical: boolean) => {
        h.canvas.ds.scale = scale;
        h.canvas.ds.offset[1]! -= 30;
        h.canvas.draw(true, true);
        await next();
        const projection = Reflect.get(face, Symbol.for('sugarcubes.cube-face-projection.v1')) as
          | { container: HTMLElement; projectRect(r: number[]): { top: number } }
          | undefined;
        const y = widget.y ?? widget.last_y;
        if (historical && y !== undefined) {
          Object.defineProperty(widget, 'y', {
            value: undefined,
            configurable: true,
            writable: true,
          });
          widget.last_y = y;
        }
        const anchor = y === undefined ? null : (projection?.projectRect([0, y, 1, 1]).top ?? null);
        window.dispatchEvent(new CustomEvent('compatibility-relation-row', { detail: { widget } }));
        presenter.reconcile();
        const root = projection?.container,
          rect = root?.getBoundingClientRect(),
          button = root?.querySelector<HTMLElement>('.sc-relation-canvas-field:last-of-type'),
          placement = button?.getBoundingClientRect();
        return {
          scale,
          historical,
          y,
          anchor,
          button: placement?.toJSON(),
          container: rect?.toJSON(),
          fieldTypes: node.fields.map((f) => [f.name, f.domain.kind]),
          present: !!placement,
          aligned: !!(
            rect &&
            placement &&
            anchor !== null &&
            Math.abs(placement.top - anchor) < 2 &&
            Math.abs(placement.left - rect.left - 12 * scale) < 2 &&
            Math.abs(placement.width - (rect.width - 24 * scale)) < 3
          ),
          yAfter: widget.y,
          lastY: widget.last_y,
        };
      };
      const first = await take(1, false);
      const container = h.canvas.canvas.parentElement!;
      const spacer = document.createElement('div');
      Object.assign(spacer.style, {
        position: 'absolute',
        top: container.clientHeight + 200 + 'px',
        height: '1px',
        width: '1px',
      });
      container.append(spacer);
      const oldOverflow = container.style.overflowY;
      container.style.overflowY = 'auto';
      const scrollStart = container.scrollTop;
      container.scrollBy({ top: 32, behavior: 'instant' });
      const scrollDelta = container.scrollTop - scrollStart;
      const second = await take(1.45, true);
      presenter.dispose();
      c.release();
      spacer.remove();
      container.style.overflowY = oldOverflow;
      return { first, second, errors, scrollDelta };
    });
    const actual = [measurements.first, measurements.second].map((x) => ({
      present: x.present,
      aligned: x.aligned,
    }));
    await observeInstalledBehavior(info, measurements, actual);
    expect(actual).toEqual(Array(2).fill({ present: true, aligned: true }));
    expect(measurements.scrollDelta).toBeGreaterThan(0);
  },
);
