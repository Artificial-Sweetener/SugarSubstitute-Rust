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
/** Compare deployed backend registration and frame interaction on a real ComfyUI release. */
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import { appliedSetting, setting } from '../support/NativeWorkflow.js';
import { test, expect } from '../support/LiveComfy.js';
import { readFileSync } from 'node:fs';

const recordedRoutes = Object.values(
  JSON.parse(
    readFileSync(new URL('../support/registered-route-handlers.json', import.meta.url), 'utf8'),
  ) as Record<string, Record<string, string>>,
).reduce((total, routes) => total + Object.keys(routes).length, 0);

test('backend registers SugarCubes with its running pack identity', async ({ request }) => {
  const response = await request.get('/api/sugarcubes/status');
  await expect(response).toBeOK();
  const status: unknown = await response.json();
  const { workflowNodePack, sugarCubesVersion } = status as {
    workflowNodePack?: { cnrId?: unknown };
    sugarCubesVersion?: unknown;
  };
  const identity = { pack: workflowNodePack?.cnrId, version: sugarCubesVersion };
  const registered = await request.get('/api/sugar-test-host/pack-registration');
  await expect(registered).toBeOK();
  const registration: unknown = await registered.json();
  await observeInstalledBehavior(
    test.info(),
    { http: response.status(), ...identity, registration },
    { ...identity, registration },
  );
  expect(status).toMatchObject({
    workflowNodePack: { cnrId: 'SugarCubes' },
    sugarCubesVersion: expect.any(String),
  });
  // Every feature is whole on the server, a second import adds nothing, and a load after
  // Comfy mounted its table is told so instead of leaving routes that answer nothing.
  expect(registration).toEqual({
    registered: true,
    complete: true,
    hostFailure: null,
    features: [
      { feature: 'canvas modules', required: true, routes: 0, failure: null },
      {
        feature: 'the cube library and execution',
        required: true,
        routes: expect.any(Number),
        failure: null,
      },
      { feature: 'spatial measurement', required: false, routes: 3, failure: null },
      { feature: 'the model library', required: true, routes: expect.any(Number), failure: null },
      { feature: 'Danbooru prompts', required: false, routes: expect.any(Number), failure: null },
    ],
    repeat: { sameResult: true, routesAdded: 0 },
    late: {
      fault: 'mounted',
      cause: 'Comfy has already mounted its route table; a route added now would never be served.',
    },
  });
  const features = (registration as { features: { routes: number }[] }).features;
  expect(
    features.reduce((total, feature) => total + feature.routes, 0),
    'the features together add every recorded route',
  ).toBe(recordedRoutes);
});

test('installed frontend finishes setup and reads the Cube library', async ({ loaded: page }) => {
  const result = await page.evaluate(() => window.SugarCubes.listCubes());
  const library = {
    exists: result.exists,
    count: result.count,
    listed: Array.isArray(result.cubes) ? result.cubes.length : null,
  };
  await observeInstalledBehavior(test.info(), library, library);
  expect(library.listed).toBe(library.count);
  expect(result).toMatchObject({
    exists: true,
    cubes: expect.any(Array),
    count: expect.any(Number),
  });
});

