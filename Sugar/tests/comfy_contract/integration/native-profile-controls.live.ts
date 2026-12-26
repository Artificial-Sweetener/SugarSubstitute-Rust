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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { setting } from '../support/NativeWorkflow.js';

async function mountComfyControl(page: Page, kind: 'select' | 'checkbox') {
  return page.evaluate(async (kind) => {
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { FormModal }: typeof import('../../../frontend/comfyui/ui/dialogs/FormModal.js') =
      await import(base + 'dialogs/FormModal.js');
    const form = new FormModal({
      adapter: { getDocument: () => document, getWindow: () => window },
    });
    void form.open({
      title: 'Native field preferences',
      fields: [{ key: 'name', label: 'Profile name' }],
      confirmLabel: 'Save',
      cancelLabel: 'Cancel',
    });
    const dialog = document.querySelector<HTMLElement>(
      '.sugarcubes-modal-overlay.is-visible [role=dialog]',
    )!;
    const target = document.createElement('div');
    target.dataset.compatibilityControl = kind;
    dialog.querySelector('.p-dialog-content')!.append(target);
    const urls = performance
      .getEntriesByType('resource')
      .map((x) => x.name)
      .filter((x) => x.includes('/assets/') && x.endsWith('.js'));
    const prime = urls.find((u) => u.includes('/vendor-primevue-'));
    // PrimeVue's control where its chunk still has one; the chunk outlived its Select and
    // Checkbox on some versions. Otherwise the host's own, whose select was named SingleSelect
    // before it was AppSingleSelect.
    const own = kind === 'select' ? ['AppSingleSelect', 'SingleSelect'] : ['Checkbox'];
    const entry = document.querySelector<HTMLScriptElement>(
      'script[type=module][src*="/assets/"]',
    )?.src;
    // Vite's installed entry contains the actual hashed names of lazy controls.
    const entrySource = entry ? await (await fetch(entry)).text() : '';
    const locate = (filename: string): string | undefined => {
      const loaded = urls.find((u) => u.includes('/' + filename + '-'));
      if (loaded || !entry) return loaded;
      const dep = entrySource.match(new RegExp('(?:\\./|assets/)(' + filename + '-[\\w-]+\\.js)'));
      return dep ? new URL(dep[1]!, entry).href : undefined;
    };
    const candidates = [
      { url: prime, name: kind === 'select' ? 'Select' : 'Checkbox', single: false },
      ...own.map((name) => ({ url: locate(name), name, single: true })),
    ];
    let url: string | undefined;
    let name = own[0]!;
    let component: { name?: string; __name?: string } | null = null;
    for (const candidate of candidates) {
      if (!candidate.url) continue;
      const exports = Object.values(await import(candidate.url)) as {
        name?: string;
        __name?: string;
      }[];
      const found =
        exports.find((c) => c?.name === candidate.name || c?.__name === candidate.name) ??
        (candidate.single && exports.length === 1 ? exports[0] : null);
      url ??= candidate.url;
      if (!found) continue;
      [url, name, component] = [candidate.url, candidate.name, found];
      break;
    }
    if (!url) return { available: false, component: name, asset: null };
    if (!component) return { available: false, component: name, asset: url };
    const {
      loadComfyVueRenderRuntime,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js') =
      await import(base + 'surface/ComfyRuntimeModuleLoader.js');
    const rt = await loadComfyVueRenderRuntime(document);
    const items = [
      { name: 'First native mode', value: 'first' },
      { name: 'Second native mode', value: 'second' },
    ];
    const props =
      kind === 'checkbox'
        ? { binary: true, modelValue: true, ariaLabel: 'Native enabled setting' }
        : {
            modelValue: 'first',
            options: items,
            optionLabel: 'name',
            optionValue: 'value',
            accessibleLabel: 'Native mode',
            label: 'Native mode',
          };
    const v = rt.h(component, props) as { appContext: unknown };
    v.appContext = Reflect.get(document.querySelector('#vue-app')!, '__vue_app__')._context;
    rt.render(v, target);
    return { available: true, component: name, asset: new URL(url).pathname };
  }, kind);
}

test(
  'the installed choice popup receives the first Escape and the owning SugarCubes form receives the second',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const native = await mountComfyControl(page, 'select');
    const dialog = page.getByRole('dialog', { name: 'Native field preferences' });
    const control = dialog.locator('[data-compatibility-control=select]');
    const trigger = control.getByRole('combobox').or(control.getByRole('button')).first();
    if (await trigger.isVisible()) await trigger.click();
    const choice = page
      .getByRole('option', { name: 'Second native mode' })
      .or(page.getByText('Second native mode', { exact: true }))
      .first();
    const opened = await choice.isVisible();
    await page.keyboard.press('Escape');
    await expect(choice)
      .toBeHidden()
      .catch(() => {});
    const first = { dialog: await dialog.isVisible(), choice: await choice.isVisible() };
    await page.keyboard.press('Escape');
    await expect(dialog)
      .toBeHidden()
      .catch(() => {});
    const second = await dialog.isVisible();
    const outcome = { native: native.available, opened, first, second };
    await observeInstalledBehavior(info, { component: native, ...outcome }, outcome);
    expect(
      outcome,
      'The installed portal consumes exactly one Escape before the form cancels on the second key',
    ).toEqual({
      native: true,
      opened: true,
      first: { dialog: true, choice: false },
      second: false,
    });
  },
);

