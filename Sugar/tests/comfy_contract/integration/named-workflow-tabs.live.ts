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
/** Exercise real named workflow documents through the Substitute tab strip and native tab menu. */
import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';
const names = ['Canary Apricot', 'Canary Indigo'] as const;

function tab(page: Page, name: string) {
  return page
    .locator('[data-sc-workflow-tab]')
    .filter({ has: page.locator('.sc-workflow-title', { hasText: name }) });
}
async function nativeState(page: Page) {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    interface Doc {
      filename: string;
      path: string;
    }
    const host = app as unknown as {
      extensionManager: { workflow: { openWorkflows: Doc[]; activeWorkflow: Doc } };
      graph: {
        getNodeById(
          id: number,
        ): { title: string; widgets: { name: string; value: unknown }[] } | null;
      };
    };
    const store = host.extensionManager.workflow,
      node = host.graph.getNodeById(1);
    return {
      names: store.openWorkflows.map((w) => w.filename),
      paths: store.openWorkflows.map((w) => w.path),
      active: store.activeWorkflow.filename,
      graphTitle: node?.title,
      width: node?.widgets.find((w) => w.name === 'width')?.value,
    };
  });
}
async function openPair(page: Page, activeApricot = false, documents: readonly string[] = names) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.Workflow.WorkflowTabsPosition', 'Topbar');
  await page.evaluate(
    async ({ names, activeApricot }) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        loadGraphData(data: unknown, clean: boolean, restore: boolean, name: string): Promise<void>;
      };
      const documents = Array.from(names.entries());
      if (activeApricot) documents.reverse();
      for (const [i, title] of documents)
        await host.loadGraphData(
          {
            version: 0.4,
            last_node_id: 1,
            last_link_id: 0,
            nodes: [
              {
                id: 1,
                type: 'EmptyImage',
                title: title + ' swatch',
                pos: [100, 200],
                size: [250, 140],
                flags: {},
                mode: 0,
                order: 0,
                inputs: [],
                outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
                properties: {},
                widgets_values: [32 + i * 16, 16, 1, 0],
              },
            ],
            links: [],
            groups: [],
            extra: {},
            config: {},
          },
          true,
          true,
          title,
        );
      window.SugarCubes.setSubstituteFrame(true);
    },
    { names: documents, activeApricot },
  );
  await expect(tab(page, documents[1]!)).toBeVisible();
}
async function confirmClose(page: Page) {
  const confirmation = page.getByRole('dialog').filter({
    has: page.getByRole('button', {
      name: /Discard|Don.t Save|Close without saving|Close anyway/i,
    }),
  });
  await page.addLocatorHandler(confirmation, async () =>
    confirmation
      .getByRole('button', { name: /Discard|Don.t Save|Close without saving|Close anyway/i })
      .click(),
  );
}

test('each frame workflow caption matches the mounted native tab for its named document', async ({
  loaded: page,
}, info) => {
  const documents = ['Canary Label Apricot', 'Canary Label Indigo'];
  await openPair(page, false, documents);
  const host = await nativeState(page);
  const nativeLabels = await page.locator('.workflow-tab .workflow-label').allTextContents();
  const visible = page.locator('[data-sc-workflow-tab] .sc-workflow-title');
  const frame = await visible.allTextContents();
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ nativeLabels, frame, host }),
  });
  expect(
    nativeLabels.map((label) => label.trim()),
    'S162-labels: the mounted host exposes both loaded document names',
  ).toEqual(expect.arrayContaining(documents));
  await expect(
    visible,
    'S162-labels: every frame caption matches the corresponding native tab',
  ).toHaveText(nativeLabels.map((label) => label.trim()));
  await expect(
    visible,
    'S162-labels: frame captions preserve the native workflow order',
  ).toHaveText(host.names);
});