test(
  'Substitute frame retains a 44px toolbar row on the live graph',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const frame = page.locator('header.sc-substitute-frame');
    await expect(frame).toBeVisible();
    const landmarks = await page.evaluate(() =>
      Object.fromEntries(
        [
          '.actionbar-container',
          '[aria-label="Workflow actions"]',
          '[data-sc-substitute-toolbar-line]',
        ].map((selector) => [
          selector,
          [...document.querySelectorAll(selector)].map((element) => ({
            tag: element.tagName.toLowerCase(),
            role: element.getAttribute('role'),
            height: getComputedStyle(element).height,
            parent: element.parentElement?.className,
          })),
        ]),
      ),
    );
    const log = new ConditionLog();
    try {
      await expect(
        page.locator('[data-sc-substitute-toolbar-line]'),
        'native action bar and workflow selector share the Substitute row',
      ).toHaveCSS('height', '44px');
      const toolbar = page.locator('[data-sc-substitute-toolbar]').first();
      await expect
        .poll(
          () =>
            toolbar.evaluate((bar) => {
              const row = bar.closest('[data-sc-substitute-toolbar-line]')?.getBoundingClientRect();
              const bounds = bar.getBoundingClientRect();
              return (
                row && [Math.round(bounds.top - row.top), Math.round(bounds.bottom - row.bottom)]
              );
            }),
          { message: 'the native action bar fills the row without a workflow breadcrumb offset' },
        )
        .toEqual([0, 0]);
      await expect
        .poll(
          () =>
            page
              .locator('[data-sc-substitute-toolbar-line],[data-sc-substitute-toolbar]')
              .evaluateAll((parts) =>
                parts.map((part) => {
                  part.scrollTop = part.scrollHeight;
                  return part.scrollTop;
                }),
              ),
          { message: 'the row and its action bar never scroll their controls up out of sight' },
        )
        .toEqual([0, 0]);
      const actions = await toolbar.evaluateHandle((bar) =>
        ['Show Image Feed', 'Total: 100%', '75°'].map((label) => {
          const action = document.createElement('button');
          action.textContent = label;
          bar.append(action);
          return action;
        }),
      );
      try {
        for (const width of [1540, 1024, 480]) {
          await page.setViewportSize({ width, height: 760 });
          for (const index of [0, 1, 2]) {
            await actions.evaluate((items, i) => items[i]?.focus(), index);
            await expect
              .poll(() =>
                actions.evaluate((items, i) => {
                  const item = items[i];
                  if (!item) return false;
                  const rect = item.getBoundingClientRect();
                  return (
                    document.activeElement === item &&
                    rect.height > 0 &&
                    rect.height <= 44 &&
                    rect.left >= -1 &&
                    rect.right <= innerWidth + 1 &&
                    item.scrollWidth <= item.clientWidth + 1
                  );
                }, index),
              )
              .toBe(true);
          }
        }
      } finally {
        await actions.evaluate((items) => items.forEach((item) => item.remove()));
        await actions.dispose();
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => {
        const decoy = document.createElement('aside');
        decoy.id = 'unrelated-actions';
        const button = decoy.appendChild(document.createElement('button'));
        button.setAttribute('aria-label', 'Workflow actions');
        document.body.prepend(decoy);
      });
      const line = page.locator('[data-sc-substitute-toolbar-line]');
      const selector = line.locator('[data-sc-workflow-selector]');
      for (const [locale, label] of [
        ['en', 'Workflow actions'],
        ['es', 'Acciones del flujo de trabajo'],
        ['en', 'Workflow actions'],
      ] as const) {
        await setting(page, 'Comfy.Locale', locale);
        for (const remount of [false, true]) {
          if (remount) {
            await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
            await expect(
              page.locator(
                '[data-sc-substitute-toolbar-line],[data-sc-workflow-selector],[data-sc-substitute-toolbar]',
              ),
            ).toHaveCount(0);
            const native = page.locator(
              '#graph-canvas-container [data-testid="view-mode-toggle"],#graph-canvas-container [data-testid="subgraph-breadcrumb"] > :not([role="group"]) > button[aria-haspopup="menu"]',
            );
            await expect(native).toHaveAccessibleName(new RegExp(label, 'i'));
            await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
          }
          await expect(line).toHaveCount(1);
          await expect(line).toHaveCSS('height', '44px');
          await expect(line.locator(':scope > .sc-generation-progress')).toHaveCount(1);
          await expect(line.locator('[data-sc-substitute-toolbar]')).toHaveCount(1);
          await expect(selector).toHaveCount(1);
          const workflow = page.locator(
            '[data-sc-workflow-selector][role="group"],[data-sc-workflow-selector]:not([role="group"]) button[aria-haspopup="menu"]',
          );
          await expect(workflow).toHaveAttribute('aria-label', new RegExp(label, 'i'));
          await expect(page.locator('#unrelated-actions button')).toHaveAccessibleName(
            'Workflow actions',
          );
          log.step('language', {
            locale: await appliedSetting(page, 'Comfy.Locale'),
            frame: remount ? 'remounted' : 'kept',
            label: await workflow.getAttribute('aria-label'),
            row: await line.evaluate((row) => getComputedStyle(row).height),
          });
        }
      }
    } finally {
      // A failed run keeps the landmarks and the languages it reached.
      await info.attach('measured-host-state', {
        body: JSON.stringify({ landmarks, conditions: log.conditions }, null, 2),
        contentType: 'application/json',
      });
    }
  },
);

