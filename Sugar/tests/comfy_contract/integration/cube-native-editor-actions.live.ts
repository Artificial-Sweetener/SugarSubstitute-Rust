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

/** Exercise actual native breadcrumb and workflow actions against distinct root and Cube graphs. */
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';

interface Node {
  id: number | string;
  title: string;
  type: string;
  subgraph?: Graph;
  properties?: Record<string, unknown>;
}
interface Graph {
  id: string;
  _nodes: Node[];
  add(node: Node): void;
  inputs?: unknown[];
  outputs?: unknown[];
}
interface Editor {
  graph: Graph;
  canvas: { graph: Graph; openSubgraph(graph: Graph, fromNode: object): void };
}

async function scene(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await setting(page, 'SugarCubes.Appearance.SubstituteFrame', false);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Editor,
      factory = Reflect.get(window, 'LiteGraph') as { createNode(type: string): Node };
    const node = factory.createNode('EmptyImage');
    node.title = 'Root witness';
    host.graph.add(node);
  });
}
async function enter(page: Page, draft = false) {
  const id = await page.evaluate(async (draft) => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Editor,
      node = host.graph._nodes.find((n) =>
        draft ? n.properties?.sugarcubes_kind === 'cube_draft' : n.title === 'Swatch',
      ),
      graph = node?.subgraph;
    if (!node || !graph)
      throw new Error('Missing the installed Cube definition on its native subgraph node');
    host.canvas.openSubgraph(graph, node);
    return graph.id;
  }, draft);
  await expect(page.getByTestId('subgraph-breadcrumb-item-subgraph-' + id)).toBeAttached();
  return id;
}
async function exitCube(page: Page) {
  await page
    .getByTestId('subgraph-breadcrumb-back')
    .evaluate((button) => (button as HTMLElement).click());
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as Editor;
          return host.canvas.graph.id === host.graph.id;
        }),
      { message: 'The native breadcrumb Back action returns to the parent graph' },
    )
    .toBe(true);
}
async function graphContents(page: Page) {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Editor,
      graph = host.canvas.graph;
    return {
      root: host.graph._nodes.map((n) => [n.id, n.title, n.type]),
      displayed: graph.id,
      children: graph._nodes.map((n) => [n.id, n.title, n.type]),
      inputs: graph.inputs?.length,
      outputs: graph.outputs?.length,
    };
  });
}

/** Comfy owns both controls. Unmounting the action bar releases the native breadcrumb for pointer input. */
async function nativeTrail(page: Page, draft = false) {
  const id = await enter(page, draft),
    entry = page.getByTestId('subgraph-breadcrumb-item-subgraph-' + id);
  const remount = await page.evaluateHandle(() => {
    const bar = document.querySelector('.actionbar-container'),
      parent = bar?.parentNode,
      next = bar?.nextSibling;
    if (bar && parent) bar.remove();
    return () => {
      if (bar && parent?.isConnected && !bar.isConnected)
        parent.insertBefore(bar, next?.parentNode === parent ? next : null);
    };
  });
  await expect(
    entry,
    'The native breadcrumb is visible and accessible without the action bar',
  ).toBeVisible();
  return {
    entry,
    menu: page.getByRole('menu').filter({ visible: true }).last(),
    remount,
  };
}
for (const trigger of ['metadata row', 'double click'] as const) {
  test(
    trigger + ' on the native Cube breadcrumb focuses its metadata editor once',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await scene(page);
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as {
          canvas: object;
          extensions: {
            name: string;
            getCanvasMenuItems?(canvas: object): { content: string; callback(): unknown }[];
          }[];
        };
        const menu = host.extensions
          .find((e) => e.name === 'SugarCubes.UI')
          ?.getCanvasMenuItems?.(host.canvas);
        const action = menu?.find((row) => row.content === 'Create Empty SugarCube');
        if (!action)
          throw new Error('Missing native registered command to create an editable Cube draft');
        await action.callback();
      });
      const { entry, menu, remount } = await nativeTrail(page, true);
      try {
        const nameField = page.getByRole('textbox', { name: 'Name', exact: true });
        await expect(nameField, 'An editable draft has an enabled Cube Name field').toBeEditable();
        const focus = await page.evaluateHandle(() => {
          const events: string[] = [];
          const record = (event: FocusEvent) => {
            const node = event.target;
            if (node instanceof HTMLInputElement && node.value === 'Untitled Cube')
              events.push(node.value);
          };
          document.addEventListener('focusin', record, true);
          return () => {
            document.removeEventListener('focusin', record, true);
            return {
              events,
              target:
                document.activeElement instanceof HTMLInputElement
                  ? document.activeElement.value
                  : null,
            };
          };
        });
        if (trigger === 'metadata row') {
          await entry.click();
          const edit = menu.getByText('Edit Cube metadata', { exact: true });
          await expect(menu).toBeVisible();
          expect(
            await menu.innerText(),
            'S4: the opened native breadcrumb offers metadata editing for the active Cube',
          ).toContain('Edit Cube metadata');
          await edit.click();
        } else await entry.dblclick();
        // The editor takes focus once the host's menu has closed; read after it has, or after
        // the wait gives up.
        await expect
          .poll(() =>
            page.evaluate(() =>
              document.activeElement instanceof HTMLInputElement
                ? document.activeElement.value
                : null,
            ),
          )
          .toBe('Untitled Cube')
          .catch(() => undefined);
        const actual = await focus.evaluate((read) => read());
        await focus.dispose();
        await info.attach('measured-host-state', {
          contentType: 'application/json',
          body: JSON.stringify({ trigger, actual }),
        });
        expect(
          actual,
          (trigger === 'metadata row' ? 'S4' : 'S5') +
            ': the active Cube alias field receives focus exactly once without opening the native rename editor',
        ).toEqual({ events: ['Untitled Cube'], target: 'Untitled Cube' });
      } finally {
        await remount.evaluate((restore) => restore());
        await remount.dispose();
      }
    },
  );
}