test('the frame tab labels and identities follow the actual native documents when switching graphs', async ({
  loaded: page,
}, info) => {
  await openPair(page);
  const initial = await nativeState(page);
  const labels = page.locator('[data-sc-workflow-tab] .sc-workflow-title');
  await expect(labels, 'S162-labels: all native workflow names appear in native order').toHaveText(
    initial.names,
  );
  const ids = await page
    .locator('[data-sc-workflow-tab]')
    .evaluateAll((els) => els.map((e) => e.id));
  expect(
    new Set(ids).size,
    'S162-labels: each native document has its own persistent frame tab',
  ).toBe(initial.paths.length);
  for (const [i, name] of names.entries()) {
    await tab(page, name).click();
    await expect
      .poll(() => nativeState(page), {
        message: 'S162: choosing ' + name + ' activates its actual native workflow and graph',
      })
      .toMatchObject({ active: name, graphTitle: name + ' swatch', width: 32 + i * 16 });
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-sc-workflow-tab][aria-selected=true]')).toHaveCount(1);
  }
  expect(
    await page.locator('[data-sc-workflow-tab]').evaluateAll((els) => els.map((e) => e.id)),
  ).toEqual(ids);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ before: initial, after: await nativeState(page), ids }),
  });
  await info.attach('measured-host-outcome', {
    contentType: 'application/json',
    body: JSON.stringify({
      namedWorkflows: names,
      selected: names[1],
      distinctIds: new Set(ids).size === ids.length,
    }),
  });
});

test(
  'closing one frame tab retires only its named native workflow and preserves the neighboring graph',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await openPair(page);
    await confirmClose(page);
    const before = await nativeState(page);
    await tab(page, names[0]).hover();
    await tab(page, names[0]).locator('.sc-workflow-close[aria-label="Close workflow"]').click();
    await expect(
      tab(page, names[0]),
      'S162-close: the closed workflow alone leaves the frame',
    ).toHaveCount(0);
    const after = await nativeState(page);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ before, after }),
    });
    expect(after, 'S162-close: native neighbors and the active graph survive unchanged').toEqual({
      ...before,
      names: before.names.filter((x) => x !== names[0]),
      paths: before.paths.filter((_, i) => before.names[i] !== names[0]),
    });
  },
);

/**
 * Two saved workflows are open in tabs nobody has shown since the page loaded, so Comfy has not
 * read either, and one file was deleted outside the app.
 */
test(
  'a tab whose saved workflow file is gone closes without an error beside the workflow that is still there',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const lost = 'Canary Deleted Apricot',
      kept = 'Canary Kept Indigo';
    const file = (name: string) => `workflows/${name}.json`;
    await openPair(page);
    const removeFile = (name: string) =>
      page.evaluate(async (path) => {
        const { api } = await import('/scripts/api.js');
        await (api as unknown as { deleteUserData(file: string): Promise<unknown> }).deleteUserData(
          path,
        );
      }, file(name));
    await page.evaluate(
      async (paths) => {
        const { app } = await import('/scripts/app.js');
        const { api } = await import('/scripts/api.js');
        interface Saved {
          path: string;
        }
        const host = app as unknown as {
          graph: { serialize(): unknown };
          extensionManager: {
            workflow: {
              syncWorkflows(): Promise<void>;
              getWorkflowByPath(path: string): Saved | null;
              openWorkflow(workflow: Saved): Promise<unknown>;
            };
          };
        };
        const files = api as unknown as {
          storeUserData(file: string, data: string, options: object): Promise<unknown>;
        };
        const graph = JSON.stringify(host.graph.serialize()),
          store = host.extensionManager.workflow;
        for (const path of paths)
          await files.storeUserData(path, graph, { overwrite: true, stringify: false });
        await store.syncWorkflows();
        for (const path of paths) {
          const saved = store.getWorkflowByPath(path);
          if (!saved) throw new Error('Comfy does not list the workflow just saved: ' + path);
          await store.openWorkflow(saved);
        }
      },
      [file(lost), file(kept)],
    );
    try {
      await tab(page, kept).click();
      await expect.poll(() => nativeState(page)).toMatchObject({ active: kept });
      await page.reload();
      await waitForWorkflowRestore(page);
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
      await expect(tab(page, lost), 'S162-lost: Comfy restores the saved tab').toBeVisible();
      await removeFile(lost);
      const toasts = await page.evaluateHandle(() => {
        const seen: string[] = [];
        new MutationObserver((changes) => {
          for (const node of changes.flatMap((change) => [...change.addedNodes])) {
            if (!(node instanceof HTMLElement)) continue;
            const selector = '.p-toast-message, [data-testid="toast"]';
            const shown = node.matches(selector) ? node : node.querySelector<HTMLElement>(selector);
            if (shown) seen.push(shown.innerText);
          }
        }).observe(document.body, { childList: true, subtree: true });
        return seen;
      });
      const before = await nativeState(page);
      await tab(page, lost).hover();
      await tab(page, lost).locator('.sc-workflow-close[aria-label="Close workflow"]').click();
      await expect(
        tab(page, lost),
        'S162-lost: a tab closes although Comfy cannot read its file anymore',
      ).toHaveCount(0);
      const after = await nativeState(page);
      const shown = await toasts.jsonValue();
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({ before, after, toasts: shown }),
      });
      expect(after.paths, 'S162-lost: only the lost workflow leaves').toEqual(
        before.paths.filter((path) => path !== file(lost)),
      );
      expect(shown, 'S162-lost: closing it raises no notification').toEqual([]);
    } finally {
      await removeFile(kept);
    }
  },
);

