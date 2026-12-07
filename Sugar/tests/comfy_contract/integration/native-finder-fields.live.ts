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
import { mountedNativeCards } from '../support/InstalledVueCard.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import { waitForWorkflowRestore, setting, command } from '../support/NativeWorkflow.js';
import type { ComfyGraph, ComfyApplication } from '../../../frontend/comfyui/ui/types/graph.js';

async function searchFields(page: Page) {
  const cards = await mountedNativeCards(page, {
    types: ['PrimitiveStringMultiline', 'PrimitiveString'],
  });
  const scene = await cards.evaluateHandle(async (entries) => {
    const { app } = await import('/scripts/app.js');
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const {
      projectWorkflowMasonry,
    }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js') =
      await import(base + 'surface/masonry/WorkflowMasonryProjection.js');
    const {
      MasonrySearchHost,
    }: typeof import('../../../frontend/comfyui/ui/search/infrastructure/MasonrySearchHost.js') =
      await import(base + 'search/infrastructure/MasonrySearchHost.js');
    const {
      MasonrySearchCorpus,
    }: typeof import('../../../frontend/comfyui/ui/search/infrastructure/MasonrySearchCorpus.js') =
      await import(base + 'search/infrastructure/MasonrySearchCorpus.js');
    const frame = document.createElement('section');
    frame.dataset.compatibilityFinder = '';
    Object.assign(frame.style, {
      position: 'fixed',
      inset: '60px 8% 8%',
      zIndex: '110',
      background: '#444',
    });
    document.body.append(frame);
    const element = document.createElement('div');
    element.className = 'sugarcubes-workflow-masonry';
    frame.append(element);
    const graph = entries[0]!.graph as unknown as ComfyGraph;
    const sections = projectWorkflowMasonry(graph, []),
      cells = new Map<string, HTMLElement>();
    for (const entry of entries) {
      const card = sections.flatMap((s) => s.cards).find((c) => c.node === entry.node)!;
      entry.target.dataset.masonryCard = card.id;
      element.append(entry.target);
      cells.set(card.id, entry.target);
    }
    const errors: string[] = [];
    const finder = new MasonrySearchHost({
      app: app as unknown as ComfyApplication,
      document,
      getGraph: () => graph,
      reportError: (e) => errors.push(String(e)),
    });
    const view = { element, sections, cards: () => cells, setSearchCards: () => {} };
    finder.setup();
    finder.ready(view);
    const corpus = () => new MasonrySearchCorpus(sections, cells);
    return {
      fields: () =>
        [...corpus().fields.values()].map((f) => ({
          id: f.id,
          node: f.node,
          tag: f.control?.tagName ?? null,
          type: f.control?.getAttribute('type'),
          painter: !!f.painter,
        })),
      read: () => corpus().read(),
      ids: [...cells.keys()],
      errors,
      finish: () => finder.dispose(),
    };
  });
  const frame = page.locator('[data-compatibility-finder]'),
    fields = frame.locator('[data-masonry-card]');
  const control = (i: number) =>
    fields
      .nth(i)
      .locator(
        'textarea,input[type=text]:not([role=combobox]),input:not([type]):not([role=combobox])',
      )
      .first();
  const change = async (i: number, text: string) => {
    const edit = control(i);
    await edit.fill(text);
    await edit.evaluate((e) => {
      e.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const finder = frame.getByLabel('Find in masonry'),
    status = finder.getByRole('status');
  const open = async () => {
    await page.keyboard.press('Control+f');
    await finder.waitFor({ state: 'visible' });
  };
  const query = async (text: string) => {
    await finder.getByRole('textbox', { name: 'Search masonry' }).fill(text);
  };
  const result = async () => ({
    status: await status.innerText(),
    matched: await fields.evaluateAll((es) =>
      es
        .filter((e) => e.querySelector('[data-sc-search=current]'))
        .map((e) => e.getAttribute('data-masonry-card')),
    ),
  });
  return { scene, frame, fields, control, change, open, query, result, status };
}

test(
  'masonry finder selects distinct text in the installed native textarea and single-line field and excludes combo search',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, change, open, query, result, status, control } = await searchFields(page);
    await change(0, 'Polar aurora');
    await change(1, 'Indigo comet');
    await open();
    const records = [];
    const ids = await scene.evaluate((s) => s.ids);
    for (const [i, term] of ['aurora', 'comet'].entries()) {
      await query(term);
      await expect
        .poll(() => status.innerText())
        .toBe('1 of 1 matches')
        .catch(() => {});
      // The finder applies a query on the next frame, and the status reads the same for the
      // previous query's single match: the match itself says the new query has been applied.
      await expect
        .poll(async () => (await result()).matched)
        .toEqual([ids[i]])
        .catch(() => {});
      const found = await result();
      const selected = await control(i).evaluate((e) => {
        const x = e as HTMLInputElement | HTMLTextAreaElement;
        return {
          value: x.value,
          portion: x.value.slice(x.selectionStart ?? 0, x.selectionEnd ?? 0),
          tag: x.tagName,
        };
      });
      records.push({ found, selected });
    }
    const input = (await control(1).elementHandle())!;
    const originalRole = await input.getAttribute('role');
    await input.evaluate((e) => e.setAttribute('role', 'combobox'));
    const comboControl = await scene.evaluate(
      (s) => s.fields().find((f) => f.node === s.ids[1])?.tag ?? null,
    );
    await input.evaluate((e, role) => {
      if (role === null) e.removeAttribute('role');
      else e.setAttribute('role', role);
    }, originalRole);
    const state = await scene.evaluate((s) => ({
      ids: s.ids,
      fields: s.fields(),
      corpus: s.read(),
      errors: s.errors,
    }));
    const outcome = {
      controls: records.map((r) => r.selected.tag),
      counts: records.map((r) => r.found.status),
      selected: records.map((r) => r.selected.portion),
      owners: records.map((r, i) => r.found.matched.includes(state.ids[i]!)),
      combo: comboControl,
    };
    await observeInstalledBehavior(info, { state, records }, outcome);
    expect(
      outcome,
      'Each query has one match on its own native card and selects exactly its native character range',
    ).toEqual({
      controls: ['TEXTAREA', 'INPUT'],
      counts: ['1 of 1 matches', '1 of 1 matches'],
      selected: ['aurora', 'comet'],
      owners: [true, true],
      combo: null,
    });
  },
);
test(
  'editing an installed masonry row refreshes an already open finder without changing the query',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, change, open, query, result, status } = await searchFields(page);
    await change(0, 'winter');
    await change(1, 'summer');
    await open();
    await query('solstice');
    const read = async (count: string) => {
      await expect
        .poll(() => status.innerText())
        .toBe(count)
        .catch(() => {});
      return result();
    };
    const before = await read('No text matches');
    await change(1, 'summer solstice');
    const added = await read('1 of 1 matches');
    await change(1, 'summer sky');
    const removed = await read('No text matches');
    const state = await scene.evaluate((s) => ({
      ids: s.ids,
      fields: s.fields(),
      corpus: s.read(),
      errors: s.errors,
    }));
    const outcome = {
      counts: [before, added, removed].map((x) => x.status),
      owners: [before, added, removed].map((x) => x.matched),
      input: state.ids[1],
    };
    const expected = {
      counts: ['No text matches', '1 of 1 matches', 'No text matches'],
      owners: [[], [state.ids[1]], []],
      input: state.ids[1],
    };
    await observeInstalledBehavior(info, { state, before, added, removed }, outcome);
    expect(
      outcome,
      'Keeping solstice in the finder, editing the second card adds its sole match and removing the word clears it',
    ).toEqual(expected);
  },
);

