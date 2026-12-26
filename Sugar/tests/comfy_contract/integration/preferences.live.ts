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
/** Exercise persisted settings through Comfy's registry, native dialog and running workspace. */
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { expectSugarLoaded } from '../support/BrowserStartup.js';
import { test, expect } from '../support/LiveComfy.js';
import { command, importIntoBlank, setting } from '../support/NativeWorkflow.js';

test(
  'masonry preferences preserve the stack width, packed card inset and visibility when reopened',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const compact = 'SugarCubes.Masonry.CompactStack';
    const packed = 'SugarCubes.Appearance.CompactMasonry';
    const visible = 'SugarCubes.Masonry.CubeStack';
    await setting(page, 'SugarCubes.Appearance.SubstituteFrame', false);
    await setting(page, 'SugarCubes.Appearance.PluginMode', false);
    await setting(page, compact, false);
    await setting(page, packed, false);
    await setting(page, visible, true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Studio',
    );
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    const rail = page.locator('.sc-cube-stack-host');
    const toggle = () => command(page, 'SugarCubes.ToggleMasonry');
    const layout = async (phase: string, width: number, packedCards: boolean, shown: boolean) => {
      await expect(masonry, phase).toBeVisible();
      if (shown) await expect(rail, phase).toBeVisible();
      else await expect(rail, phase).toBeHidden();
      const measure = () =>
        masonry.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            reserved: style.getPropertyValue('--sc-masonry-stack-width').trim(),
            flushRight: style.paddingRight === '0px',
            flushTop: style.paddingTop === '0px',
          };
        });
      await expect.poll(measure, { message: phase }).toEqual({
        reserved: String(width) + 'px',
        flushRight: packedCards,
        flushTop: packedCards,
      });
      await info.attach('measured-host-state', {
        body: JSON.stringify({ phase, shown, ...(await measure()) }),
        contentType: 'application/json',
      });
    };
    await toggle();
    await layout(
      'Expanded floating stack reserves its width beside spaced cards',
      230,
      false,
      true,
    );
    await setting(page, compact, true);
    await layout('Icon-only stack keeps the floating card insets', 82, false, true);
    await setting(page, packed, true);
    await layout('Packing removes card insets and gives the icon rail one tile', 46, true, true);
    await setting(page, compact, false);
    await layout('Packed expanded stack reserves the full label width', 224, true, true);
    await setting(page, visible, false);
    await layout('Hiding the stack returns all its width to cards', 0, true, false);
    await toggle();
    await expect(masonry).toBeHidden();
    await toggle();
    await layout('Reopening retains packed cards and a hidden stack', 0, true, false);
    await setting(page, visible, true);
    await setting(page, packed, false);
    await layout('Restoring both preferences restores the initial layout', 230, false, true);
  },
);