test('the inactive workflow menu closes its own native document without switching the active graph', async ({
  loaded: page,
}, info) => {
  await openPair(page);
  await confirmClose(page);
  await tab(page, names[0]).click({ button: 'right' });
  const close = page.getByRole('menuitem', { name: 'Close Tab', exact: true });
  await expect(
    close,
    'S164: the inactive tab projects its own native Close Tab action',
  ).toHaveAttribute('data-sc-native-tab-action', 'close-tab');
  const before = await nativeState(page);
  expect(before.active).toBe(names[1]);
  await close.click();
  await expect(tab(page, names[0])).toHaveCount(0);
  const after = await nativeState(page);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ before, after }),
  });
  expect(after.paths).toEqual(before.paths.filter((_, i) => before.names[i] !== names[0]));
  expect(after.active, 'S164: closing the inactive tab leaves the other workflow active').toBe(
    names[1],
  );
});

test(
  'reopening a closed edited workflow loads its captured graph beside the surviving document',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await openPair(page, true);
    await confirmClose(page);
    await expect.poll(() => nativeState(page)).toMatchObject({ active: names[0] });
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as {
        getNodeById(id: number): { title: string; widgets: { name: string; value: unknown }[] };
        change(): void;
      };
      const node = graph.getNodeById(1);
      node.title = 'Edited apricot swatch';
      node.widgets.find((w) => w.name === 'width')!.value = 96;
      graph.change();
    });
    const before = await nativeState(page);
    await tab(page, names[0]).hover();
    await tab(page, names[0]).locator('.sc-workflow-close[aria-label="Close workflow"]').click();
    await expect(tab(page, names[0])).toHaveCount(0);
    await expect.poll(() => nativeState(page)).toMatchObject({ active: names[1], width: 48 });
    const reopen = page.getByRole('menuitem', { name: 'Reopen Closed Workflow', exact: true });
    await page.locator('.sc-workflow-strip').evaluate((strip) => {
      const box = strip.getBoundingClientRect();
      strip.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: box.right - 2,
          clientY: box.top + box.height / 2,
        }),
      );
    });
    await expect(reopen, 'S163: the surviving frame offers its closed workflow').toBeVisible();
    await expect(reopen, 'S163: the closed graph snapshot is available to restore').toBeEnabled();
    await reopen.click();
    await expect
      .poll(() => nativeState(page), {
        message: 'S163: reopening the closed workflow restores its modified graph title and width',
      })
      .toMatchObject({ active: names[0], graphTitle: 'Edited apricot swatch', width: 96 });
    await expect(tab(page, names[0])).toHaveCount(1);
    const after = await nativeState(page);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ before, after }),
    });
    expect(after.paths).toContain(before.paths[before.names.indexOf(names[1])]);
    expect(after.names).toContain(names[1]);
  },
);

/** Detect a divider showing through the transparent frame even if Comfy renames its menu. */
async function visibleUnderOrb(page: Page): Promise<string[]> {
  return page.locator('.sc-substitute-frame').evaluate((frame) => {
    const row = frame.parentElement!;
    const orb = frame.querySelector('.sc-app-orb')!.getBoundingClientRect();
    return Array.from(row.children)
      .filter((child) => {
        const style = getComputedStyle(child);
        if (child === frame || style.visibility === 'hidden' || !parseFloat(style.borderRightWidth))
          return false;
        const box = child.getBoundingClientRect();
        return box.left < orb.right && box.right > orb.left && box.height > 0;
      })
      .map((child) => child.getAttribute('data-testid') ?? child.tagName);
  });
}

