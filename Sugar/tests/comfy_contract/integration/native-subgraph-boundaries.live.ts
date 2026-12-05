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

/** Compare native graph membership, wires and definitions across guarded structural operations. */
import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

interface Node {
  id: string | number;
  type: string;
  title: string;
  pos: number[];
  connect(from: number, target: Node, to: number): unknown;
}
interface Definition {
  id: string;
  name: string;
  _nodes: Node[];
  asSerialisable(): Record<string, unknown>;
  serialize(): Record<string, unknown>;
}
interface Graph {
  _nodes: Node[];
  asSerialisable(): {
    links?: {
      origin_id: string | number;
      origin_slot: number;
      target_id: string | number;
      target_slot: number;
    }[];
  };
  subgraphs: Map<string, Definition>;
  add(node: Node): void;
  getNodeById(id: string | number): Node;
  convertToSubgraph(selected: Set<Node>): { node: Node; subgraph: Definition } | null;
  unpackSubgraph(node: Node): unknown;
  serialize(): unknown;
}

async function prepare(page: Page) {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const graph = app.graph as unknown as Graph;
    const src = window.LiteGraph?.createNode('EmptyImage') as unknown as Node;
    const sink = window.LiteGraph?.createNode('PreviewImage') as unknown as Node;
    src.title = 'Ordinary source';
    sink.title = 'Ordinary sink';
    src.pos = [460, 140];
    sink.pos = [820, 140];
    graph.add(src);
    graph.add(sink);
    src.connect(0, sink, 0);
  });
}
async function structure(page: Page, operation: 'convert' | 'unpack') {
  return page.evaluate(async (operation) => {
    const { app } = await import('/scripts/app.js');
    const graph = app.graph as unknown as Graph;
    const cube = graph._nodes.find((n) => n.title === 'Swatch')!,
      source = graph._nodes.find((n) => n.title === 'Ordinary source')!;
    function snapshot() {
      return {
        nodes: graph._nodes.map((n) => ({ id: n.id, title: n.title, type: n.type })),
        definitions: [...graph.subgraphs].map(([id, def]) => ({
          id,
          name: def.name,
          children: def._nodes.map((n) => n.title),
        })),
        wires: (graph.asSerialisable().links ?? []).map((l) => [
          graph.getNodeById(l.origin_id).title,
          l.origin_slot,
          graph.getNodeById(l.target_id).title,
          l.target_slot,
        ]),
      };
    }
    const before = snapshot();
    if (operation === 'convert') graph.convertToSubgraph(new Set([cube, source]));
    else graph.unpackSubgraph(cube);
    const afterRejected = snapshot();
    const converted = graph.convertToSubgraph(new Set([source]));
    const packed = snapshot();
    if (operation === 'unpack' && converted) graph.unpackSubgraph(converted.node);
    return { before, afterRejected, packed, after: snapshot(), ordinaryId: converted?.subgraph.id };
  }, operation);
}

