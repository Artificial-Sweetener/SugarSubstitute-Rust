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

import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { test, expect } from '../support/LiveComfy.js';
import { mountedNativeCards } from '../support/InstalledVueCard.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

test('adjacent projected native editors retain their own headers and ordered fields after a neighbor remount', async ({
  loaded: page,
}, info) => {
  const handles = await mountedNativeCards(page, { types: ['EmptyLatentImage', 'SaveImage'] });
  const details = await handles.evaluate(async (cards) => {
    const read = () =>
      cards.map((card) => {
        const editor = card.editor();
        return {
          id: card.node.id,
          header: editor?.header?.dataset.testid,
          title: editor?.title,
          ownsTitle: editor?.header?.textContent?.includes(card.node.title),
          type: editor?.nodeType,
          fields: editor?.fields.map((f) => f.name),
        };
      });
    const before = read();
    await cards[1]!.remount();
    return { before, after: read() };
  });
  const summarize = (rows: typeof details.before) =>
    rows.map((r) => ({
      own: r.header === 'node-header-' + r.id,
      title: r.title,
      visibleTitle: r.ownsTitle,
      type: r.type,
      fields: r.fields,
    }));
  const outcome = [summarize(details.before), summarize(details.after)];
  await observeInstalledBehavior(info, details, outcome);
  const expected = [
    {
      own: true,
      title: 'First projected card',
      visibleTitle: true,
      type: 'EmptyLatentImage',
      fields: ['width', 'height', 'batch_size'],
    },
    {
      own: true,
      title: 'Neighbor projected card',
      visibleTitle: true,
      type: 'SaveImage',
      fields: ['filename_prefix'],
    },
  ];
  expect(
    outcome,
    'Each editor resolves its own native header and authored field order before and after remount',
  ).toEqual([expected, expected]);
});

test('projected field writes obey live read-only and disabled HTML inputs independently', async ({
  loaded: page,
}, info) => {
  const handles = await mountedNativeCards(page, { types: ['SaveImage', 'SaveImage'] });
  const details = await handles.evaluate(async (cards) => {
    const [a, b] = cards;
    const entries = [];
    for (const state of ['readOnly', 'disabled'] as const) {
      const left = a!.editor()?.fields.find((f) => f.name === 'filename_prefix');
      const right = b!.editor()?.fields.find((f) => f.name === 'filename_prefix');
      const input = left?.element.querySelector<HTMLInputElement>('input,textarea');
      if (input) {
        input.readOnly = false;
        input.disabled = false;
        input[state] = true;
      }
      const native = () =>
        cards.map((c) => c.node.widgets.find((w) => w.name === 'filename_prefix')?.value);
      const before = native();
      const protectedValue = left?.disabled();
      const neighbor = right?.disabled();
      const protectedWrite = left?.write('blocked-' + state);
      const neighborWrite = right?.write('neighbor-' + state);
      await a!.settle();
      entries.push({
        state,
        input: input?.tagName ?? null,
        protectedValue,
        neighbor,
        protectedWrite,
        neighborWrite,
        before,
        after: native(),
      });
    }
    return entries;
  });
  const outcome = details.map((x) => ({
    state: x.state,
    input: !!x.input,
    protected: x.protectedValue,
    neighbor: x.neighbor,
    protectedWrite: x.protectedWrite,
    neighborWrite: x.neighborWrite,
    preserved: x.after[0] === x.before[0],
    committed: x.after[1] === 'neighbor-' + x.state,
  }));
  await observeInstalledBehavior(info, details, outcome);
  expect(
    outcome,
    'Both native HTML states guard only their owning editor field and leave its neighbor writable',
  ).toEqual(
    ['readOnly', 'disabled'].map((state) => ({
      state,
      input: true,
      protected: true,
      neighbor: false,
      protectedWrite: false,
      neighborWrite: true,
      preserved: true,
      committed: true,
    })),
  );
});

/**
 * Native cards and the choice made on each. No field here is a global override, which would hide it.
 * The checkpoint's own picker keeps its input read-only while it is closed.
 */
const FIELD_CARDS = [
  {
    type: 'ImageScale',
    title: 'Upscale Image',
    choose: { field: 'crop', value: 'center' },
    fields: [
      ['upscale_method', 'combo', false],
      ['width', 'number', false],
      ['height', 'number', false],
      ['crop', 'combo', false],
    ],
  },
  {
    type: 'CheckpointLoaderSimple',
    title: 'Load Checkpoint',
    choose: { field: 'ckpt_name', value: 'compatibility-sd3.safetensors' },
    fields: [['ckpt_name', 'combo', false]],
  },
] as const;