test(
  'remounting the native topbar preserves workflow order selection and a single frame tab strip',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await openPair(page);
    const initial = await nativeState(page);
    const underOrb = await visibleUnderOrb(page);
    const native = page.locator('.workflow-tabs-container .workflow-tabs-container').first();
    const original = await native.elementHandle();
    if (!original) throw new Error('The native topbar did not mount its inner tab strip.');
    try {
      await setting(page, 'Comfy.Workflow.WorkflowTabsPosition', 'Sidebar');
      await expect
        .poll(() => original.evaluate((e) => e.isConnected), {
          message: 'S169: switching native layout retires the original tab strip',
        })
        .toBe(false);
      expect(await nativeState(page)).toEqual(initial);
      await setting(page, 'Comfy.Workflow.WorkflowTabsPosition', 'Topbar');
      await expect(native).toBeAttached();
      await expect(
        page.locator('.sc-workflow-strip'),
        'S169: the remounted host owns exactly one frame strip',
      ).toHaveCount(1);
      await expect(page.locator('[data-sc-workflow-tab] .sc-workflow-title')).toHaveText(
        initial.names,
      );
      await expect(tab(page, initial.active)).toHaveAttribute('aria-selected', 'true');
      const after = await nativeState(page);
      const remounted = await visibleUnderOrb(page);
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({ initial, after, underOrb, remounted }),
      });
      expect({ underOrb, remounted }, 'The orb replaces the native menu and its divider').toEqual({
        underOrb: [],
        remounted: [],
      });
      expect(after).toEqual(initial);
    } finally {
      await original.dispose();
    }
  },
);

test('a new tab opens on the canvas under the frame and on the start screen Comfy offers without it', async ({
  loaded: page,
}, info) => {
  await openPair(page);
  const startScreen = page.getByTestId('new-tab-start');
  // Comfy offers its start screen from frontend 1.62. Counting its offers shows when a tab got one.
  const offersStartScreen = await page.evaluate(() => {
    interface Offered {
      $onAction(listener: (action: { name: string; after(then: () => void): void }) => void): void;
    }
    const application = document.querySelector('[data-v-app]') as unknown as {
      __vue_app__: {
        config: { globalProperties: { $pinia: { _s: Map<string, Offered> } } };
      };
    };
    const store =
      application.__vue_app__.config.globalProperties.$pinia._s.get('newTabStart') ?? null;
    document.body.dataset.canaryOffers = '0';
    store?.$onAction((action) => {
      if (action.name !== 'offer') return;
      action.after(() => {
        const counted = document.body.dataset;
        counted.canaryOffers = String(Number(counted.canaryOffers) + 1);
      });
    });
    return store !== null;
  });
  const initial = await nativeState(page);
  const opened = async (offers: number) => {
    await expect
      .poll(async () => (await nativeState(page)).names.length, {
        message: 'S162-new: a new workflow tab opens',
      })
      .toBe(initial.names.length + offers);
    await expect(page.locator('body')).toHaveAttribute(
      'data-canary-offers',
      String(offersStartScreen ? offers : 0),
    );
    return page.evaluate(() => ({
      startScreens: document.querySelectorAll('[data-testid=new-tab-start]').length,
      heldToolbars: document.querySelectorAll('[inert] .actionbar-container').length,
    }));
  };
  await page.locator('.sc-workflow-new').click();
  const framed = await opened(1);
  await expect(
    startScreen,
    'S162-new: the frame opens a new tab on the canvas, clear of the start screen',
  ).toHaveCount(0);
  await expect(
    page.locator('[inert] .actionbar-container'),
    'S162-new: the toolbar that holds the frame stays usable over a new tab',
  ).toHaveCount(0);

  await page.evaluate(async () => {
    window.SugarCubes.setSubstituteFrame(false);
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      extensionManager: { command: { execute(id: string): Promise<void> } };
    };
    await host.extensionManager.command.execute('Comfy.NewBlankWorkflow');
  });
  const released = await opened(2);
  await expect(
    startScreen,
    'S162-new: without the frame Comfy shows the start screen it offers',
  ).toHaveCount(offersStartScreen ? 1 : 0);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ offersStartScreen, framed, released }),
  });
});