test('native breadcrumb trash clears only the displayed Cube implementation and retains its interface', async ({
  loaded: page,
}, info) => {
  await scene(page);
  const { entry, menu, remount } = await nativeTrail(page);
  try {
    const before = await graphContents(page);
    expect(
      before.children.length,
      'The loaded Cube contains native nodes before clearing',
    ).toBeGreaterThan(0);
    expect(before.root.map((row) => row[1])).toContain('Root witness');
    await entry.click();
    const trash = menu.getByText('Clear Cube implementation', { exact: true });
    await expect(menu).toBeVisible();
    expect(
      await menu.innerText(),
      'S4-clear: the opened native trash row is labeled for its displayed Cube',
    ).toContain('Clear Cube implementation');
    await trash.click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Clear Cube implementation?' });
    await expect(dialog).toBeVisible();
    expect(await graphContents(page), 'S4-clear: prompting leaves both graphs intact').toEqual(
      before,
    );
    await dialog.getByRole('button', { name: 'Clear Cube', exact: true }).click();
    const actual = await graphContents(page);
    await observeInstalledBehavior(
      info,
      { before, actual },
      {
        rootPreserved: JSON.stringify(before.root) === JSON.stringify(actual.root),
        sameDisplayed: before.displayed === actual.displayed,
        children: actual.children.length,
        inputs: actual.inputs,
        outputs: actual.outputs,
      },
    );
    expect(
      actual,
      'S4-clear: confirmed native trash clears only the mounted implementation and retains the root witness, interface and graph identity',
    ).toEqual({ ...before, children: [] });
  } finally {
    await remount.evaluate((restore) => restore());
    await remount.dispose();
  }
});

test(
  'hovering the native borrowed Cube breadcrumb rewrites the visible PrimeVue tooltip',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await scene(page);
    const { entry, remount } = await nativeTrail(page);
    try {
      await entry.hover();
      const text = async () =>
        entry.evaluate((e) => {
          const id =
            e.getAttribute('aria-describedby') ||
            (Reflect.get(e, '$_ptooltipId') as string | undefined);
          const tip = id ? document.getElementById(id) : null;
          return {
            owner: e.getAttribute('aria-label'),
            id,
            visible: !!tip?.getClientRects().length,
            text: (
              tip?.querySelector('[data-pc-section="text"],.p-tooltip-text') ?? tip
            )?.textContent?.trim(),
          };
        });
      await expect
        .poll(text, {
          message:
            'S6: the native tooltip identified by the hovered Cube navigation control displays the Cube action label',
        })
        .toMatchObject({
          owner: 'Compatibility Cube actions',
          visible: true,
          text: 'Compatibility Cube actions',
        });
      const actual = await text();
      await observeInstalledBehavior(info, actual, {
        owner: actual.owner,
        visible: actual.visible,
        text: actual.text,
      });
      await page.mouse.move(2, 2);
      await expect(
        page.locator('[role="tooltip"]').filter({ hasText: 'Compatibility Cube actions' }),
        'S6: leaving the native owner dismisses its overlay',
      ).toHaveCount(0);
    } finally {
      await remount.evaluate((restore) => restore());
      await remount.dispose();
    }
  },
);