test(
  'a pressed installed checked control paints its box and border with the chosen accent',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    const native = await mountComfyControl(page, 'checkbox');
    const control = page.locator('[data-compatibility-control=checkbox]');
    const box = control.locator('.p-checkbox-box,[data-slot=checkbox]').first();
    // The press must not move keyboard focus: an engine drops the pressed state of a control
    // when focus moves to it from the dialog's text field during the press.
    await control.locator('input[type=checkbox],[data-slot=checkbox]').first().focus();
    const receipts = [];
    for (const accent of ['#2573ba', '#b84071']) {
      await setting(page, 'SugarCubes.Appearance.AccentColor', accent);
      const sample = () =>
        control.evaluate((el) => {
          const box = el.querySelector<HTMLElement>('.p-checkbox-box,[data-slot=checkbox]');
          const field = el.querySelector<HTMLInputElement>('input[type=checkbox]');
          const target = box?.closest<HTMLElement>('.p-checkbox,[data-slot=checkbox]');
          const ref = document.createElement('span');
          ref.style.color = 'var(--sc-accent-checkbox-pressed)';
          el.append(ref);
          const token = getComputedStyle(ref).color;
          ref.remove();
          // Under reduced motion Comfy gives every element a near-instant transition, and an
          // engine may report the colour the box is leaving until that transition has ended.
          if (box) {
            void getComputedStyle(box).backgroundColor;
            for (const animation of box.getAnimations()) animation.finish();
          }
          return {
            token,
            checked: field?.checked ?? target?.getAttribute('aria-checked') === 'true',
            active: target?.matches(':active') ?? false,
            background: box ? getComputedStyle(box).backgroundColor : null,
            border: box ? getComputedStyle(box).borderTopColor : null,
          };
        });
      // The press lands on the box once it has stopped moving: two reads of its place agree.
      let area = await box.boundingBox();
      await expect
        .poll(async () => {
          const next = await box.boundingBox();
          const settled = JSON.stringify(next) === JSON.stringify(area);
          area = next;
          return settled;
        })
        .toBe(true);
      if (area) {
        await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
        await page.mouse.down();
        // The press reaches the page a moment after the call returns in some engines.
        await expect
          .poll(async () => (await sample()).active, { message: 'The held press is active' })
          .toBe(true)
          .catch(() => {});
      }
      const held = await sample();
      if (area) {
        await page.mouse.move(1, 1);
        await page.mouse.up();
      }
      receipts.push({ accent, held });
    }
    const outcome = {
      mounted: native.available,
      different: receipts[0]!.held.token !== receipts[1]!.held.token,
      states: receipts.map(({ held }) => ({
        checked: held.checked,
        active: held.active,
        fill: held.background === held.token,
        border: held.border === held.token,
      })),
    };
    await observeInstalledBehavior(info, { native, receipts }, outcome);
    expect(
      outcome,
      'Both chosen accents drive the pressed background and border of the actual checked native component',
    ).toEqual({
      mounted: true,
      different: true,
      states: [0, 1].map(() => ({ checked: true, active: true, fill: true, border: true })),
    });
  },
);