test(
  'every field of a card on the wall reads its owning widget and takes a new choice',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    await page.evaluate(
      async (types) => {
        const { app } = await import('/scripts/app.js');
        interface Node {
          pos: number[];
          subgraph?: { add(node: Node): void };
        }
        const host = app as unknown as {
          graph: { _nodes: Node[] };
          canvas: { emitBeforeChange?(): void; emitAfterChange?(): void };
        };
        const cube = host.graph._nodes.find((node) => node.subgraph)?.subgraph;
        if (!cube) throw new Error('The imported Cube has no native subgraph.');
        host.canvas.emitBeforeChange?.();
        for (const [index, type] of types.entries()) {
          const node = window.LiteGraph!.createNode(type) as unknown as Node;
          node.pos = [410, 220 + 260 * index];
          cube.add(node);
        }
        host.canvas.emitAfterChange?.();
      },
      FIELD_CARDS.map((card) => card.type),
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const details = [],
      outcome = [];
    for (const { type, title, choose, fields } of FIELD_CARDS) {
      const card = page
        .locator('.sugarcubes-workflow-masonry .lg-node:visible')
        .filter({ has: page.locator('[data-testid^="node-header-"]', { hasText: title }) });
      await expect(card).toBeVisible();
      /** Read the mounted card as the editor actions do, beside what its native widgets hold. */
      const read = (value: string | null) =>
        card.evaluate(
          async (root, { type, field, value }) => {
            const base = '/extensions/SugarCubes/comfyui/ui/editor_actions/infrastructure/';
            const {
              readNativeEditorCard,
            }: typeof import('../../../frontend/comfyui/ui/editor_actions/infrastructure/NativeEditorCardAdapter.js') =
              await import(base + 'NativeEditorCardAdapter.js');
            const { app } = await import('/scripts/app.js');
            const graph = app.graph as unknown as {
              _nodes: {
                subgraph?: {
                  _nodes: { type: string; widgets: { name: string; value: unknown }[] }[];
                };
              }[];
            };
            const widgets = graph._nodes
              .flatMap((node) => node.subgraph?._nodes ?? [])
              .find((node) => node.type === type)!.widgets;
            const fields = readNativeEditorCard(root as HTMLElement, () => graph)?.fields ?? [];
            const written =
              value === null ? null : fields.find((item) => item.name === field)?.write(value);
            return {
              written,
              fields: fields.map((item) => ({
                name: item.name,
                kind: item.kind,
                disabled: item.disabled(),
                value: item.read(),
                owner: widgets.find((widget) => widget.name === item.name)?.value,
              })),
            };
          },
          { type, field: choose.field, value },
        );
      // The host loads some field components on demand, so a just-mounted card lists them late.
      await expect
        .poll(async () => (await read(null)).fields.map((field) => field.name))
        .toEqual(expect.arrayContaining(fields.map(([name]) => name)));
      const before = (await read(null)).fields;
      const { written } = await read(choose.value);
      await expect
        .poll(
          async () => (await read(null)).fields.find((field) => field.name === choose.field)?.owner,
          'The native widget of ' + type + ' takes the choice made through the card',
        )
        .toBe(choose.value);
      const after = (await read(null)).fields;
      details.push({ type, before, after });
      outcome.push({
        type,
        fields: before
          .filter((field) => fields.some(([name]) => name === field.name))
          .map((field) => [field.name, field.kind, field.disabled]),
        readFromOwner: [...before, ...after].every(
          (field) => field.value !== undefined && field.value === field.owner,
        ),
        written,
      });
    }
    await observeInstalledBehavior(info, details, outcome);
    expect(
      outcome,
      'Every field reports the value its owning native widget holds, and a list accepts a choice while its input takes no typing',
    ).toEqual(
      FIELD_CARDS.map(({ type, fields }) => ({
        type,
        fields,
        readFromOwner: true,
        written: true,
      })),
    );
  },
);

