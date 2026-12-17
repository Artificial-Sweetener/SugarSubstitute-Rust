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

/** Observe a registered SugarCubes consumer across replacement of live services on the installed Comfy app. */
import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfySettingStore } from '../../../frontend/comfyui/ui/settings/workspace/ComfySettingStore.js';
import type { ComfyAdapter, HostToast } from '../../../frontend/comfyui/ui/core/ComfyAdapter.js';

test('the historical Vue toast fallback mounts exactly one real notification and withdraws it', async ({
  loaded: page,
}, info) => {
  const summary = 'Compatibility fallback notification',
    detail = 'Only the mounted native service received this message';
  const lease = await page.evaluateHandle(
    async ({ summary, detail }) => {
      const root = document.querySelector<
        HTMLElement & { __vue_app__: { config: { globalProperties: { $toast?: HostToast } } } }
      >('#vue-app')!;
      const vue = root.__vue_app__,
        native = vue.config.globalProperties.$toast;
      const module = '/extensions/SugarCubes/comfyui/ui/core/ComfyAdapter.js';
      const { ComfyAdapter: Adapter } = (await import(module)) as {
        ComfyAdapter: typeof ComfyAdapter;
      };
      if (typeof native?.add !== 'function') return { available: false, remove: () => {} };
      // Reconstruct the historical access path to the host's mounted service on this isolated page.
      const options = { app: {}, window: { comfyAPI: { vueApp: vue } } } as ConstructorParameters<
        typeof Adapter
      >[0];
      const toast = new Adapter(options).getToast();
      if (!toast)
        throw Error(
          'S93: the historical Vue binding exposes a native toast, but the SugarCubes adapter returned no service',
        );
      const message = { summary, detail, severity: 'info', life: 60000 };
      toast.add(message);
      return { available: true, remove: () => toast.remove?.(message) };
    },
    { summary, detail },
  );
  try {
    const available = await lease.evaluate((x) => x.available);
    if (!available) {
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({
          unavailableBehaviors: ['S93'],
          capability:
            'The installed Vue application has no native $toast.add service for the historical access path',
        }),
      });
      return;
    }
    const title = page.getByText(summary, { exact: true }),
      body = page.getByText(detail, { exact: true });
    await expect(
      title,
      'S93: one native notification shows the exact historical-service title',
    ).toHaveCount(1);
    await expect(body, 'S93: the mounted notification shows the exact detail').toBeVisible();
    const shown = await title.count();
    await lease.evaluate((x) => x.remove());
    await expect(
      title,
      'S93: invoking the installed removal method withdraws that notification',
    ).toHaveCount(0);
    await observeInstalledBehavior(
      info,
      { summary, detail, shown, remaining: await title.count() },
      { shown, remaining: 0 },
    );
  } finally {
    await lease.dispose();
  }
});

for (const store of ['command', 'queue'] as const) {
  test(
    'the installed ' + store + ' store lookup follows a native Pinia replacement and restoration',
    async ({ loaded: page }, info) => {
      const actual = await page.evaluate(async (store) => {
        interface NativeStore {
          getCommand?(id: string): object;
          activeJobsCount?: number;
        }
        const root = document.querySelector<
          HTMLElement & {
            __vue_app__: {
              config: { globalProperties: { $pinia: { _s: Map<string, NativeStore> } } };
            };
          }
        >('#vue-app')!;
        const map = root.__vue_app__.config.globalProperties.$pinia._s,
          original = map.get(store);
        if (!original)
          throw Error('S94: installed Pinia did not register the native ' + store + ' store');
        const module = '/extensions/SugarCubes/comfyui/ui/core/ComfyPiniaStores.js';
        const { mountedComfyStore } = (await import(module)) as {
          mountedComfyStore(root: Element, name: string): NativeStore;
        };
        const read = () => mountedComfyStore(root, store);
        const probe = (candidate: NativeStore) =>
          store === 'command'
            ? !!candidate.getCommand?.('Comfy.ClearWorkflow')
            : typeof candidate.activeJobsCount === 'number';
        const before = read(),
          accesses: string[] = [];
        const replacement = new Proxy(original, {
          get(target, key) {
            if (key === 'getCommand' || key === 'activeJobsCount') accesses.push(String(key));
            return Reflect.get(target, key, target);
          },
        });
        try {
          map.set(store, replacement);
          const during = read();
          const usable = probe(during);
          map.set(store, original);
          return {
            initiallyNative: before === original,
            usableBefore: probe(before),
            replacementUsed: during === replacement,
            usable,
            accesses,
            restored: read() === original,
          };
        } finally {
          map.set(store, original);
        }
      }, store);
      await observeInstalledBehavior(info, { store, actual }, actual);
      expect(
        actual,
        'S94: the ' +
          store +
          ' boundary uses the current mounted native store on each lookup and restores the original receiver',
      ).toMatchObject({
        initiallyNative: true,
        usableBefore: true,
        replacementUsed: true,
        usable: true,
        accesses: [store === 'command' ? 'getCommand' : 'activeJobsCount'],
        restored: true,
      });
    },
  );
}