for (const operation of ['convert', 'unpack'] as const) {
  const contract = 'guard-native-' + operation;
  test(
    'native ' +
      operation +
      ' protects existing Cubes and preserves ordinary wired subgraph operations',
    async ({ loaded: page }, info) => {
      await prepare(page);
      const result = await structure(page, operation);
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify(result),
      });
      const { before, afterRejected, packed, ordinaryId, after } = result;
      expect
        .soft(
          afterRejected,
          contract +
            ': rejecting the Cube operand leaves every native node, definition and wire unchanged',
        )
        .toEqual(before);
      expect
        .soft(
          packed.nodes.map((n) => n.title),
          contract + ': ordinary native conversion replaces exactly the selected source',
        )
        .toEqual(['Swatch', 'Ordinary sink', 'New Subgraph']);
      expect
        .soft(
          packed.definitions.find((d) => d.id === ordinaryId)?.children,
          contract + ': the new definition owns the original source',
        )
        .toEqual(['Ordinary source']);
      expect
        .soft(
          packed.wires,
          contract + ': ordinary conversion reconnects the original external sink',
        )
        .toEqual([['New Subgraph', 0, 'Ordinary sink', 0]]);
      if (operation === 'unpack') {
        expect
          .soft(
            after.nodes.map((n) => n.title).sort(),
            contract + ': native unpack restores the ordinary source beside the original Cube',
          )
          .toEqual(['Ordinary sink', 'Ordinary source', 'Swatch']);
        expect
          .soft(
            after.definitions,
            contract + ': native unpack retires only the ordinary definition',
          )
          .toEqual(before.definitions);
        expect
          .soft(
            after.wires,
            contract + ': native unpack restores the original source and sink slots',
          )
          .toEqual(before.wires);
      }
      await info.attach('measured-host-outcome', {
        contentType: 'application/json',
        body: JSON.stringify({
          rejectionPreserved: JSON.stringify(before) === JSON.stringify(afterRejected),
          packed: packed.nodes.map((n) => n.title),
          wires: after.wires,
          definitions: after.definitions.map((d) => d.name),
        }),
      });
    },
  );
}

test('portable nested definitions retain their exact contents and receiver with both wrapped native serializers', async ({
  loaded: page,
}, info) => {
  await prepare(page);
  const result = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const graph = app.graph as unknown as Graph;
    const src = graph._nodes.find((n) => n.title === 'Ordinary source')!;
    const real = graph.convertToSubgraph(new Set([src]))?.subgraph;
    if (!real) throw new Error('The real host did not create an ordinary nested definition.');
    const url = '/extensions/SugarCubes/comfyui/ui/graph/WorkflowPayloadBuilder.js';
    const {
      normalizeSubgraphEntry,
    }: typeof import('../../../frontend/comfyui/ui/graph/WorkflowPayloadBuilder.js') = await import(
      url
    );
    const serializeNative =
      typeof real.asSerialisable === 'function' ? real.asSerialisable : real.serialize;
    const authored = serializeNative.call(real);
    const expected = normalizeSubgraphEntry(authored, real.id);
    const samples = (['asSerialisable', 'serialize'] as const).map((method) => {
      let receiver = false;
      const wrapper = {
        graph: {
          [method](this: object) {
            receiver = this === wrapper.graph;
            // Supply the same installed definition through historical and current wrapper signatures.
            return serializeNative.call(real);
          },
        },
      };
      const value = normalizeSubgraphEntry(wrapper, real.id);
      return { method, receiver, value };
    });
    return {
      expected,
      samples,
      nativeMethod: serializeNative === real.asSerialisable ? 'asSerialisable' : 'serialize',
    };
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(result),
  });
  expect(
    result.expected,
    'S65: the source native definition contains the independently named image producer',
  ).toMatchObject({
    name: 'New Subgraph',
    nodes: expect.arrayContaining([
      expect.objectContaining({ title: 'Ordinary source', type: 'EmptyImage' }),
    ]),
  });
  for (const row of result.samples) {
    expect
      .soft(row.receiver, 'S65: ' + row.method + ' receives its own wrapped native graph')
      .toBe(true);
    expect
      .soft(
        row.value,
        'S65: ' + row.method + ' preserves the whole nested definition, sockets and node data',
      )
      .toEqual(result.expected);
  }
  await info.attach('measured-host-outcome', {
    contentType: 'application/json',
    body: JSON.stringify(
      result.samples.map((r) => ({
        method: r.method,
        receiver: r.receiver,
        content: JSON.stringify(r.value) === JSON.stringify(result.expected),
      })),
    ),
  });
});