test(
  'a linked promoted width leaves the local native card while its other Cube fields remain editable',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const handles = await mountedNativeCards(page, { nested: true });
    // The host loads some field components on demand, so a just-mounted card lists them late.
    await expect
      .poll(
        () =>
          handles.evaluate((cards) =>
            cards.map(
              (card) =>
                card
                  .editor()
                  ?.fields.filter(
                    (f) => f.element !== card.root() && f.element.getClientRects().length > 0,
                  )
                  .map((f) => f.name) ?? [],
            ),
          ),
        {
          message: 'Both mounted cards list every field the host renders for them',
          timeout: OPERATION_HANG_GUARD_MS,
        },
      )
      .toEqual([
        ['height', 'batch_size', 'color'],
        ['width', 'height', 'batch_size', 'color'],
      ]);
    const details = await handles.evaluate(async (cards) => {
      const [owner, neighbor] = cards;
      const visible = (card: (typeof cards)[number]) =>
        card
          .editor()
          ?.fields.filter((f) => f.element !== card.root() && f.element.getClientRects().length > 0)
          .map((f) => f.name) ?? [];
      const original = owner!.node.widgets.map((w) => [w.name, w.value]);
      const inputs = owner!.node.inputs?.map((x) => ({ name: x.name, link: x.link }));
      const before = visible(owner!);
      const reference = visible(neighbor!);
      const wrote = owner!
        .editor()
        ?.fields.find((f) => f.name === 'height')
        ?.write(328);
      await owner!.settle();
      return {
        original,
        inputs,
        before,
        reference,
        wrote,
        after: owner!.node.widgets.map((w) => [w.name, w.value]),
        neighbor: neighbor!.node.widgets.map((w) => [w.name, w.value]),
      };
    });
    const value = (rows: unknown[][], name: string) => rows.find((r) => r[0] === name)?.[1];
    const outcome = {
      linked: details.inputs?.some((x) => x.name === 'width' && x.link != null),
      local: details.before,
      neighbor: details.reference,
      wrote: details.wrote,
      height: value(details.after, 'height'),
      widthPreserved: value(details.original, 'width') === value(details.after, 'width'),
      otherHeight: value(details.neighbor, 'height') !== 328,
    };
    await observeInstalledBehavior(info, details, outcome);
    expect(
      outcome,
      'Only the connected width leaves the nested node, its local height still controls that node',
    ).toEqual({
      linked: true,
      local: ['height', 'batch_size', 'color'],
      neighbor: ['width', 'height', 'batch_size', 'color'],
      wrote: true,
      height: 328,
      widthPreserved: true,
      otherHeight: true,
    });
  },
);

test('a projected collapse changes its own native flags while preserving pinned state', async ({
  loaded: page,
}, info) => {
  const handles = await mountedNativeCards(page);
  const details = await handles.evaluate(async (cards) => {
    const a = cards[0]!;
    const pin = Reflect.get(a.node, 'pin');
    if (typeof pin === 'function') pin.call(a.node, true);
    else a.node.flags.pinned = true;
    await a!.settle();
    const states = [];
    for (const collapsed of [false, true, false]) {
      a.node.flags = { ...a.node.flags, collapsed };
      await a.settle();
      await a.refresh();
      const read = (card: typeof a) => {
        const data = Reflect.get(card.target, '_vnode')?.component?.props?.nodeData;
        return {
          graph: { ...card.node.flags },
          projected: { ...data?.flags },
          title: card.editor()?.header?.textContent,
          body: card.root()?.innerText,
        };
      };
      states.push(cards.map(read));
    }
    return states;
  });
  const outcome = details.map((row) =>
    row.map((c) => ({
      graphPinned: !!c.graph.pinned,
      graphCollapsed: !!c.graph.collapsed,
      pinned: !!c.projected.pinned,
      collapsed: !!c.projected.collapsed,
      header: !!c.title,
    })),
  );
  await observeInstalledBehavior(info, details, outcome);
  expect(
    outcome,
    'The native pinned flag survives all three collapse states and the neighbor retains its own flags',
  ).toEqual(
    [false, true, false].map((collapsed) => [
      { graphPinned: true, graphCollapsed: collapsed, pinned: true, collapsed, header: true },
      { graphPinned: false, graphCollapsed: false, pinned: false, collapsed: false, header: true },
    ]),
  );
});

