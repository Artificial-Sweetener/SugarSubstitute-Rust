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
import { waitForWorkflowRestore, importIntoBlank } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode, ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
interface Node extends ComfyNode {
  id: string;
  pos: [number, number];
  subgraph: Graph;
  connect(out: number, to: Node, input: number): unknown;
  inputs: { name: string; type: string; link: string | number | null }[];
}
interface Graph extends ComfyGraph {
  removeLink(id: string | number): void;
  _nodes: Node[];
  links: Map<
    string | number,
    {
      origin_id: string | number;
      origin_slot: number;
      target_id: string | number;
      target_slot: number;
    }
  >;
  serialize(): unknown;
  add(n: Node): void;
}
interface Canvas {
  canvas: HTMLCanvasElement;
  ds: { scale: number; offset: number[]; convertOffsetToCanvas(p: number[]): number[] };
  draw(front: boolean, back: boolean): void;
  linkRenderer?: { pathRenderer?: { drawLink(...args: unknown[]): unknown } };
}
interface Host {
  canvas: Canvas;
  graph: Graph;
  loadGraphData(data: unknown): Promise<void>;
}
async function twoCubes(page: Page, name = 'Invert') {
  await waitForWorkflowRestore(page);
  const cube = 'use "Artificial-Sweetener/Base-Cubes/' + name + '.cube" as ';
  await importIntoBlank(page, cube + 'West\n' + cube + 'East');
  const ids = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js'),
      h = app as unknown as Host;
    const pair = h.graph._nodes.filter((n) => n.subgraph);
    pair.forEach((n, i) => (n.pos = [85 + i * 520, 170]));
    h.canvas.ds.scale = 0.85;
    h.canvas.ds.offset = [25, 35];
    h.canvas.draw(true, true);
    return pair.map((n) => String(n.id));
  });
  const cards = ids.map((id) => page.locator('.lg-node[data-node-id="' + id + '"]'));
  for (const card of cards) {
    await card.first().waitFor({ state: 'attached' });
    // SugarCubes presents a Cube's face and sockets when it mounts on the card, a frame or more
    // after Comfy attaches the card.
    await card.locator('[data-sugarcube-face-host]').first().waitFor({ state: 'attached' });
  }
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  );
  return { ids, cards };
}
test('renaming a native Cube socket reconciles its displayed type without renaming the adjacent boundary', async ({
  loaded: page,
}, info) => {
  const { ids } = await twoCubes(page);
  const seen = await page.evaluate(async (ids) => {
    const { app } = await import('/scripts/app.js'),
      h = app as unknown as Host;
    const uri = '/extensions/SugarCubes/comfyui/ui/surface/ComfyVueCubeBoundaryHost.js';
    const {
      ComfyVueCubeBoundaryHost,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueCubeBoundaryHost.js') =
      await import(uri);
    const nodes = ids.map((id) => h.graph._nodes.find((n) => String(n.id) === id)!);
    const roots = ids.map(
      (id) => document.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!,
    );
    const bodies = roots.map(
      (r) =>
        r.querySelector<HTMLElement>('[data-sugarcube-cube-body]') ??
        r
          .querySelector<HTMLElement>('.lg-slot--input')
          ?.closest<HTMLElement>('.flex-1.flex-col.gap-1') ??
        r,
    );
    const labels = roots.map((r) =>
      r.querySelector<HTMLElement>(
        '.lg-slot--input :is(.text-node-component-slot-text, .editable-text > :not(input), [data-part="slot-label"]:not(input))',
      ),
    );
    const read = () => labels.map((el) => el?.textContent ?? null);
    const node = nodes[0]!,
      socket = node.inputs[0]!,
      original = { name: socket.name, type: socket.type };
    window.dispatchEvent(
      new CustomEvent('compatibility-slot-label', { detail: labels[0] ?? null }),
    );
    const owner = new ComfyVueCubeBoundaryHost({ node, body: bodies[0]!, titleHeight: 30 });
    const before = read();
    socket.name = 'Matte inlet';
    socket.type = 'MASK';
    owner.reconcile();
    const changed = read(),
      meta = [socket.name, socket.type];
    Object.assign(socket, original);
    owner.reconcile();
    const restored = read();
    owner.dispose();
    return { before, changed, restored, meta, original, bodies: bodies.map((b) => b.className) };
  }, ids);
  const got = {
    before: seen.before,
    changed: seen.changed,
    restored: seen.restored,
    meta: seen.meta,
  };
  await observeInstalledBehavior(info, seen, got);
  expect(got).toEqual({
    before: ['IMAGE', 'IMAGE'],
    changed: ['MASK', 'IMAGE'],
    restored: ['IMAGE', 'IMAGE'],
    meta: ['Matte inlet', 'MASK'],
  });
});
test(
  'dragging the projected native output socket completes a wire on the receiving Cube and survives remount',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { ids, cards } = await twoCubes(page);
    const initial = await page.evaluate(async (ids) => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host;
      const pair = ids.map((id) => h.graph._nodes.find((n) => String(n.id) === id)!);
      pair.forEach((n, i) => (n.pos = [80 + 1350 * i, 170]));
      h.canvas.ds.scale = 0.62;
      h.canvas.ds.offset = [15, 35];
      h.canvas.draw(true, true);
      for (const id of [...h.graph.links.keys()]) h.graph.removeLink?.(id);
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      return h.graph.links.size;
    }, ids);
    const dots = [
      cards[0]!.locator('.lg-slot--output [data-testid=slot-dot]').first(),
      cards[1]!.locator('.lg-slot--input [data-testid=slot-dot]').first(),
    ];
    const spots = await Promise.all(
      dots.map((dot) =>
        dot.evaluate((el) => {
          const r = el.getBoundingClientRect(),
            x = r.x + r.width / 2,
            y = r.y + r.height / 2;
          return {
            x,
            y,
            key: el.getAttribute('data-slot-key'),
            hit: document.elementFromPoint(x, y)?.outerHTML.slice(0, 180),
          };
        }),
      ),
    );
    await dots[0]!.evaluate((el) =>
      window.dispatchEvent(new CustomEvent('compatibility-slot-pointer', { detail: el })),
    );
    const [from, to] = spots;
    await page.mouse.move(from!.x, from!.y);
    await page.mouse.down();
    await page.mouse.move(to!.x, to!.y, { steps: 18 });
    await page.mouse.up();
    const seen = await page.evaluate(async (ids) => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host;
      const wires = () =>
        [...h.graph.links.values()].map((l) => [
          String(l.origin_id) === ids[0],
          l.origin_slot,
          String(l.target_id) === ids[1],
          l.target_slot,
        ]);
      const before = wires();
      const graph = h.graph.serialize();
      await h.loadGraphData(graph);
      return { before, reopened: wires() };
    }, ids);
    await observeInstalledBehavior(info, { ids, spots, initial, ...seen }, { initial, ...seen });
    expect({ initial, ...seen }).toEqual({
      initial: 0,
      before: [[true, 0, true, 0]],
      reopened: [[true, 0, true, 0]],
    });
  },
);
test(
  'the extracted native slot layout sync moves a connected wire with its displayed input socket',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { ids } = await twoCubes(page);
    const seen = await page.evaluate(async (ids) => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as Host,
        c = h.canvas;
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';
      const {
        loadComfyVueRuntime,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js') =
        await import(uri);
      const nodes = ids.map((id) => h.graph._nodes.find((n) => String(n.id) === id)!);
      nodes[0]!.connect(0, nodes[1]!, 0);
      const dot = (i: number, dir: string) =>
        document.querySelector<HTMLElement>(
          '.lg-node[data-node-id="' + ids[i] + '"] .lg-slot--' + dir + ' [data-testid=slot-dot]',
        )!;
      const start = dot(0, 'output'),
        end = dot(1, 'input');
      const host = c.canvas.getBoundingClientRect();
      const center = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      };
      const settle = () =>
        new Promise<void>((r) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => r())),
          ),
        );
      const read = () => {
        const pair: { endpoints: number[][] }[] = [];
        const renderer = c.linkRenderer?.pathRenderer,
          orig = renderer?.drawLink;
        if (renderer && orig) {
          renderer.drawLink = function (...args: unknown[]) {
            const l = args[1] as {
              startPoint?: { x: number; y: number };
              endPoint?: { x: number; y: number };
            };
            if (l.startPoint && l.endPoint) {
              const points = [l.startPoint, l.endPoint].map((p) => {
                const xy = c.ds.convertOffsetToCanvas([p.x, p.y]);
                return [host.x + xy[0]!, host.y + xy[1]!];
              });
              pair.push({ endpoints: points });
            }
            return orig.apply(this, args);
          };
          try {
            c.draw(true, true);
          } finally {
            renderer.drawLink = orig;
          }
        }
        return { sockets: [center(start), center(end)], wire: pair.at(-1)?.endpoints ?? null };
      };
      // A newly connected Cube animates its ports. Establish a stationary native reference before moving the input.
      let previous = center(start),
        steady = 0;
      for (let frame = 0; frame < 50 && steady < 5; frame++) {
        await settle();
        const now = center(start);
        steady = Math.hypot(now[0]! - previous[0]!, now[1]! - previous[1]!) < 0.2 ? steady + 1 : 0;
        previous = now;
      }
      const before = read();
      let error: string | null = null;
      end
        .closest<HTMLElement>('.lg-slot--input')!
        .style.setProperty('transform', 'translateY(64px)', 'important');
      window.dispatchEvent(new CustomEvent('compatibility-slot-sync', { detail: end }));
      let release: (() => void) | undefined;
      try {
        try {
          const rt = await loadComfyVueRuntime(document);
          release = rt.requestSlotLayoutSync.dispose;
          rt.requestSlotLayoutSync();
        } catch (e) {
          error = String(e);
        }
        await settle();
        return { before, after: read(), scale: c.ds.scale, error };
      } finally {
        release?.();
      }
    }, ids);
    const distance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
    const got = {
      runtime: !seen.error,
      moved: distance(seen.before.sockets[1]!, seen.after.sockets[1]!) >= 45,
      anchored: distance(seen.before.sockets[0]!, seen.after.sockets[0]!) < 2,
      wire: seen.after.wire?.map((p, i) => distance(p, seen.after.sockets[i]!) <= 2) ?? null,
    };
    await observeInstalledBehavior(info, seen, got);
    expect(got).toEqual({ runtime: true, moved: true, anchored: true, wire: [true, true] });
  },
);
test('masonry identifies graph and nested cards with matching local identifiers by their actual visual owners', async ({
  loaded: page,
}, info) => {
  const { ids } = await twoCubes(page, 'Compatibility');
  const seen = await page.evaluate(async (ids) => {
    const { app } = await import('/scripts/app.js'),
      h = app as unknown as Host;
    const cubes = ids.map((id) => h.graph._nodes.find((n) => String(n.id) === id)!);
    const add = (graph: Graph) => {
      const n = window.LiteGraph!.createNode('EmptyImage') as unknown as Node;
      Reflect.set(n, 'id', 601);
      n.pos = [80, 80];
      graph.add(n);
      return n;
    };
    const root = add(h.graph);
    for (const c of cubes) add(c.subgraph);
    root.pos = [880, 380];
    h.canvas.draw(true, true);
    for (
      let i = 0;
      i < 24 && document.querySelectorAll('[data-cube-node-id="601"]').length < 2;
      i++
    )
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    const base = '/extensions/SugarCubes/comfyui/ui/surface/masonry/';
    const {
      projectWorkflowMasonry,
    }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js') =
      await import(base + 'WorkflowMasonryProjection.js');
    const {
      workflowMasonryGraphCards,
    }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryGraphGeometry.js') =
      await import(base + 'WorkflowMasonryGraphGeometry.js');
    // A host that stores field values by local identifier has SugarCubes give the second
    // Cube's added node its own; each Cube's added node is read as its graph holds it now.
    const nested = cubes.map((c) => c.subgraph._nodes.findLast((n) => n.type === 'EmptyImage')!);
    const sections = projectWorkflowMasonry(
      h.graph,
      cubes as unknown as Parameters<typeof projectWorkflowMasonry>[1],
    );
    const owner = h.canvas.canvas.parentElement!;
    window.dispatchEvent(
      new CustomEvent('compatibility-masonry-identities', {
        detail: { owner, ids, local: nested[0]!.id },
      }),
    );
    const mapped = workflowMasonryGraphCards(owner, sections);
    const nodes = [root, ...nested];
    const keys = nodes.map((n, i) => (i ? 'cube:' + ids[i - 1] + ':' + n.id : 'root:' + n.id));
    const selected = keys.map((k) => mapped.get(k)),
      matches = selected.map(
        (el, i) =>
          !!el &&
          (i === 0
            ? el.dataset.nodeId === String(root.id)
            : el.dataset.cubeNodeId === String(nodes[i]!.id) &&
              el.parentElement?.closest<HTMLElement>('.lg-node[data-node-id]')?.dataset.nodeId ===
                ids[i - 1]),
      );
    return {
      ids,
      idsByNode: nodes.map((n) => n.id),
      keys,
      keysInPlan: keys.map((k) => sections.some((s) => s.cards.some((c) => c.id === k))),
      matches,
      distinct: new Set(selected.filter(Boolean)).size,
      available: [...mapped.keys()],
    };
  }, ids);
  const got = {
    collision: seen.idsByNode[0] === seen.idsByNode[1],
    planned: seen.keysInPlan,
    owners: seen.matches,
    distinct: seen.distinct,
  };
  await observeInstalledBehavior(info, seen, got);
  // A host that mints identifiers unique across a graph and its subgraphs has no collision to
  // tell apart; the cards are told apart either way.
  expect({ ...got, collision: true }).toEqual({
    collision: true,
    planned: [true, true, true],
    owners: [true, true, true],
    distinct: 3,
  });
});