for (const action of ['save', 'trash'] as const) {
  test(
    action +
      ' native Workflow menu row follows the displayed Cube and restores its original wording',
    async ({ loaded: page }, info) => {
      await scene(page);
      const id = action === 'save' ? 'S91' : 'S91-clear';
      const label = async () => {
        await page.getByRole('button', { name: /workflow actions$/i }).click();
        const menu = page.locator('[role="menu"][data-reka-menu-content][data-state="open"]');
        const row = menu
          .getByRole('menuitem')
          // PrimeIcons before Comfy 1.61, Lucide from then on.
          .filter({
            has: page.locator(
              action === 'save'
                ? '.pi-save,[class~="icon-[lucide--save]"]'
                : '.pi-trash,[class~="icon-[lucide--trash-2]"]',
            ),
          })
          .first();
        await expect(
          row,
          'The native Workflow actions menu supplies the ' + action + ' row',
        ).toBeVisible();
        const text = (await row.innerText()).trim();
        await page.getByRole('button', { name: /workflow actions$/i }).click();
        await expect(menu).toBeHidden();
        return text;
      };
      const before = await label();
      await enter(page);
      const inside = await label();
      await exitCube(page);
      const restored = await label();
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({ before, inside, restored }),
      });
      const expected = action === 'save' ? 'Save Cube' : 'Clear Cube implementation';
      expect(before, id + ': the native wording outside the Cube is distinct').not.toBe(expected);
      expect(
        [inside, restored],
        id +
          ': the native row uses the Cube-root action inside and returns to its original wording on exit',
      ).toEqual([expected, before]);
    },
  );
}

test('the registered clear workflow command clears the selected Cube implementation and preserves the root graph', async ({
  loaded: page,
}, info) => {
  await scene(page);
  await enter(page);
  const before = await graphContents(page);
  const selection = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Editor & {
      canvas: { selectedItems: Set<Node>; selectItems(nodes: Node[]): void };
      extensionManager: { command: { execute(id: string): unknown } };
    };
    const graph = host.canvas.graph,
      initial = [...graph._nodes];
    host.canvas.selectItems(initial);
    const read = () => ({
      children: graph._nodes.map((n) => n.title),
      selection: [...host.canvas.selectedItems].map((n) => n.title),
      root: host.graph._nodes.map((n) => n.title),
    });
    return {
      read,
      clear: () => {
        void host.extensionManager.command.execute('Comfy.ClearWorkflow');
      },
    };
  });
  const prior = await selection.evaluate((s) => s.read());
  expect(
    prior.selection,
    'The populated native Cube has a selection before requesting Clear Workflow',
  ).toEqual(prior.children);
  await selection.evaluate((s) => s.clear());
  const confirm = page.getByRole('dialog').filter({ hasText: 'Clear Cube implementation?' });
  await expect(
    confirm,
    'S142: the installed clear command targets the displayed Cube implementation',
  ).toBeVisible();
  expect(
    await selection.evaluate((s) => s.read()),
    'S142: requesting confirmation retains the selected children',
  ).toEqual(prior);
  await confirm.getByRole('button', { name: 'Clear Cube', exact: true }).click();
  const after = await graphContents(page),
    actual = await selection.evaluate((s) => s.read());
  await selection.dispose();
  await observeInstalledBehavior(
    info,
    { before, after, prior, actual },
    {
      actual,
      rootPreserved: JSON.stringify(after.root) === JSON.stringify(before.root),
      sameDefinition: before.displayed === after.displayed,
    },
  );
  expect(
    actual,
    'S142: confirming removes the selected children and clears the native selection without removing either root node',
  ).toEqual({ ...prior, children: [], selection: [] });
  expect(
    after,
    'S142: native root node identities, graph identity and the Cube interface survive the clear command',
  ).toEqual({ ...before, children: [] });
});
