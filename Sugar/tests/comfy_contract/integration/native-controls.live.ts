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
/** Exercise host-facing control presentation in the installed frontend. */
import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

test(
  'Cube activation retains its native switch geometry, focus and checked presentation',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const state = await page.evaluate(async () => {
      const url = '/extensions/SugarCubes/comfyui/ui/surface/appearance/ActivationSwitchControl.js';
      const {
        createNativeActivationSwitch,
      }: typeof import('../../../frontend/comfyui/ui/surface/appearance/ActivationSwitchControl.js') =
        await import(url);
      const view = createNativeActivationSwitch(document);
      const mount = document.createElement('div');
      mount.setAttribute('data-cube-card-activation', '');
      mount.append(view.root);
      document.body.append(mount);
      try {
        const track = view.root.querySelector<HTMLElement>('.p-toggleswitch-slider');
        const thumb = view.root.querySelector<HTMLElement>('.p-toggleswitch-handle');
        if (!track || !thumb) throw new Error('Missing activation switch track or thumb');
        const measure = (checked: boolean) => {
          view.synchronize(
            checked,
            checked ? 'Disable Cube' : 'Enable Cube',
            checked ? 'On' : 'Off',
          );
          const rect = track.getBoundingClientRect();
          const handle = thumb.getBoundingClientRect();
          return {
            width: rect.width,
            height: rect.height,
            thumbWidth: handle.width,
            thumbHeight: handle.height,
            thumbOffset: Math.round(handle.x - rect.x),
            focused: document.activeElement === view.control,
            checked: view.control.checked,
            label: view.control.getAttribute('aria-label'),
            checkedClass: !!view.root.querySelector('.p-toggleswitch-checked'),
          };
        };
        view.control.focus();
        return [measure(false), measure(true)];
      } finally {
        mount.remove();
      }
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(state),
      contentType: 'application/json',
    });
    expect(state).toEqual(
      [false, true].map((checked) => ({
        width: 40,
        height: 20,
        thumbWidth: 12,
        thumbHeight: 12,
        thumbOffset: checked ? 24 : 4,
        focused: true,
        checked,
        label: checked ? 'Disable Cube' : 'Enable Cube',
        checkedClass: checked,
      })),
    );
  },
);

test(
  'native select and autocomplete popups stay above the modal and own Escape until hidden',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const state = await page.evaluate(async () => {
      const dismissUrl = '/extensions/SugarCubes/comfyui/ui/dialogs/ModalDismissal.js';
      const styleUrl = '/extensions/SugarCubes/comfyui/ui/dialogs/DialogStyles.js';
      const {
        ModalDismissal,
      }: typeof import('../../../frontend/comfyui/ui/dialogs/ModalDismissal.js') = await import(
        dismissUrl
      );
      const {
        injectDialogStyles,
      }: typeof import('../../../frontend/comfyui/ui/dialogs/DialogStyles.js') = await import(
        styleUrl
      );
      injectDialogStyles(document);
      const mount = document.createElement('div');
      const overlay = document.createElement('div');
      overlay.className = 'sugarcubes-modal-overlay is-visible';
      const dialog = document.createElement('section');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      overlay.append(dialog);
      mount.append(overlay);
      document.body.append(mount);
      let cancellations = 0;
      const dismissal = new ModalDismissal(
        document,
        () => dialog,
        () => ({}),
        () => {
          cancellations++;
        },
      );
      const escape = () => {
        const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
        dismissal.captureEscape(event);
        return event.defaultPrevented;
      };
      try {
        return ['p-select-overlay', 'p-autocomplete-overlay'].map((name) => {
          const popup = document.createElement('div');
          popup.className = name;
          mount.append(popup);
          const above =
            Number(getComputedStyle(popup).zIndex) > Number(getComputedStyle(overlay).zIndex);
          const before = cancellations,
            visibleConsumed = escape();
          const visibleCancellations = cancellations - before;
          popup.hidden = true;
          const hiddenConsumed = escape();
          popup.remove();
          return {
            name,
            above,
            visibleConsumed,
            visibleCancellations,
            hiddenConsumed,
            totalCancellations: cancellations - before,
          };
        });
      } finally {
        mount.remove();
      }
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(state),
      contentType: 'application/json',
    });
    expect(state).toEqual(
      ['p-select-overlay', 'p-autocomplete-overlay'].map((name) => ({
        name,
        above: true,
        visibleConsumed: false,
        visibleCancellations: 0,
        hiddenConsumed: true,
        totalCancellations: 1,
      })),
    );
  },
);

const propertiesIcon =
  'i[class~="icon-[lucide--panel-right]"], i[class~="icon-[lucide--panel-left]"]';

function propertiesToggle(page: Page, surface: string) {
  return page
    .locator(surface)
    .locator('button:visible')
    .filter({ has: page.locator(propertiesIcon) });
}