async function projectOrdinarySubgraph(page: Page) {
  await prepare(page);
  return page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const graph = app.graph as unknown as Graph;
    const source = graph._nodes.find((n) => n.title === 'Ordinary source')!;
    const converted = graph.convertToSubgraph(new Set([source]));
    if (!converted) throw new Error('The native canvas did not create the ordinary subgraph card.');
    const url = '/extensions/SugarCubes/comfyui/ui/surface/CubeSurfaceRendererLifecycle.js';
    const {
      CubeSurfaceRendererLifecycle,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeSurfaceRendererLifecycle.js') =
      await import(url);
    const lifecycle = new CubeSurfaceRendererLifecycle({ document, logger: console });
    const renderer = await lifecycle.getRenderer();
    const target = document.createElement('section');
    target.setAttribute('aria-label', 'Compatibility projected native subgraph');
    document.body.append(target);
    const mount = renderer.mount(
      target,
      converted.node as unknown as import('../../../frontend/comfyui/ui/types/graph.js').ComfyNode,
    );
    return {
      id: String(converted.node.id),
      dispose() {
        if (target.isConnected) {
          mount.unmount();
          lifecycle.dispose();
          target.remove();
        }
      },
    };
  });
}

for (const feature of ['resize handles', 'workflow glyph'] as const) {
  test(
    'projected native subgraph ' +
      feature +
      (feature === 'resize handles' ? ' are' : ' is') +
      ' suppressed while the ordinary card retains its controls',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      const key = feature === 'resize handles' ? 'S132' : 'S134';
      const mounting = await projectOrdinarySubgraph(page).catch(async (error: unknown) => {
        const observed = error instanceof Error ? error.message : String(error);
        await info.attach('measured-host-state', {
          contentType: 'application/json',
          body: JSON.stringify({
            unreachedBehaviors: [key],
            stage: 'mount the installed native Vue subgraph renderer',
            observed,
          }),
        });
        throw new Error(
          key +
            ': the projected native subgraph did not mount. The presentation assertion was unreached. ' +
            observed,
        );
      });
      try {
        const id = await mounting.evaluate((m) => m.id);
        const original = page.locator(
          '[data-node-id="' + id + '"]:not([data-cube-face-presentation])',
        );
        const projected = page
          .getByRole('region', { name: 'Compatibility projected native subgraph' })
          .locator('[data-cube-face-presentation]');
        await expect(original).toBeAttached();
        await expect(projected).toBeAttached();
        const selector =
          feature === 'resize handles'
            ? '[aria-label^="Resize from "]'
            : '[data-testid="subgraph-enter-button"] i';
        const read = async (root: typeof original) =>
          root.locator(selector).evaluateAll((els) =>
            els.map((el) => {
              const node = el as HTMLElement,
                box = node.getBoundingClientRect();
              return {
                label: node.getAttribute('aria-label'),
                hidden: node.hidden,
                display: getComputedStyle(node).display,
                drawn: box.width > 0 && box.height > 0,
              };
            }),
          );
        const before = await read(original),
          embedded = await read(projected);
        await info.attach('measured-host-state', {
          contentType: 'application/json',
          body: JSON.stringify({ feature, before, embedded }),
        });

        const count = feature === 'resize handles' ? 4 : 1;
        expect
          .soft(before, key + ': the ordinary subgraph keeps all of its native controls')
          .toHaveLength(count);
        expect
          .soft(
            before.every((x) => x.drawn && !x.hidden && x.display !== 'none'),
            key + ': the ordinary controls are visible',
          )
          .toBe(true);
        expect
          .soft(
            embedded.map((x) => x.label),
            key + ': the projection renders the corresponding native components',
          )
          .toEqual(before.map((x) => x.label));
        expect
          .soft(
            embedded.filter((x) => x.hidden && x.display === 'none' && !x.drawn),
            key + ': each projected control is suppressed on the native element',
          )
          .toHaveLength(count);
        await mounting.evaluate((m) => m.dispose());
        await expect(projected).toHaveCount(0);
        expect
          .soft(
            await read(original),
            key + ': unmounting leaves the original node controls unchanged',
          )
          .toEqual(before);
      } finally {
        await mounting.evaluate((m) => m.dispose());
        await mounting.dispose();
      }
    },
  );
}
