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
/** Replay host-facing registration and stylesheet matches on a deterministic native scene. */
import { readFile } from 'node:fs/promises';
import { expect, expectAppearance, test } from '../support/LiveComfy.js';
import { loadWorkflow, setting } from '../support/NativeWorkflow.js';
import type { Page } from '@playwright/test';

/** Record the exact owned stylesheet and selector whenever it binds to the Comfy scene. */
async function matchedRules(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(() => {
    const sheets: Record<string, string[]> = {};
    for (const sheet of document.styleSheets) {
      const owner = sheet.ownerNode;
      if (!(owner instanceof HTMLElement) || !/^(?:sugarcubes-|sc-)/.test(owner.id)) continue;
      const matched = new Set<string>();
      const visit = (rules: CSSRuleList): void => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) continue;
          if (rule instanceof CSSGroupingRule) visit(rule.cssRules);
          if (!(rule instanceof CSSStyleRule)) continue;
          const selector = rule.selectorText;
          if (/:hover|:active|:focus|:has\(:focus/.test(selector)) continue;
          if (document.querySelector(selector)) matched.add(selector);
        }
      };
      visit(sheet.cssRules);
      if (matched.size) sheets[owner.id] = [...matched].sort();
    }
    return Object.fromEntries(Object.entries(sheets).sort(([a], [b]) => a.localeCompare(b, 'en')));
  });
}

test('Comfy registers the full SugarCubes command, menu, lifecycle and settings surface', async ({
  loaded: page,
}) => {
  const facts = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & {
      extensions: { name: string; menuCommands?: { path: string[]; commands: string[] }[] }[];
      extensionManager: {
        command: { commands: { id: string; label: string }[] };
        setting: { settings: Record<string, { type?: unknown; defaultValue?: unknown }> };
      };
    };
    return {
      extensions: host.extensions
        .filter((ext) => ext.name.startsWith('SugarCubes.'))
        .map((ext) => ({
          name: ext.name,
          hooks: Object.keys(ext)
            .filter((key) => typeof Reflect.get(ext, key) === 'function')
            .sort(),
          menus: ext.menuCommands ?? [],
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en')),
      commands: host.extensionManager.command.commands
        .filter((item) => item.id.startsWith('SugarCubes.'))
        .map(({ id, label }) => ({ id, label }))
        .sort((a, b) => a.id.localeCompare(b.id, 'en')),
      settings: Object.fromEntries(
        Object.entries(host.extensionManager.setting.settings)
          .filter(([id]) => id.startsWith('SugarCubes.'))
          .sort(([a], [b]) => a.localeCompare(b, 'en'))
          .map(([id, setting]) => [
            id,
            {
              type: typeof setting.type === 'function' ? 'custom' : setting.type,
              default: setting.defaultValue,
            },
          ]),
      ),
    };
  });
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(facts),
  });
  expect(facts.commands.map((c) => c.id)).toContain('SugarCubes.SaveSugarScript');
  expect(facts.settings).toHaveProperty(['SugarCubes.Appearance.VisualStyle']);
  expect(JSON.stringify(facts, null, 2)).toMatchSnapshot('extension-registration.json');
});

test('the native command registry retains the actions used by the Substitute frame and Cube editor', async ({
  loaded: page,
}) => {
  const inventory = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const entries = inventory['frontend/comfyui/ui/core/ComfyCommandIds.ts'] ?? [];
  const prefix = 'module, endpoint or setting ';
  const ids = entries
    .filter((entry) => entry.startsWith(prefix + 'Comfy.'))
    .map((entry) => entry.slice(prefix.length))
    .sort();
  expect(ids, 'The contract includes the native blank-workflow and save commands').toEqual(
    expect.arrayContaining(['Comfy.NewBlankWorkflow', 'Comfy.SaveWorkflow']),
  );
  const bindings = await page.evaluate(async (ids) => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      extensionManager: { command: { commands: { id: string; function?: unknown }[] } };
    };
    const commands = host.extensionManager.command.commands;
    return Object.fromEntries(
      ids.map((id) => [
        id,
        commands.filter((entry) => entry.id === id).map((entry) => typeof entry.function),
      ]),
    );
  }, ids);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(bindings),
    contentType: 'application/json',
  });
  expect(JSON.stringify(bindings, null, 2)).toMatchSnapshot('native-command-bindings.json');
});

test(
  'owned styles still match the native graph, Substitute frame and application menu',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await loadWorkflow(page);
    await expect(page.locator('.lg-node[data-sc-style-node]')).toBeVisible();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await page
      .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
      .click();
    await expect(page.getByRole('menuitem', { name: 'Open workflow', exact: true })).toBeVisible();
    const menu = page.getByRole('menu', { name: 'Application menu', exact: true });
    await expect(
      menu.getByRole('menuitem', { name: 'Workflow start page', exact: true }),
    ).toBeVisible();
    await expectAppearance(menu, 'application-menu');
    const { 'sugarcubes-context-menu-styles': menuStyles, ...bindings } = await matchedRules(page);
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({ menuStyles, bindings }),
      contentType: 'application/json',
    });
    expect(menuStyles).toEqual([
      'fluent-menu-list.sc-context-menu',
      'fluent-menu-list.sc-context-menu fluent-menu-item',
    ]);
    // Keep every reviewed host binding and require the shared focus rule to cover both edit frames.
    const expected = JSON.parse(
      await readFile(test.info().snapshotPath('native-style-selectors.json'), 'utf8'),
    ) as Record<string, string[]>;
    const appearance = expected['sugarcubes-native-appearance']!;
    const ring = appearance.filter((rule) =>
      rule.endsWith(':first-child:has(> [data-sc-boolean-segments])'),
    );
    expect(ring).toHaveLength(1);
    const editFrames =
      '[data-sc-style-edit-frame], :has(> [data-sc-style-edit-frame] > :is(input, textarea))';
    expected['sugarcubes-native-appearance'] = appearance
      .map((rule) => (rule === ring[0] ? editFrames + ', ' + rule : rule))
      .sort();

    const corner = page.getByTestId('topbar-comfy-menu-corner');
    if (await corner.count()) {
      await expect(corner).toHaveCSS('display', 'none');
      const frame = expected['sugarcubes-substitute-frame']!;
      frame.push(
        ':root[data-sc-substitute-frame] [data-testid="topbar-comfy-menu-corner"]:has(~ .sc-substitute-frame)',
      );
      frame.sort();
    }
    expect(bindings).toHaveProperty(['sugarcubes-accent-theme']);
    expect(bindings).toHaveProperty(['sugarcubes-substitute-frame']);
    expect(bindings).toEqual(expected);
  },
);