test('a named native user preset reopens with the same contents only in its owning Comfy account', async ({
  loaded: page,
  request,
}, info) => {
  const mode = await request.post('/api/sugar-test-host/profile-mode');
  expect(mode.ok(), 'Disposable Comfy profile mode starts').toBe(true);
  const { token } = await mode.json();
  try {
    const users: string[] = [];
    for (const label of ['Author', 'Neighbor']) {
      const response = await request.post('/api/users', {
        data: { username: label + '-' + crypto.randomUUID() },
      });
      expect(response.ok()).toBe(true);
      users.push(await response.json());
    }
    const details = await page.evaluate(async (users) => {
      const { api } = await import('/scripts/api.js');
      const client = api as typeof api & { user: string };
      const original = client.user;
      const dir = '/extensions/SugarCubes/comfyui/ui/editor_actions/';
      const {
        ComfyPresetRepository,
      }: typeof import('../../../frontend/comfyui/ui/editor_actions/infrastructure/ComfyPresetRepository.js') =
        await import(dir + 'infrastructure/ComfyPresetRepository.js');
      const {
        UserPresetLibrary,
      }: typeof import('../../../frontend/comfyui/ui/editor_actions/application/UserPresetLibrary.js') =
        await import(dir + 'application/UserPresetLibrary.js');
      const library = () =>
        new UserPresetLibrary(
          new ComfyPresetRepository((url, init) => api.fetchApi(url, init)),
          () => crypto.randomUUID().replaceAll('-', ''),
          () => new Date().toISOString(),
        );
      const label = 'Épreuve – portrait';
      const payload = { steps: 31, cfg: 6.25 };
      try {
        client.user = users[0]!;
        const first = library();
        await first.saveNode(label, 'KSampler', payload, {
          scope: 'global',
          provider: null,
          key: 'global',
          label: 'Global',
        });
        const path = '/userdata/' + encodeURIComponent('sugar/presets.json');
        const firstRaw = await api.fetchApi(path);
        const raw = await firstRaw.json();
        client.user = users[1]!;
        const neighbor = library();
        await neighbor.prepare();
        const other = await api.fetchApi(path);
        client.user = users[0]!;
        const reopened = library();
        await reopened.prepare();
        return {
          raw,
          stored: first.current(),
          reopened: reopened.current(),
          neighbor: neighbor.current(),
          statuses: [firstRaw.status, other.status],
        };
      } finally {
        client.user = original;
      }
    }, users);
    const outcome = {
      same:
        JSON.stringify(details.stored) === JSON.stringify(details.reopened) &&
        JSON.stringify(details.stored) === JSON.stringify(details.raw.presets),
      data: details.reopened.map((x) => [x.label, x.kind, x.payload]),
      neighbor: details.neighbor,
      statuses: details.statuses,
    };
    await observeInstalledBehavior(info, details, outcome);
    expect(
      outcome,
      'A new library reads the exact named record from the active native user file and the other account sees a missing file',
    ).toEqual({
      same: true,
      data: [
        [
          'Épreuve – portrait',
          'node_inputs',
          { node_type: 'KSampler', inputs: { steps: 31, cfg: 6.25 } },
        ],
      ],
      neighbor: [],
      statuses: [200, 404],
    });
  } finally {
    expect((await request.delete('/api/sugar-test-host/profile-mode/' + token)).ok()).toBe(true);
  }
});