test(
  'finder queries and native text matches return independently across two open workflows and a nested graph',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await command(page, 'Comfy.NewBlankWorkflow');
    const scene = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const base = '/extensions/SugarCubes/comfyui/ui/';
      const {
        MasonrySearchHost,
      }: typeof import('../../../frontend/comfyui/ui/search/infrastructure/MasonrySearchHost.js') =
        await import(base + 'search/infrastructure/MasonrySearchHost.js');
      const {
        projectWorkflowMasonry,
      }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js') =
        await import(base + 'surface/masonry/WorkflowMasonryProjection.js');
      interface Node {
        id: string | number;
        title: string;
        type: string;
        pos: number[];
        widgets: { value: unknown }[];
        subgraph?: Graph;
      }
      interface Graph {
        id: string;
        _nodes: Node[];
        add(n: Node): void;
        convertToSubgraph(x: Set<Node>): unknown;
      }
      const h = app as unknown as {
        graph: Graph;
        canvas: {
          graph: Graph;
          setGraph(g: Graph): void;
          openSubgraph(g: Graph, fromNode: object): void;
          centerOnNode(n: Node): void;
        };
        extensionManager: {
          workflow: { activeWorkflow: { path: string; changeTracker: { checkState(): void } } };
        };
      };
      const graph = () => h.canvas.graph;
      const finder = new MasonrySearchHost({
        app: app as unknown as ComfyApplication,
        document,
        getGraph: () => graph() as unknown as ComfyGraph,
        reportError: (e) => errors.push(String(e)),
      });
      const errors: string[] = [];
      finder.setup();
      const add = (value: string, x: number) => {
        const n = window.LiteGraph!.createNode('PrimitiveString') as unknown as Node;
        n.pos = [x, 160];
        h.graph.add(n);
        n.widgets[0]!.value = value;
        n.title = 'Scope text';
        return n;
      };
      const createA = () => {
        const outer = add('amber atlas', 125),
          inner = add('violet garden', 650);
        h.graph.convertToSubgraph(new Set([inner]));
        h.canvas.centerOnNode(outer);
        h.extensionManager.workflow.activeWorkflow.changeTracker.checkState();
      };
      const createB = () => {
        const n = add('silver moon', 180);
        h.canvas.centerOnNode(n);
        h.extensionManager.workflow.activeWorkflow.changeTracker.checkState();
      };
      const show = async () => {
        const g = graph();
        const n = g._nodes.find((n) => n.type === 'PrimitiveString');
        if (!n) throw Error('No native text field in active graph ' + g.id);
        h.canvas.centerOnNode(n);
        let cell: HTMLElement | null = null;
        // A busy host mounts the card late; the scenario's own hang guard ends a mount that never comes.
        while (!cell?.querySelector('[data-testid=node-widget]')) {
          await new Promise((r) => requestAnimationFrame(r));
          cell = document.querySelector<HTMLElement>('.lg-node[data-node-id="' + n.id + '"]');
        }
        const sections = projectWorkflowMasonry(g as unknown as ComfyGraph, []),
          card = sections.flatMap((s) => s.cards).find((c) => String(c.node.id) === String(n.id))!;
        cell.dataset.masonryCard = card.id;
        const parent = cell.parentElement!;
        window.dispatchEvent(new CustomEvent('compatibility-finder-bind', { detail: g }));
        try {
          finder.ready({
            element: parent,
            sections,
            cards: () => new Map([[card.id, cell!]]),
            setSearchCards: () => {},
          });
        } finally {
          window.dispatchEvent(new CustomEvent('compatibility-finder-bound', { detail: g }));
        }
        return {
          graph: g.id,
          workflow: h.extensionManager.workflow.activeWorkflow.path,
          value: n.widgets[0]?.value,
          id: n.id,
        };
      };
      return {
        createA,
        createB,
        show,
        release: () => finder.release(),
        enter: () => {
          const owner = h.graph._nodes.find((n) => n.subgraph)!;
          h.canvas.openSubgraph(owner.subgraph!, owner);
        },
        exit: () => h.canvas.setGraph(h.graph),
        errors,
      };
    });
    await scene.evaluate((s) => s.createA());
    const field = page
        .getByRole('textbox', { name: 'Search masonry' })
        .filter({ visible: true })
        .last(),
      status = page
        .getByLabel('Find in masonry')
        .filter({ visible: true })
        .last()
        .getByRole('status');
    const record = async (word: string | null) => {
      const native = await scene.evaluate((s) => s.show());
      await page.keyboard.press('Control+f');
      await field.waitFor({ state: 'visible' });
      if (word !== null) await field.fill(word);
      await expect
        .poll(() => status.innerText())
        .toBe('1 of 1 matches')
        .catch(() => {});
      const state = { native, query: await field.inputValue(), matches: await status.innerText() };
      await scene.evaluate((s) => s.release());
      return state;
    };
    const a = await record('amber');
    await scene.evaluate((s) => s.enter());
    const nested = await record('violet');
    await scene.evaluate((s) => s.exit());
    const parent = await record(null);
    await command(page, 'Comfy.NewBlankWorkflow');
    await scene.evaluate((s) => s.createB());
    const b = await record('silver');
    await command(page, 'Workspace.PreviousOpenedWorkflow');
    const again = await record(null);
    await scene.evaluate((s) => s.enter());
    const inner = await record(null);
    await scene.evaluate((s) => s.exit());
    await command(page, 'Workspace.NextOpenedWorkflow');
    const last = await record(null);
    const states = [a, nested, parent, b, again, inner, last];
    const outcome = {
      queries: states.map((s) => s.query),
      matched: states.map((s) => s.matches),
      workflows:
        a.native.workflow !== b.native.workflow &&
        a.native.workflow === again.native.workflow &&
        b.native.workflow === last.native.workflow,
      graphs: a.native.graph !== nested.native.graph && nested.native.graph === inner.native.graph,
    };
    await observeInstalledBehavior(
      info,
      { states, errors: await scene.evaluate((s) => s.errors) },
      outcome,
    );
    expect(
      outcome,
      'The reopened workflow, adjacent tab and nested native subgraph each restore exactly their own search text and one matching native card',
    ).toEqual({
      queries: ['amber', 'violet', 'amber', 'silver', 'amber', 'violet', 'silver'],
      matched: Array(7).fill('1 of 1 matches'),
      workflows: true,
      graphs: true,
    });
  },
);