test('a SugarCubes settings consumer registers with the replacement UI registry and follows its native change events', async ({
  loaded: page,
}, info) => {
  const actual = await page.evaluate(async () => {
    const appUrl = '/scripts/app.js';
    const { app } = (await import(appUrl)) as {
      app: { ui: { settings: EventTarget & { addSetting(definition: object): unknown } } };
    };
    const url = '/extensions/SugarCubes/comfyui/ui/settings/workspace/ComfySettingStore.js';
    const { ComfySettingStore: Store } = (await import(url)) as {
      ComfySettingStore: typeof ComfySettingStore;
    };
    const registry = app.ui.settings,
      consumer = new Store(app);
    const descriptor = Object.getOwnPropertyDescriptor(app.ui, 'settings');
    const id = 'SugarCompatibility.RegistryProbe',
      registered: string[] = [],
      received: string[] = [];
    const events = new EventTarget();
    const replacement = new Proxy(registry, {
      get(target, key) {
        if (key === 'addSetting')
          return (definition: { id: string }) => {
            registered.push(definition.id);
            return registry.addSetting(definition);
          };
        if (key === 'addEventListener' || key === 'removeEventListener' || key === 'dispatchEvent')
          return events[key].bind(events);
        const member = Reflect.get(target, key, target);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });
    const previous = consumer.subscribe(id, () => received.push('original'));
    let current: (() => void) | undefined;
    try {
      Object.defineProperty(app.ui, 'settings', { value: replacement, configurable: true });
      consumer.register({
        id,
        name: 'Compatibility registry probe',
        type: 'hidden',
        defaultValue: 'native default',
      });
      received.length = 0;
      current = consumer.subscribe(id, () => received.push('replacement'));
      replacement.dispatchEvent(new CustomEvent(id + '.change'));
      registry.dispatchEvent(new CustomEvent(id + '.change'));
      current();
      current = undefined;
      replacement.dispatchEvent(new CustomEvent(id + '.change'));
      return {
        registered,
        received,
        defaultValue: consumer.get(id),
        definitions: consumer.definitions().filter((x) => x.id === id).length,
      };
    } finally {
      current?.();
      previous();
      if (descriptor) Object.defineProperty(app.ui, 'settings', descriptor);
      else Reflect.deleteProperty(app.ui, 'settings');
    }
  });
  await observeInstalledBehavior(info, actual, actual);
  expect(
    actual,
    'S95: registration reaches the replacement registry once, its real definition is readable, and subscriptions detach only their own native listener',
  ).toEqual({
    registered: ['SugarCompatibility.RegistryProbe'],
    received: ['replacement', 'original'],
    defaultValue: 'native default',
    definitions: 1,
  });
});

async function openSettings(page: Page) {
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  await page
    .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
    .click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  return page.getByTestId('settings-dialog').locator('.sc-sw[data-mode="frame"]');
}

test('the settings Controls page follows successive native keybindings for the same SugarCubes command', async ({
  loaded: page,
}, info) => {
  const lease = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const { settings } = (
      app as unknown as {
        ui: {
          settings: {
            getSettingValue(key: string): unknown;
            setSettingValue(key: string, v: unknown): Promise<void>;
          };
        };
      }
    ).ui;
    const key = 'Comfy.Keybinding.NewBindings';
    const original = settings.getSettingValue(key);
    const retained = (Array.isArray(original) ? original : []).filter(
      (x) => x.commandId !== 'SugarCubes.ToggleConsole',
    );
    return {
      // The chord Comfy holds for the command at this moment.
      stored: () => {
        const bindings = settings.getSettingValue(key);
        const held = (Array.isArray(bindings) ? bindings : []).find(
          (x) => x.commandId === 'SugarCubes.ToggleConsole',
        );
        const combo = held?.combo ?? {};
        return {
          key: combo.key ?? null,
          ctrl: Boolean(combo.ctrl),
          shift: Boolean(combo.shift),
          alt: Boolean(combo.alt),
        };
      },
      set: (replacement: boolean) =>
        settings.setSettingValue(key, [
          ...retained,
          {
            commandId: 'SugarCubes.ToggleConsole',
            combo: replacement
              ? { key: 'F7', ctrl: false, shift: true, alt: true, meta: false }
              : { key: 'u', ctrl: true, shift: false, alt: false, meta: false },
          },
        ]),
      restore: () => settings.setSettingValue(key, original),
    };
  });
  try {
    await lease.evaluate((x) => x.set(false));
    const workspace = await openSettings(page);
    await workspace.getByRole('button', { name: 'Controls', exact: true }).click();
    const row = workspace.locator('[data-row="controls.keyboard.console"]');
    await expect(
      row,
      'P23: opening Controls shows the binding Comfy currently stores for Toggle Console',
    ).toContainText('Ctrl+U');
    const first = await row.innerText();
    const log = new ConditionLog();
    const shown = async () =>
      log.step('rebinding', {
        stored: await lease.evaluate((x) => x.stored()),
        shown: await row.locator('.sc-sw-status').innerText(),
      });
    await shown();
    await lease.evaluate((x) => x.set(true));
    await expect(
      row,
      'P23: changing the native binding again updates the same mounted shortcut row',
    ).toContainText('Alt+Shift+F7');
    const second = await row.innerText();
    await expect(row).not.toContainText('Ctrl+U');
    await shown();
    await observeInstalledBehavior(
      info,
      { first, second, conditions: log.conditions },
      {
        first: first.includes('Ctrl+U'),
        second: second.includes('Alt+Shift+F7'),
        stale: second.includes('Ctrl+U'),
      },
    );
  } finally {
    await lease.evaluate((x) => x.restore());
    await lease.dispose();
  }
});

