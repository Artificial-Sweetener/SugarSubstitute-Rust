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

/** Measure native toolbar and dock controls during frame takeover, native remounts and release. */
import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

async function frame(page: Page, enabled: boolean) {
  await page.evaluate((v) => window.SugarCubes.setSubstituteFrame(v), enabled);
  await expect(page.locator('header.sc-substitute-frame')).toHaveCount(enabled ? 1 : 0);
}
test(
  'stored frame preference restores the toolbar layout after each real page reload',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const key = 'SugarCubes.Appearance.SubstituteFrame';
    const read = () =>
      page.evaluate(async (key) => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as {
          ui: { settings: { getSettingValue(key: string): unknown } };
        };
        return {
          stored: host.ui.settings.getSettingValue(key),
          headers: document.querySelectorAll('header.sc-substitute-frame').length,
          lines: document.querySelectorAll('[data-sc-substitute-toolbar-line]').length,
          row:
            document.querySelector('[data-sc-substitute-toolbar-line]')?.getBoundingClientRect()
              .height ?? null,
        };
      }, key);
    const results = [];
    for (const selected of [true, false]) {
      await setting(page, key, selected);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitForWorkflowRestore(page);
      const expected = {
        stored: selected,
        headers: selected ? 1 : 0,
        lines: selected ? 1 : 0,
        row: selected ? 44 : null,
      };
      await expect
        .poll(read, {
          message:
            'S170: the saved ' +
            selected +
            ' frame choice and original toolbar layout survive reload',
        })
        .toEqual(expected);
      results.push(await read());
    }
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify(results),
    });
  },
);

test(
  'the Substitute toolbar clears native panel padding and restores all four insets on release',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const panel = page.locator(
      // PrimeVue's panel content before Comfy 1.57; the bar itself, a plain element, from then on.
      '.actionbar-container [data-pc-section="content"], .actionbar-container .actionbar:not(:has([data-pc-section="content"]))',
    );
    await expect(
      panel,
      'S172: locate the actual toolbar panel content in the installed toolbar form',
    ).toHaveCount(1);
    const before = await panel.evaluate((el) => {
      const p = el as HTMLElement;
      p.style.padding = '11px 7px 13px 9px';
      // Under reduced motion Comfy gives every element a near-instant transition, and an engine
      // may still report the value it started from until that transition has ended.
      void getComputedStyle(p).paddingTop;
      for (const animation of p.getAnimations()) animation.finish();
      return getComputedStyle(p).padding;
    });
    expect(before, 'S172: native toolbar has four distinguishable initial padding values').toBe(
      '11px 7px 13px 9px',
    );
    await frame(page, true);
    await expect(
      panel,
      'S172: native toolbar content has zero inset on every edge in the Substitute row',
    ).toHaveCSS('padding', '0px');
    await frame(page, false);
    await expect(panel, 'S172: releasing the frame restores the native panel insets').toHaveCSS(
      'padding',
      before,
    );
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        before,
        during: '0px',
        after: await panel.evaluate((el) => getComputedStyle(el).padding),
      }),
    });
  },
);

test('the native batch selector yields to the frame control and retains the edited batch count after release', async ({
  loaded: page,
}, info) => {
  const batch = page
    .locator('.actionbar-container')
    .getByRole('textbox', { name: 'Batch Count', exact: true });
  await expect(batch).toBeVisible();
  const owner = await batch.evaluateHandle((el) => el.parentElement!.parentElement!);
  const initial = await batch.inputValue();
  try {
    await frame(page, true);
    await expect
      .poll(() => owner.evaluate((e) => e.hasAttribute('data-sc-generation-native')), {
        message: 'S86: the native batch control itself is owned during frame presentation',
      })
      .toBe(true);
    await expect(
      batch,
      'S86: the native selector is hidden while frame batch owns input',
    ).toBeHidden();
    const step = page.getByRole('button', { name: 'Increase generation batch', exact: true });
    await step.click();
    const count = String(Number(initial) + 1);
    await expect(
      page.getByRole('spinbutton', { name: 'Generation batch count', exact: true }),
    ).toHaveValue(count);
    await frame(page, false);
    await expect(batch, 'S86: the original native batch selector becomes visible').toBeVisible();
    await expect(batch, 'S86: editing the frame updates the actual native batch count').toHaveValue(
      count,
    );
    expect(await owner.evaluate((e) => e.hasAttribute('data-sc-generation-native'))).toBe(false);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ initial, released: count }),
    });
  } finally {
    await owner.dispose();
  }
});

async function activateSide(page: Page, id: string | null) {
  await page.evaluate(async (id) => {
    const { app } = await import('/scripts/app.js');
    const sidebar = (
      app as unknown as { extensionManager: { sidebarTab: { activeSidebarTabId: string | null } } }
    ).extensionManager.sidebarTab;
    sidebar.activeSidebarTabId = id;
  }, id);
}
async function selectedSide(page: Page) {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    return (
      app as unknown as { extensionManager: { sidebarTab: { activeSidebarTabId: string | null } } }
    ).extensionManager.sidebarTab.activeSidebarTabId;
  });
}
async function prepareDock(page: Page) {
  await setting(page, 'Comfy.Queue.QPOV2', true);
  await frame(page, true);
  await activateSide(page, null);
  await expect(page.getByTestId('job-history-sidebar')).toHaveCount(0);
}