test(
  'plain Comfy settings persist the selected accent and restore its rendered swatch after reload',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const dialog = page.getByTestId('settings-dialog');
    const workspace = dialog.locator('.sc-sw[data-mode="page"]');
    const picker = workspace.locator('input[type="color"]');
    const swatch = workspace.locator('.sc-accent-swatch');
    const key = 'SugarCubes.Appearance.AccentColor';
    const openAppearance = async () => {
      await command(page, 'Comfy.ShowSettingsDialog');
      await expect(dialog).toBeVisible();
      if (!(await workspace.isVisible())) {
        await dialog
          .locator('[data-nav-id]')
          .filter({ hasText: /^SugarCubes$/i })
          .click();
      }
      await expect(
        workspace,
        'Comfy renders SugarCubes inside its custom setting row',
      ).toBeVisible();
      await workspace.getByRole('searchbox', { name: 'Search settings' }).fill('Accent color');
      await workspace.getByText('Accent color', { exact: true }).click();
      await expect(workspace.getByRole('button', { name: 'Choose accent color' })).toBeVisible();
    };
    const stored = async () => {
      const response = await request.get('/api/settings');
      expect(response.ok()).toBe(true);
      const settings = (await response.json()) as Record<string, unknown>;
      return settings[key];
    };
    const previous = await stored();
    try {
      await openAppearance();
      await picker.evaluate((element) => {
        const input = element as HTMLInputElement;
        input.value = '#176db3';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await expect(swatch).toHaveCSS('background-color', 'rgb(23, 109, 179)');
      await expect
        .poll(stored, { message: 'Comfy persists the chosen accent in the user profile' })
        .toBe('#176db3');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expectSugarLoaded(page);
      await openAppearance();
      await expect(swatch, 'The reloaded user profile paints the saved swatch').toHaveCSS(
        'background-color',
        'rgb(23, 109, 179)',
      );
      await expect(workspace.locator('.sc-accent-hex')).toHaveText('#176db3');
      await info.attach('measured-host-state', {
        body: JSON.stringify({
          stored: await stored(),
          swatch: await swatch.evaluate((el) => getComputedStyle(el).backgroundColor),
        }),
        contentType: 'application/json',
      });
    } finally {
      await setting(page, key, typeof previous === 'string' ? previous : '#479ef5');
    }
  },
);

test(
  'release notes remember the current version, show the prior version once and preserve other products',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const key = 'SugarCubes.WhatsNew.SeenVersions';
    const identity = await request.get('/api/sugarcubes/release-notes');
    await expect(identity).toBeOK();
    const { product, currentVersion } = (await identity.json()) as {
      product: string;
      currentVersion: string;
    };
    expect(currentVersion).toMatch(/^\d+\.\d+\.\d+/);
    const read = async () => {
      const reply = await request.get('/api/settings');
      await expect(reply).toBeOK();
      return ((await reply.json()) as Record<string, Record<string, string>>)[key];
    };
    const seed = async (value: Record<string, string>) => {
      await expect(await request.post('/api/settings', { data: { [key]: value } })).toBeOK();
    };
    const reload = async () => {
      const response = page.waitForResponse(
        (reply) =>
          new URL(reply.url()).pathname.endsWith('/sugarcubes/release-notes') && reply.ok(),
        // The request follows a whole page load, which a busy host finishes late.
        { timeout: OPERATION_HANG_GUARD_MS },
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      await response;
      await expectSugarLoaded(page);
    };
    const oldVersion = '0.0.1';
    const other = { 'Canary peer': '3.2.1' };
    const expected = { ...other, [product]: currentVersion };
    const notes = page.locator('.sugarcubes-whats-new-dialog');
    const previous = await read();
    let requests = 0;
    await page.route('**/sugarcubes/release-notes/notes?*', async (route) => {
      requests++;
      expect(new URL(route.request().url()).searchParams.get('since')).toBe(oldVersion);
      await route.fulfill({
        json: {
          schema: 1,
          omitted: 0,
          releases: [{ version: currentVersion, notes: 'Canary release note' }],
        },
      });
    });
    try {
      await seed(other);
      await reload();
      await expect.poll(read).toEqual(expected);
      await expect(notes, 'First use records the running version silently').toBeHidden();
      await seed({ ...other, [product]: oldVersion });
      await reload();
      await expect(
        notes.getByRole('heading', {
          name: product + ', updated from ' + oldVersion + ' to ' + currentVersion,
        }),
      ).toBeVisible();
      await expect(notes.getByText('Canary release note')).toBeVisible();
      await expect.poll(read).toEqual(expected);
      await notes.getByRole('button', { name: 'Close', exact: true }).click();
      await reload();
      await expect(notes, 'The same version does not reopen release notes').toBeHidden();
      expect(requests, 'Only the upgrade requests release notes').toBe(1);
      await info.attach('measured-host-state', {
        body: JSON.stringify({
          seen: await read(),
          previousVersion: oldVersion,
          noteRequests: requests,
        }),
        contentType: 'application/json',
      });
    } finally {
      await seed(previous ?? {});
    }
  },
);