test(
  'registered native setting categories preserve typed option values and unprefixed native color storage',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const read = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const { settings: native } = (
        app as unknown as {
          ui: {
            settings: {
              addSetting(d: object): unknown;
              getSettingValue(id: string): unknown;
            };
          };
        }
      ).ui;
      const category = ['Compatibility Controls', 'Native Values'];
      native.addSetting({
        id: 'SugarCompatibility.TypedChoice',
        name: 'Native typed choice',
        category,
        type: 'combo',
        defaultValue: 12,
        options: [
          { text: 'Twelve', value: 12 },
          { text: 'Thirty four', value: 34 },
        ],
      });
      native.addSetting({
        id: 'SugarCompatibility.NativeColor',
        name: 'Native stored color',
        category,
        type: 'color',
        defaultValue: '2b3c4d',
      });
      return () => ({
        choice: native.getSettingValue('SugarCompatibility.TypedChoice'),
        color: native.getSettingValue('SugarCompatibility.NativeColor'),
      });
    });
    const workspace = await openSettings(page);
    const nav = workspace.getByRole('button', { name: 'Compatibility Controls', exact: true });
    await expect(
      nav,
      'settings-native-categories: both native controls appear under their supplied category',
    ).toBeVisible();
    await nav.click();
    await expect(workspace.getByText('Native Values', { exact: true })).toBeVisible();
    const choice = workspace.locator('[data-row="SugarCompatibility.TypedChoice"] select');
    const color = workspace.locator(
      '[data-row="SugarCompatibility.NativeColor"] input[type=color]',
    );
    await expect(
      choice,
      'settings-native-categories: the stored numeric default selects the labeled native option',
    ).toHaveValue('12');
    await expect(
      color,
      'settings-native-categories: the six native hex digits render with the HTML color prefix',
    ).toHaveValue('#2b3c4d');
    await choice.selectOption({ label: 'Thirty four' });
    await color.fill('#a6b7c8');
    await color.dispatchEvent('change');
    const actual = () => read.evaluate((fn) => fn());
    await expect
      .poll(actual, {
        message:
          'settings-native-categories: selecting and editing the controls preserves the numeric type and six-digit native color',
      })
      .toEqual({ choice: 34, color: 'a6b7c8' });
    await observeInstalledBehavior(
      info,
      { category: await nav.innerText(), stored: await actual() },
      await actual(),
    );
    await read.dispose();
  },
);