test(
  'masonry leases the native Properties button and restores the open panel',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await loadWorkflow(page);
    await setting(page, 'Comfy.RightSidePanel.IsOpen', false);
    const styleMatches = await page.evaluate(async () => {
      const pluginUrl = '/extensions/SugarCubes/comfyui/ui/surface/frame/PluginFrameStyles.js';
      const {
        pluginToolbarPropertiesToggle,
      }: typeof import('../../../frontend/comfyui/ui/surface/frame/PluginFrameStyles.js') =
        await import(pluginUrl);
      const toolbar = document.createElement('div');
      toolbar.setAttribute('data-sc-plugin-toolbar', '');
      const wrapper = toolbar.appendChild(document.createElement('div'));
      const button = wrapper.appendChild(document.createElement('button'));
      const icon = button.appendChild(document.createElement('i'));
      const matches = () => wrapper.matches(pluginToolbarPropertiesToggle);
      return [
        'icon-[lucide--panel-right]',
        'icon-[lucide--panel-left]',
        'icon-[lucide--panel-right-close]',
      ].map((name) => {
        icon.className = name;
        button.replaceChildren(icon);
        const direct = matches();
        const inner = button.appendChild(document.createElement('span'));
        inner.append(icon);
        return { name, direct, nested: matches() };
      });
    });
    await info.attach('measured-host-state', {
      body: JSON.stringify(styleMatches),
      contentType: 'application/json',
    });
    expect(styleMatches.map(({ direct, nested }) => [direct, nested])).toEqual([
      [true, false],
      [true, false],
      [false, false],
    ]);
    const snapshot = () =>
      page.evaluate(
        (selector) =>
          [...document.querySelectorAll<HTMLButtonElement>('button')].flatMap((button) => {
            const icon = button.querySelector(selector);
            if (!icon || !button.getClientRects().length) return [];
            return [
              {
                inBar: !!button.closest('.actionbar-container'),
                inPanel: !!button.closest('[data-testid="properties-panel"]'),
                icon: [...icon.classList].find((name) => name.startsWith('icon-')),
                disabled: button.disabled,
                ariaDisabled: button.getAttribute('aria-disabled'),
              },
            ];
          }),
        propertiesIcon,
      );
    const capture = async (phase: string) => {
      const buttons = await snapshot();
      await info.attach('measured-host-state', {
        body: JSON.stringify({ phase, buttons }),
        contentType: 'application/json',
      });
      return buttons;
    };
    const panel = page.getByTestId('properties-panel');
    const toggle = propertiesToggle(page, '.actionbar-container');
    const initial = await capture('graph');
    expect(initial.some((button) => button.inBar && !button.disabled)).toBe(true);
    await toggle.click();
    await expect(panel).toBeVisible();
    const open = await capture('open');
    expect(open.some((button) => button.inPanel && !button.disabled)).toBe(true);
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(panel).toBeHidden();
    await expect(page.getByRole('region', { name: 'Workflow masonry' })).toBeVisible();
    const active = await capture('masonry');
    expect(active).toContainEqual(
      expect.objectContaining({ inBar: true, disabled: true, ariaDisabled: 'true' }),
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(panel).toBeVisible();
    expect(await capture('restored')).toEqual(open);
    await propertiesToggle(page, '[data-testid="properties-panel"]').click();
    await expect(panel).toBeHidden();
    expect(await capture('closed')).toEqual(initial);
  },
);

test('the Properties control restores native disabled and ARIA states in both locations', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.RightSidePanel.IsOpen', false);
  const toolbar = propertiesToggle(page, '.actionbar-container');
  for (const surface of ['.actionbar-container', '[data-testid="properties-panel"]']) {
    if (surface !== '.actionbar-container') await toolbar.click();
    const toggle = propertiesToggle(page, surface);
    await expect(toggle).toBeVisible();
    const captures = await toggle.evaluate(async (node, selector) => {
      if (!(node instanceof HTMLButtonElement))
        throw new Error('Expected a native Properties button');
      const icon = node.querySelector(selector);
      if (!icon) throw new Error('The native Properties toggle lost its icon');
      const url =
        '/extensions/SugarCubes/comfyui/ui/surface/masonry/WorkflowMasonryPropertiesButton.js';
      const {
        WorkflowMasonryPropertiesButton,
      }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryPropertiesButton.js') =
        await import(url);
      const lease = new WorkflowMasonryPropertiesButton(document);
      const outside = document.createElement('button');
      outside.append(icon.cloneNode(true));
      document.body.append(outside);
      const state = (button: HTMLButtonElement) => ({
        disabled: button.disabled,
        aria: button.getAttribute('aria-disabled'),
      });
      const initial = state(node);
      try {
        return [false, true].map((alreadyDisabled) => {
          if (alreadyDisabled) {
            node.disabled = true;
            node.setAttribute('aria-disabled', 'false');
          }
          const before = state(node);
          lease.setup();
          lease.update(true);
          const blocked = state(node);
          const unrelated = state(outside);
          if (alreadyDisabled) lease.dispose();
          else lease.update(false);
          return { before, blocked, unrelated, restored: state(node) };
        });
      } finally {
        lease.dispose();
        node.disabled = initial.disabled;
        if (initial.aria === null) node.removeAttribute('aria-disabled');
        else node.setAttribute('aria-disabled', initial.aria);
        outside.remove();
      }
    }, propertiesIcon);
    await info.attach('measured-host-state', {
      body: JSON.stringify({ surface, captures }),
      contentType: 'application/json',
    });
    expect(captures[0]?.before.disabled).toBe(false);
    expect(captures[1]?.before).toEqual({ disabled: true, aria: 'false' });
    for (const { before, blocked, unrelated, restored } of captures) {
      expect(blocked).toEqual({ disabled: true, aria: 'true' });
      expect(unrelated).toEqual({ disabled: false, aria: null });
      expect(restored).toEqual(before);
    }
  }
});