test(
  'the Substitute frame docks a third-party strip below the live workspace and restores its native position',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    const strip = await page.locator('#comfyui-body-top').evaluateHandle((top) => {
      const element = document.createElement('rgthree-progress-bar');
      element.style.height = '16px';
      element.style.display = 'block';
      element.style.position = 'fixed';
      element.style.top = '0';
      element.style.width = '100%';
      element.textContent = 'Third-party extension status';
      top.append(element);
      return element;
    });
    const measure = () =>
      strip.evaluate((element) => {
        const graph = document.getElementById('graph-canvas-container');
        const workspace = graph?.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        const grid = graph?.parentElement;
        const row = (id: string) => {
          const child = document.getElementById(id);
          return child && child.parentElement === grid
            ? getComputedStyle(child).gridRowStart
            : null;
        };
        return {
          height: bounds.height,
          above: !!workspace && bounds.bottom <= workspace.top,
          below: !!workspace && bounds.top >= workspace.bottom,
          visible: bounds.width > 0 && bounds.top >= 0 && bounds.bottom <= innerHeight,
          rows: [
            'comfyui-body-left',
            'comfyui-body-right',
            'graph-canvas-container',
            'comfyui-body-top',
          ].map(row),
        };
      });
    try {
      const native = await measure();
      expect(native, 'Comfy places the extension strip above the graph').toMatchObject({
        height: 16,
        above: true,
        visible: true,
      });
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
      await expect(page.locator('header.sc-substitute-frame')).toBeVisible();
      expect(await strip.evaluate((e) => getComputedStyle(e).position)).toBe('relative');
      const docked = await measure();
      await info.attach('measured-host-state', {
        body: JSON.stringify({ native, docked }),
        contentType: 'application/json',
      });
      expect
        .soft(
          docked,
          'The frame docks the visible extension strip below the graph and both sidebars',
        )
        .toEqual({
          height: 16,
          above: false,
          below: true,
          visible: true,
          rows: ['1', '1', '1', '2'],
        });
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
      expect(
        await measure(),
        'Closing the frame restores native grid placement and strip visibility',
      ).toEqual(native);
      expect(await strip.evaluate((e) => getComputedStyle(e).position)).toBe('fixed');
    } finally {
      await strip.evaluate((element) => element.remove());
      await strip.dispose();
    }
  },
);

test(
  'Substitute application menu opens and frame cleanup restores native controls',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const frame = page.locator('header.sc-substitute-frame');
    await frame.locator('.sc-app-orb[aria-label="Application menu"]').click();
    const open = page.getByRole('menuitem', { name: 'Open workflow', exact: true });
    await expect(open).toBeVisible();
    const opened = await open.isVisible();
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    await expect(frame).toHaveCount(0);
    const lines = page.locator('[data-sc-substitute-toolbar-line]');
    await expect(lines).toHaveCount(0);
    const released = {
      opened,
      frames: await frame.count(),
      lines: await lines.count(),
      menu: await open.isVisible(),
    };
    await observeInstalledBehavior(test.info(), released, released);
    expect(released).toEqual({ opened: true, frames: 0, lines: 0, menu: false });
  },
);

test('the Substitute frame keeps the native queue button, opens and closes its flyout and restores its label', async ({
  loaded: page,
}, info) => {
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
  const toggle = page.getByTestId('queue-overlay-toggle');
  await expect(toggle).toBeVisible();
  const capture = await toggle.evaluateHandle((button) => {
    const parent = button.parentElement;
    return () => ({
      sameButton: document.querySelector('[data-testid="queue-overlay-toggle"]') === button,
      sameParent: button.parentElement === parent,
      label: button.getAttribute('aria-label'),
      pressed: button.getAttribute('aria-pressed'),
      ownedGlyphs: button.querySelectorAll('.sc-generation-queue-glyph').length,
      ownedBadges: button.querySelectorAll('.sc-generation-queue-badge').length,
    });
  });
  const read = () => capture.evaluate((inspect) => inspect());
  const before = await read();
  expect(before.pressed, 'Comfy exposes whether its native queue is open').toMatch(
    /^(false|true)$/,
  );
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  await expect(toggle, 'The queue segment decorates the mounted native button').toHaveAttribute(
    'aria-label',
    'Generation queue',
  );
  const mounted = await read();
  expect
    .soft(mounted)
    .toEqual({ ...before, label: 'Generation queue', ownedGlyphs: 1, ownedBadges: 1 });
  await toggle.click();
  await expect(
    toggle,
    'The retained native button opens the Substitute queue flyout',
  ).toHaveAttribute('aria-expanded', 'true');
  const flyoutOpen = await toggle.getAttribute('aria-expanded');
  const clicked = await read();
  expect(clicked.pressed, 'Opening the Substitute flyout preserves the native dock toggle').toBe(
    before.pressed,
  );
  await toggle.click();
  await expect(toggle, 'Clicking again closes the same queue flyout').toHaveAttribute(
    'aria-expanded',
    'false',
  );
  const flyoutClosed = await toggle.getAttribute('aria-expanded');
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
  await expect(toggle).not.toHaveAttribute('data-sc-generation-queue', '');
  const released = await read();
  await info.attach('measured-host-state', {
    body: JSON.stringify({
      before,
      mounted,
      clicked,
      released,
      flyoutExpanded: [flyoutOpen, flyoutClosed],
    }),
    contentType: 'application/json',
  });
  expect(released, 'Disabling the frame restores the native button in its original parent').toEqual(
    before,
  );
});

