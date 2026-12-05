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
import {
  waitForWorkflowRestore,
  command,
  setting,
  importIntoBlank,
} from '../support/NativeWorkflow.js';
import { mountedNativeCards } from '../support/InstalledVueCard.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyGraph, ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
interface N extends ComfyNode {
  id: string | number;
  title: string;
  type: string;
  pos: [number, number];
  mode: number;
}
interface Graph extends ComfyGraph {
  clear(): void;
  _nodes: N[];
  add(n: N): void;
}
test('mounted prompt editors announce their own native titles and the fallback after remount', async ({
  loaded: page,
}, info) => {
  const cards = await mountedNativeCards(page, {
    types: ['PrimitiveStringMultiline', 'PrimitiveStringMultiline'],
  });
  const seen = await cards.evaluate(async (es) => {
    const uri = '/extensions/SugarCubes/comfyui/ui/prompt_editor/PromptEditorSurface.js';
    const {
      mountPromptEditorSurface,
      whenPromptEditorsPresented,
    }: typeof import('../../../frontend/comfyui/ui/prompt_editor/PromptEditorSurface.js') =
      await import(uri);
    const bases = ['West prompt', 'East prompt'];
    const attach = async (i: number) => {
      const e = es[i]!,
        textarea = e.root().querySelector('textarea');
      if (!textarea) return { release: null, label: null };
      const w = e.node.widgets.find((w) => typeof w.value === 'string')!;
      const release = mountPromptEditorSurface({
        node: e.node,
        widget: w,
        textarea,
        geometryChanged() {},
        hostReadOnly: () => false,
      });
      await whenPromptEditorsPresented(e.root());
      await e.settle();
      const label = e.root().querySelector('.cm-content')?.getAttribute('aria-label') ?? null;
      return { release, label };
    };
    es.forEach((e, i) => (e.node.title = bases[i]!));
    window.dispatchEvent(
      new CustomEvent('compatibility-prompt-titles', { detail: es.map((e) => e.node) }),
    );
    const first = await attach(0),
      second = await attach(1);
    first.release?.();
    Object.defineProperty(es[0]!.node, 'title', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    await es[0]!.remount();
    const fallback = await attach(0),
      neighbor = es[1]!.root().querySelector('.cm-content')?.getAttribute('aria-label') ?? null;
    const virgin = window.LiteGraph!.createNode('PrimitiveStringMultiline')!;
    virgin.pos = [80, 560];
    es[0]!.graph.add(virgin as (typeof es)[number]['node']);
    Object.defineProperty(virgin, 'title', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    let freshRoot: HTMLElement | null = null,
      freshArea: HTMLTextAreaElement | null = null;
    for (let i = 0; i < 40 && !freshArea; i++) {
      await es[0]!.settle();
      freshRoot = document.querySelector<HTMLElement>('.lg-node[data-node-id="' + virgin.id + '"]');
      freshArea = freshRoot?.querySelector('textarea') ?? null;
    }
    let fresh: string | null = null;
    if (freshRoot && freshArea) {
      const widget = virgin.widgets?.find((w) => typeof w.value === 'string');
      if (widget) {
        const release = mountPromptEditorSurface({
          node: virgin,
          widget,
          textarea: freshArea,
          geometryChanged() {},
          hostReadOnly: () => false,
        });
        await whenPromptEditorsPresented(freshRoot);
        fresh = freshRoot.querySelector('.cm-content')?.getAttribute('aria-label') ?? null;
        release?.();
      }
    }
    const details = {
      fresh,
      ids: es.map((e) => e.node.id),
      fields: es.map((e) => e.node.widgets.map((w) => w.name)),
      labels: [first.label, second.label, fallback.label, neighbor, fresh],
      editors: es.map((e) =>
        [...e.root().querySelectorAll('[aria-label]')].map((el) => [
          el.className,
          el.getAttribute('aria-label'),
        ]),
      ),
    };
    fallback.release?.();
    second.release?.();
    return details;
  });
  await observeInstalledBehavior(info, seen, seen.labels);
  expect(seen.labels).toEqual([
    'West prompt',
    'East prompt',
    'Cube prompt',
    'East prompt',
    'Cube prompt',
  ]);
});
test(
  'native multiline prompt cards retain positive and negative order and widths across renderers',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as PromptDeck',
    );
    const ids = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js'),
        root = app.graph as unknown as Graph,
        cube = root._nodes[0]!;
      const g = Reflect.get(cube, 'subgraph') as Graph;
      Reflect.set(cube, 'size', [1200, 700]);
      const nodes = [
        ['EmptyImage', 'Ordinary swatch'],
        ['PrimitiveStringMultiline', 'Negative prompt'],
        ['PrimitiveStringMultiline', 'Positive prompt'],
      ].map(([t, title], i) => {
        const n =
          i === 0
            ? g._nodes.find((n) => n.type === 'EmptyImage')!
            : (window.LiteGraph!.createNode(t!) as N);
        n.pos = [120 + i * 280, 150];
        n.title = title!;
        if (i) g.add(n);
        return n;
      });
      window.dispatchEvent(new CustomEvent('compatibility-prompt-card-role', { detail: nodes }));
      return nodes.map((n) => String(n.id));
    });
    const rows = [];
    for (const vue of [true, false]) {
      await setting(page, 'Comfy.VueNodes.Enabled', vue);
      if (vue) await command(page, 'SugarCubes.ToggleMasonry');
      const cell = page.locator('[data-masonry-card]');
      if (vue)
        await cell
          .first()
          .waitFor({ state: 'attached' })
          .catch(() => {});
      const state = await page.evaluate(
        async ({ ids, vue }) => {
          const { app } = await import('/scripts/app.js'),
            g = app.graph as unknown as Graph;
          const base = '/extensions/SugarCubes/comfyui/ui/surface/';
          const {
            projectWorkflowMasonry,
          }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js') =
            await import(base + 'masonry/WorkflowMasonryProjection.js');
          const {
            cubeFacePromptRole,
          }: typeof import('../../../frontend/comfyui/ui/surface/CubeFacePromptPolicy.js') =
            await import(base + 'CubeFacePromptPolicy.js');
          const cube = g._nodes[0] as unknown as Parameters<
            typeof projectWorkflowMasonry
          >[1][number];
          const cards = projectWorkflowMasonry(g, [cube])
            .flatMap((s) => s.cards)
            .filter((c) => ids.includes(String(c.node.id)));
          const {
            computeCubeCanvasLayout,
          }: typeof import('../../../frontend/comfyui/ui/surface/CubeCanvasLayout.js') =
            await import(base + 'CubeCanvasLayout.js');
          const {
            readCubeFaceCardState,
          }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceCardStateService.js') =
            await import(base + 'CubeFaceCardStateService.js');
          const layout = computeCubeCanvasLayout(cube, readCubeFaceCardState(cube), 30);
          const single = layout.cards.find((c) => String(c.node.id) === ids[0])?.rect.width ?? 0;
          const planned = cards.map((c) => ({
            node: ids.indexOf(String(c.node.id)),
            role: cubeFacePromptRole(c.node),
            span: c.columnSpan,
            visible: c.visible,
          }));
          const rendered = cards.map((c) => {
            const e = document.querySelector<HTMLElement>('[data-masonry-card="' + c.id + '"]'),
              rect = e?.getBoundingClientRect();
            return {
              span: vue
                ? (e?.dataset.cubeColumnSpan ??
                  e?.querySelector<HTMLElement>('[data-cube-column-span]')?.dataset
                    .cubeColumnSpan ??
                  null)
                : String(
                    Math.round(
                      (layout.cards.find((k) => String(k.node.id) === String(c.node.id))?.rect
                        .width ?? 0) / single,
                    ),
                  ),
              top: rect?.top ?? null,
              width: rect?.width ?? null,
            };
          });
          return {
            cells: [
              ...document.querySelectorAll<HTMLElement>(
                '[data-masonry-card],[data-cube-column-span]',
              ),
            ].map((e) => Object.fromEntries(Object.entries(e.dataset))),
            planned,
            rendered,
            widgets: g._nodes.map((n) => n.widgets?.map((w) => [w.name, w.type])),
          };
        },
        { ids, vue },
      );
      rows.push({ vue, ...state });
      if (vue) await command(page, 'SugarCubes.ToggleMasonry');
    }
    const got = rows.map((row) => ({
      plan: row.planned.map((c) => [c.node, c.role, c.span]),
      spans: row.rendered.map((c) => c.span),
    }));
    await observeInstalledBehavior(info, rows, got);
    expect(got).toEqual(
      [true, false].map(() => ({
        plan: [
          [2, 'positive', 2],
          [1, 'negative', 2],
          [0, null, 1],
        ],
        spans: ['2', '2', '1'],
      })),
    );
  },
);
test('optional native face cards retain the same reveal targets through authored titles and both fallbacks', async ({
  loaded: page,
}, info) => {
  const es = await mountedNativeCards(page, { types: ['EmptyImage', 'EmptyLatentImage'] });
  const seen = await es.evaluate(async (es) => {
    const [first, second] = es;
    const graph = first!.graph as unknown as Graph;
    const nodes = [first!.node, second!.node];
    nodes.forEach((n, i) => {
      n.title = i ? 'East card' : 'West card';
      Reflect.set(n, 'mode', 4);
    });
    const base = '/extensions/SugarCubes/comfyui/ui/surface/';
    const {
      resolveCubeFaceCardPresentation,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceCardPolicy.js') = await import(
      base + 'CubeFaceCardPolicy.js'
    );
    const {
      CubeFaceCardStateService,
      readCubeFaceCardState,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceCardStateService.js') =
      await import(base + 'CubeFaceCardStateService.js');
    const {
      CubeNodeCatalog,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/CubeNodeCatalog.js') = await import(
      base + '../cube/node/CubeNodeCatalog.js'
    );
    const { app } = await import('/scripts/app.js');
    const {
      createComfyCubeHistoryAdapter,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeHistoryAdapter.js') = await import(
      base + '../cube/ComfyCubeHistoryAdapter.js'
    );
    const history = createComfyCubeHistoryAdapter({
      graph,
      canvas: (app as unknown as { canvas: Record<string, unknown> }).canvas,
    });
    const state = new CubeFaceCardStateService({ nodes: new CubeNodeCatalog(), history });
    const affordance = base + '../affordance/';
    const {
      ComfyCubeCardVisibilityToolboxPresenter,
    }: typeof import('../../../frontend/comfyui/ui/affordance/ComfyCubeCardVisibilityToolboxPresenter.js') =
      await import(affordance + 'ComfyCubeCardVisibilityToolboxPresenter.js');
    const {
      ComfyToolboxTooltipPresenter,
    }: typeof import('../../../frontend/comfyui/ui/affordance/ComfyToolboxTooltipPresenter.js') =
      await import(affordance + 'ComfyToolboxTooltipPresenter.js');
    const {
      ComfyToolboxCheckMenuPresenter,
    }: typeof import('../../../frontend/comfyui/ui/affordance/ComfyToolboxCheckMenuPresenter.js') =
      await import(affordance + 'ComfyToolboxCheckMenuPresenter.js');
    const menu = new ComfyToolboxCheckMenuPresenter({
      document,
      featureMenuAttribute: 'data-compat-reveal-menu',
      featureItemAttribute: 'data-compat-reveal-row',
    });
    const presenter = new ComfyCubeCardVisibilityToolboxPresenter({
      document,
      owner: state,
      tooltip: new ComfyToolboxTooltipPresenter(document),
      menu,
    });
    const anchor = document.createElement('button');
    first!.root().append(anchor);
    presenter.present(anchor, graph);
    (anchor.nextElementSibling as HTMLElement).click();
    const labels = () => {
      presenter.present(anchor, graph);
      const choices = state.list(graph),
        face = resolveCubeFaceCardPresentation(nodes, readCubeFaceCardState(graph), graph);
      return {
        visibleMenu: [...document.querySelectorAll('[data-compat-reveal-row]')].map((el) =>
          el.textContent?.trim(),
        ),
        menu: choices
          .filter((c) => nodes.some((n) => String(n.id) === c.id))
          .map((c) => [c.id, c.label, c.revealed]),
        face: face.cards.map((c) => [c.id, c.label, c.visible]),
      };
    };
    window.dispatchEvent(new CustomEvent('compatibility-native-reveal-title', { detail: nodes }));
    const before = labels();
    first!.node.title = '';
    const type = labels();
    const nativeType = first!.node.type;
    Reflect.set(first!.node, 'type', '');
    const numbered = labels();
    Array.from(document.querySelectorAll<HTMLElement>('[data-compat-reveal-row]'))
      .find((el) => el.textContent?.trim() === 'Node 1')
      ?.click();
    const shown = labels();
    Reflect.set(first!.node, 'type', nativeType);
    return { ids: nodes.map((n) => String(n.id)), before, type, numbered, shown };
  });
  const simplify = (row: typeof seen.before) => ({
    menu: row.menu.map((r) => r.slice(1)),
    face: row.face.map((r) => r.slice(1)),
    visibleMenu: row.visibleMenu,
  });
  const got = [seen.before, seen.type, seen.numbered, seen.shown].map(simplify);
  const expected = (west: string, shown = false) => ({
    menu: [
      [west, shown],
      ['East card', false],
    ],
    face: [
      [west, shown],
      ['East card', false],
    ],
    visibleMenu: [west, 'East card'],
  });
  await observeInstalledBehavior(info, seen, got);
  expect(got).toEqual([
    expected('West card'),
    expected('EmptyImage'),
    expected('Node 1'),
    expected('Node 1', true),
  ]);
});