test(
  'advanced native controls keep their underlying owner when the active footer is removed',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const handles = await mountedNativeCards(page, { advanced: true });
    const details = await handles.evaluate(async (cards) => {
      const a = cards[0]!;
      const b = cards[1]!;
      const visible = () => {
        const f = a.editor()?.fields.find((f) => f.name === 'height');
        return !!f && f.element !== a.root() && !!f.element.getClientRects().length;
      };
      const owner = a.editor()?.advanced;
      owner?.setShown(true);
      await a.settle();
      const button = a.root().querySelector<HTMLElement>('[data-testid=advanced-inputs-button]');
      const before = visible();
      button?.remove();
      const detached = !!button && !button.isConnected;
      const restored = a.editor()?.advanced;
      const shown = restored?.shown();
      restored?.setShown(false);
      await a.settle();
      return {
        owner: !!owner,
        before,
        detached,
        shown,
        after: visible(),
        final: a.editor()?.advanced?.shown(),
        neighbor: b.editor()?.advanced?.shown() ?? false,
      };
    });
    await observeInstalledBehavior(info, details, details);
    expect(
      details,
      'After removing the actual footer control the mounted owner still hides the expanded native height row',
    ).toEqual({
      owner: true,
      before: true,
      detached: true,
      shown: true,
      after: false,
      final: false,
      neighbor: false,
    });
  },
);

test(
  'a projected native disclosure follows the advanced field and the owning card collapse state',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const handles = await mountedNativeCards(page, { advanced: true });
    const details = await handles.evaluate(async (cards) => {
      const a = cards[0]!;
      const states = [];
      for (const collapsed of [false, true, false]) {
        a.node.flags = { ...a.node.flags, collapsed };
        await a.settle();
        await a.refresh();
        states.push(
          cards.map((c) => {
            const b = c.root().querySelector<HTMLElement>('[data-testid=advanced-inputs-button]');
            return {
              visible: !!b?.getClientRects().length,
              nativeFooter: !!b,
              footerText: b?.outerHTML.slice(0, 320) ?? null,
              available: !!c.editor()?.advanced,
              fields: c.node.widgets.map((w) => [w.name, w.options?.advanced ?? false]),
              collapsed: !!c.node.flags.collapsed,
            };
          }),
        );
      }
      return states;
    });
    const outcome = details.map((row) =>
      row.map((c) => ({
        visible: c.visible,
        nativeFooter: c.collapsed
          ? null
          : c.fields.some((x) => x[1] === true)
            ? c.nativeFooter
            : null,
        advanced: c.fields.some((x) => x[1] === true),
        collapsed: c.collapsed,
      })),
    );
    await observeInstalledBehavior(info, details, outcome);
    expect(
      outcome,
      'Only the expanded card with an authored advanced height displays its native disclosure',
    ).toEqual(
      [false, true, false].map((collapsed) => [
        { visible: !collapsed, nativeFooter: collapsed ? null : true, advanced: true, collapsed },
        { visible: false, nativeFooter: null, advanced: false, collapsed: false },
      ]),
    );
  },
);

test(
  'the installed application providers serve a projected sampler edit through its native numeric control',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const handles = await mountedNativeCards(page, {
      applicationProviders: true,
      types: ['KSampler', 'KSampler'],
    });
    const field = page
      .locator('[data-compatibility-projection="0"]')
      .getByTestId('node-widget')
      .filter({ has: page.getByText('steps', { exact: true }) })
      .locator('input')
      .first();
    const before = await handles.evaluate((cards) =>
      cards.map((c) => ({
        acquisition: c.acquisition,
        steps: c.node.widgets.find((w) => w.name === 'steps')?.value,
        text: c.root().innerText,
      })),
    );
    const available = await field.isVisible();
    if (available) {
      await field.fill('31');
      await field.press('Enter');
      await field.blur();
    }
    await handles.evaluate((cards) => cards[0]!.settle());
    const after = await handles.evaluate((cards) =>
      cards.map((c) => c.node.widgets.find((w) => w.name === 'steps')?.value),
    );
    const outcome = {
      renderer: before[0]?.acquisition === 'available',
      available,
      steps: after[0],
      neighborPreserved: after[1] === before[1]?.steps,
    };
    await observeInstalledBehavior(info, { before, after }, outcome);
    expect(
      outcome,
      'The installed application context renders the native sampler steps field and routes the keyboard edit only to its owning graph node',
    ).toEqual({ renderer: true, available: true, steps: 31, neighborPreserved: true });
  },
);