test(
  'the application menu opens the native node library by its shown name and closes its panel',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    // The strip button carries its identity as a class before Comfy 1.57 and as a test id from then on.
    const nativeButton = page.locator(
      '.node-library-tab-button, [data-testid="node-library-tab-button"]',
    );
    await expect(nativeButton, 'Comfy mounts the registered node library strip button').toHaveCount(
      1,
    );
    const shownName = await nativeButton.evaluate((element) =>
      (
        element.querySelector('.side-bar-button-label')?.textContent ??
        element.getAttribute('aria-label') ??
        ''
      )
        .replace(/\u00ad/g, '')
        .replace(/\s*\([^)]*\)\s*$/, '')
        .trim(),
    );
    expect(shownName, 'The native strip supplies a translated tab name').toBeTruthy();
    const active = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const manager = Reflect.get(app, 'extensionManager') as {
          sidebarTab: { activeSidebarTabId?: string };
        };
        return manager.sidebarTab.activeSidebarTabId ?? null;
      });
    if ((await active()) === 'node-library') await nativeButton.click();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await page
      .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
      .click();
    const entry = page.getByRole('menuitem', { name: shownName, exact: true });
    await info.attach('measured-host-state', {
      body: JSON.stringify({
        shownName,
        menuEntries: await page.getByRole('menuitem').allTextContents(),
      }),
      contentType: 'application/json',
    });
    await entry.click();
    await expect
      .poll(active, { message: 'Choosing the translated entry activates Comfy’s own node library' })
      .toBe('node-library');
    const panel = page.locator('.side-bar-panel');
    const framed = panel.getByRole('button', { name: 'Close panel', exact: true });
    const native = panel.getByTestId('sidebar-close-button');
    const close = framed.or(native);
    await expect(close, 'The open ordinary sidebar carries one close button').toHaveCount(1);
    const ownButton = (await native.count()) === 0;
    if (ownButton) {
      await expect(framed).toHaveCSS('width', '28px');
      await expect(framed).toHaveCSS('height', '28px');
    }
    await close.click();
    await expect
      .poll(active, { message: 'Closing the frame panel releases the active native tab' })
      .not.toBe('node-library');
    await expect(close).toHaveCount(0);
    if (!ownButton) return;
    // The node library may have no buttons in its header; the model library has.
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const manager = Reflect.get(app, 'extensionManager') as {
        sidebarTab: { toggleSidebarTab(id: string): void };
      };
      manager.sidebarTab.toggleSidebarTab('model-library');
    });
    await expect(framed).toHaveCount(1);
    const [button, actions] = await Promise.all([
      framed.boundingBox(),
      panel.locator('.p-toolbar-end').boundingBox(),
    ]);
    expect(
      actions!.x + actions!.width,
      'The header’s own actions end before the frame’s button',
    ).toBeLessThanOrEqual(button!.x);
    await framed.click();
    await expect(close).toHaveCount(0);
  },
);

test(
  'the page-load observer reports successful, missing and restored extension registration to Comfy',
  { tag: '@browser' },
  async ({ page }, info) => {
    const endpoint = '/sugarcubes/self-update/page-load';
    const entry = (url: URL) => url.pathname === '/extensions/SugarCubes/comfyui/ui.js';
    const posts: unknown[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(endpoint))
        posts.push(request.postDataJSON());
    });
    const visit = async (phase: string, expected: boolean) => {
      const acknowledgement = page.waitForResponse(
        (reply) =>
          reply.request().method() === 'POST' && new URL(reply.url()).pathname.endsWith(endpoint),
        // The acknowledgement follows a whole page load, which a busy host finishes late.
        { timeout: OPERATION_HANG_GUARD_MS },
      );
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const response = await acknowledgement;
      expect(response.ok(), phase + ' reaches the installed page-load route').toBe(true);
      expect(response.request().postDataJSON(), phase).toEqual({ loaded: expected });
      await info.attach('measured-host-state', {
        body: JSON.stringify({ phase, loaded: expected, status: response.status() }),
        contentType: 'application/json',
      });
    };
    await visit('Main extension registered and finished setup', true);
    await page.route(entry, (route) =>
      route.fulfill({ contentType: 'application/javascript', body: 'export {};' }),
    );
    await visit('Independent observer detects a missing main extension', false);
    await page.unroute(entry);
    await visit('Restoring the entry module restores successful reporting', true);
    expect(posts, 'One setup acknowledgement per document').toEqual([
      { loaded: true },
      { loaded: false },
      { loaded: true },
    ]);
  },
);