test('remounting the docked native queue moves its hide action to the new toolbar and closes only that panel', async ({
  loaded: page,
}, info) => {
  await prepareDock(page);
  const panel = page.getByTestId('job-history-sidebar'),
    hide = panel.locator('button[aria-label="Hide generation queue"]');
  await activateSide(page, 'job-history');
  await expect(hide, 'S88: the native job-history toolbar receives a hide button').toBeAttached();
  const first = await panel.elementHandle();
  if (!first) throw new Error('Missing first native dock');
  try {
    await activateSide(page, 'node-library');
    await expect(panel).toHaveCount(0);
    expect(
      await first.evaluate((e) => e.isConnected),
      'S88: the retired native panel is detached',
    ).toBe(false);
    await activateSide(page, 'job-history');
    await expect(hide, 'S88: remounts keep one hide action').toHaveCount(1);
    const parent = await hide.evaluate((el) => ({
      active: el.closest('[data-testid="job-history-sidebar"]') !== null,
      // A PrimeVue toolbar heads the panel before Comfy 1.57; from 1.57 a title row does.
      toolbar:
        el.closest('[data-pc-name="toolbar"],.p-toolbar') !== null ||
        (el.closest('[data-testid="job-history-sidebar"]')?.querySelector('.p-toolbar') === null &&
          el.closest('.comfy-vue-side-bar-header > :first-child') !== null),
      group: el.parentElement?.className,
    }));
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify(parent),
    });
    expect(parent, 'S88: the hide action belongs to the live job-history toolbar').toMatchObject({
      active: true,
      toolbar: true,
    });
    await hide.evaluate((button) => (button as HTMLButtonElement).click());
    await expect(panel, 'S88: the hide action closes the remounted native panel').toHaveCount(0);
    expect(await selectedSide(page)).not.toBe('job-history');
  } finally {
    await first.dispose();
  }
});

test(
  'pinned native queue selection follows sidebar switches and dismissal without reopening a stale tab',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await prepareDock(page);
    const observed = [];
    for (const id of ['job-history', 'node-library', 'job-history']) {
      await activateSide(page, id);
      await expect
        .poll(() => selectedSide(page), { message: 'P10: native sidebar selection matches ' + id })
        .toBe(id);
      await expect(
        page.getByTestId('job-history-sidebar'),
        'P10: native job-history panel follows the active tab',
      ).toHaveCount(id === 'job-history' ? 1 : 0);
      await expect
        .poll(
          () => page.locator('html').evaluate((el) => el.hasAttribute('data-sc-queue-docked')),
          {
            message: 'P10: the frame reflects dock ownership for ' + id,
          },
        )
        .toBe(id === 'job-history');
      observed.push({ id, jobPanel: await page.getByTestId('job-history-sidebar').count() });
    }
    const dismiss = page.getByRole('button', { name: 'Hide full queue panel', exact: true });
    const hit = await dismiss.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const actual = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return {
        ownsPointer: actual !== null && button.contains(actual),
        actual: actual?.closest('button')?.getAttribute('aria-label') ?? actual?.tagName,
      };
    });
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ dismissHit: hit }),
    });
    expect(
      hit,
      'P10: the visible queue dismiss button receives the pointer at its center',
    ).toMatchObject({ ownsPointer: true });
    await dismiss.click();
    await expect(
      page.getByTestId('job-history-sidebar'),
      'P10: dismissing the pinned queue closes the actual native tab',
    ).toHaveCount(0);
    expect(await selectedSide(page)).not.toBe('job-history');
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify(observed),
    });
  },
);

test('the pinned native job panel enters and leaves from the right and honors reduced motion', async ({
  loaded: page,
}, info) => {
  await prepareDock(page);
  const panel = page.getByTestId('job-history-sidebar'),
    hide = page.getByRole('button', { name: 'Hide full queue panel', exact: true });
  const watch = await page.evaluateHandle(() => {
    const original = Element.prototype.animate,
      events: { frames: unknown; duration: unknown; easing: unknown }[] = [];
    Element.prototype.animate = function (keyframes, options) {
      const animation = original.call(this, keyframes, options);
      if (
        this.querySelector('[data-testid="job-history-sidebar"]') &&
        Array.isArray(keyframes) &&
        keyframes.some((f) => String(f.transform).includes('translateX'))
      ) {
        const effect = animation.effect as KeyframeEffect;
        const timing = effect.getTiming();
        events.push({
          frames: effect.getKeyframes().map((f) => [f.transform, Number(f.opacity)]),
          duration: timing.duration,
          easing: timing.easing?.replaceAll(' ', ''),
        });
      }
      return animation;
    };
    return {
      events,
      restore() {
        Element.prototype.animate = original;
      },
    };
  });
  try {
    for (const reduced of [false, true]) {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      await watch.evaluate((w) => {
        w.events.length = 0;
      });
      await activateSide(page, 'job-history');
      await expect(hide).toBeVisible();
      await expect(page.locator('.side-bar-panel > .sc-generation-queue')).toBeVisible();
      // The independent dismissal scenario measures pointer ownership. Invoke the mounted button to measure the leave animation even when adjacent chrome covers it.
      await hide.evaluate((button) => (button as HTMLButtonElement).click());
      await expect(
        panel,
        'S87: finishing the close motion actually dismisses the native job panel',
      ).toHaveCount(0);
      const events = await watch.evaluate((w) => w.events);
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({ reduced, events }),
      });
      const away = ['translateX(100%)', 0],
        rest = ['none', 1],
        easing = 'cubic-bezier(0,0,0,1)';
      expect(
        events,
        'S87: the native side panel uses the authored enter and exit frames, timings and motion preference',
      ).toEqual(
        reduced
          ? []
          : [
              { frames: [away, rest], duration: 200, easing },
              { frames: [rest, away], duration: 150, easing },
            ],
      );
    }
  } finally {
    await watch.evaluate((w) => w.restore());
    await watch.dispose();
  }
});
