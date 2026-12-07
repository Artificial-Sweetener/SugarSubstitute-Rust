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

import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

async function choices(page: Page, style: string, info: TestInfo, id: string) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
  await page.locator('body').hover({ position: { x: 3, y: 3 } });
  const idOfSampler = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      loadGraphData(graph: unknown): Promise<void>;
      canvas: { centerOnNode(node: unknown): void };
    };
    await host.loadGraphData({
      version: 0.4,
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      extra: {},
    });
    const node = window.LiteGraph?.createNode('KSampler');
    if (!node) throw new Error('The host did not register its KSampler');
    node.pos = [440, 180];
    app.graph.add(node);
    host.canvas.centerOnNode(node);
    return String(node.id);
  });
  const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
  const card = page.locator('.lg-node[data-node-id="' + idOfSampler + '"]');
  const sampler = toolbar
    .getByRole('combobox', { name: 'Sampler', exact: true })
    .or(card.getByRole('combobox', { name: 'sampler_name', exact: true }))
    .filter({ visible: true })
    .first();
  const overrides: Record<string, string | null> = {};
  // The newer host initially hides native node rows behind the shared override.
  // Its own override menu can release those rows even if the inline toolbar did not mount.
  if (
    !(await sampler.waitFor({ state: 'visible' }).then(
      () => true,
      () => false,
    ))
  ) {
    if (style === 'comfy') await setting(page, 'SugarCubes.Appearance.VisualStyle', 'gimp');
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const settings = page.getByRole('button', { name: 'Set Global Override', exact: true });
    if (
      await settings.waitFor({ state: 'visible' }).then(
        () => true,
        () => false,
      )
    )
      for (const label of ['Sampler', 'Scheduler']) {
        await settings.click();
        const entry = page.getByRole('menuitemcheckbox', { name: new RegExp(label + '$') });
        await entry.waitFor({ state: 'visible' });
        overrides[label] = await entry.getAttribute('aria-checked');
        if (overrides[label] === 'true') await entry.click();
        if (await entry.isVisible()) await page.keyboard.press('Escape');
      }
    if (style === 'comfy') await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
  }
  try {
    await expect(sampler).toBeVisible();
  } catch (error) {
    await info.attach('measured-host-state', {
      body: JSON.stringify({
        unreachedBehaviors: [id],
        stage: 'Missing native sampler field in the global overrides toolbar and KSampler card',
        toolbars: await page.getByRole('toolbar').allTextContents(),
        nodeId: idOfSampler,
        overrides,
        fields: await page
          .locator('[role=combobox],[data-testid="widget-select-default-trigger"]')
          .evaluateAll((els) =>
            els.map((e) => ({
              label: e.getAttribute('aria-label'),
              value: e.textContent,
              node: e.closest('[data-node-id]')?.getAttribute('data-node-id'),
            })),
          ),
      }),
      contentType: 'application/json',
    });
    throw error;
  }
  return {
    sampler,
    scheduler: toolbar
      .getByRole('combobox', { name: 'Scheduler', exact: true })
      .or(card.getByRole('combobox', { name: 'scheduler', exact: true }))
      .filter({ visible: true })
      .first(),
    list: page.getByRole('listbox').filter({ visible: true }).last(),
  };
}

test(
  'the PhotoPro sampler viewport scrolls all native options with compact spacing',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { sampler, list } = await choices(page, 'photopro', info, 'S19');
    await sampler.click();
    await expect(list, 'S19: the installed sampler opens its own PhotoPro listbox').toBeVisible();
    const view = list
      .and(page.getByTestId('widget-select-default-viewport'))
      .or(list.getByTestId('widget-select-default-viewport'));
    const actual = await list.evaluate(async (root) => {
      // The listbox is the scrolling viewport on one host form and encloses it on another.
      const viewport = '[data-testid="widget-select-default-viewport"]';
      const v = root.matches(viewport) ? root : root.querySelector<HTMLElement>(viewport);
      if (!v)
        return {
          viewport: false,
          otherViewports: [...root.querySelectorAll('[role=presentation]')].map((e) => e.className),
        };
      // The current native viewport virtualizes its rows. Read the final row after scrolling has rendered it.
      for (let frame = 0; frame < 4; frame++) {
        v.scrollTop = v.scrollHeight;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const css = getComputedStyle(v),
        entries = v.querySelectorAll('[role=option]'),
        last = entries[entries.length - 1];
      const box = v.getBoundingClientRect(),
        row = last?.getBoundingClientRect(),
        r = root.getBoundingClientRect();
      return {
        viewport: true,
        gap: css.rowGap,
        padding: [css.paddingTop, css.paddingBottom, css.paddingLeft],
        rightPadding: css.paddingRight,
        overflow: css.overflowY,
        compact: box.height > 0 && box.height <= r.height + 1,
        scrolls: v.scrollTop > 0,
        lastVisible: !!row && row.bottom <= box.bottom + 1 && row.top >= box.top - 1,
        atEnd: Math.abs(v.scrollHeight - v.clientHeight - v.scrollTop) <= 1,
        lastOption: last?.textContent,
        optionCount: entries.length,
        rows: v.scrollHeight,
        height: v.clientHeight,
      };
    });
    if (await view.isVisible())
      await info.attach('native-sampler-viewport', {
        body: await list.screenshot(),
        contentType: 'image/png',
      });
    await observeInstalledBehavior(info, actual, {
      ...actual,
      rows: undefined,
      height: undefined,
      optionCount: undefined,
    });
    expect(
      actual,
      'S19: a compact PhotoPro viewport has zero gap and padding, scrolls, and brings the last sampler fully into view',
    ).toMatchObject({
      viewport: true,
      gap: '0px',
      padding: ['0px', '0px', '0px'],
      compact: true,
      scrolls: true,
      lastVisible: true,
      atEnd: true,
      overflow: expect.stringMatching(/auto|scroll/),
    });
  },
);

test(
  'the GIMP field caption opens its own sampler and its native arrow closes the same list',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { sampler, list, scheduler } = await choices(page, 'gimp', info, 'S20');
    const row = sampler.locator(
      'xpath=ancestor::*[.//*[@data-testid="widget-layout-field-label"]][1]',
    );
    const caption = row.getByTestId('widget-layout-field-label'),
      arrow = row.locator('button[aria-hidden="true"]');
    await caption.click();
    const opened = await sampler.getAttribute('aria-expanded');
    const owned = await sampler.evaluate((e) => {
      const id = e.getAttribute('aria-controls');
      return !!id && document.getElementById(id)?.getAttribute('role') === 'listbox';
    });
    if (opened === 'true') {
      // A host that steps choices draws no arrow button; the theme's chevron ends the trigger.
      if (await arrow.count()) await arrow.click({ force: true });
      else {
        const trigger = (await sampler.boundingBox())!;
        await page.mouse.click(trigger.x + trigger.width - 12, trigger.y + trigger.height / 2);
      }
    }
    await expect
      .poll(() => sampler.getAttribute('aria-expanded'))
      .toBe('false')
      .catch(() => {});
    const closed = (await sampler.getAttribute('aria-expanded')) === 'false',
      closedList = !(await list.isVisible());
    const focusAfterClose = await sampler.evaluate((e) => ({
      atTrigger: e === document.activeElement,
      tag: document.activeElement?.tagName,
      role: document.activeElement?.getAttribute('role'),
    }));
    if (!closed) await page.keyboard.press('Escape');
    await sampler.evaluate((e) => e.setAttribute('aria-disabled', 'true'));
    // A host whose caption is the sampler's own label reports the caption disabled with it; the
    // click still lands, which is the gesture this check proves harmless.
    await caption.click({ force: true });
    const actual = {
      opened,
      owned,
      closed,
      closedList,
      disabledClosed: (await sampler.getAttribute('aria-expanded')) === 'false',
      otherClosed: (await scheduler.getAttribute('aria-expanded')) === 'false',
      focusRestored: focusAfterClose.atTrigger,
    };
    await observeInstalledBehavior(info, { ...actual, focusAfterClose }, actual);
    expect(
      actual,
      'S20: caption activation opens only the enabled sampler, its arrow closes the owned popup and a disabled caption cannot reopen it',
    ).toMatchObject({
      opened: 'true',
      owned: true,
      closed: true,
      closedList: true,
      focusRestored: true,
      disabledClosed: true,
      otherClosed: true,
    });
  },
);

test(
  'asynchronous choice preparation replays the mounted native sampler only while the original gesture remains active',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { sampler, list } = await choices(page, 'comfy', info, 'S21');
    const guard = await sampler.evaluateHandle(async (el) => {
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/NativeChoicePreparation.js';
      const {
        NativeChoicePreparation,
      }: typeof import('../../../frontend/comfyui/ui/surface/NativeChoicePreparation.js') =
        await import(uri);
      let resolve: (v: boolean) => void = () => {};
      let reads = 0;
      const adapter = new NativeChoicePreparation(el.parentElement!, () => {
        reads++;
        return new Promise<boolean>((r) => {
          resolve = r;
        });
      });
      return { finish: () => resolve(true), reads: () => reads, dispose: () => adapter.dispose() };
    });
    await sampler.focus();
    await sampler.press('Enter');
    const pending = await sampler.getAttribute('aria-busy'),
      hidden = !(await list.isVisible());
    await page.keyboard.press('Escape');
    await guard.evaluate((g) => g.finish());
    await expect(sampler).not.toHaveAttribute('aria-busy', 'true');
    const cancelled = !(await list.isVisible());
    await sampler.focus();
    await sampler.press('Enter');
    await guard.evaluate((g) => g.finish());
    await list.waitFor({ state: 'visible' }).catch(() => {});
    const options = await list.getByRole('option').allTextContents(),
      opened = await list.isVisible();
    if (opened) await page.keyboard.press('Escape');
    await sampler.evaluate((e) => e.setAttribute('aria-disabled', 'true'));
    await sampler.dispatchEvent('keydown', { key: 'Enter', bubbles: true });
    const reads = await guard.evaluate((g) => g.reads());
    await guard.evaluate((g) => g.dispose());
    const actual = {
      pending,
      hidden,
      cancelled,
      opened,
      realOptions: options.includes('euler') && options.includes('heun'),
      reads,
    };
    await observeInstalledBehavior(info, { actual, options }, actual);
    expect(
      actual,
      'S21: Escape cancels the pending native menu, a fresh prepared gesture opens real options, and disabled activation does not prepare a third time',
    ).toEqual({
      pending: 'true',
      hidden: true,
      cancelled: true,
      opened: true,
      realOptions: true,
      reads: 2,
    });
  },
);

test(
  'restricted real sampler options reject pointer and keyboard commits and release their native portal',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { sampler, scheduler, list } = await choices(page, 'comfy', info, 'S22');
    const guard = await sampler.evaluateHandle(async (el) => {
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/NativeChoiceRestrictions.js';
      const {
        NativeChoiceRestrictions,
      }: typeof import('../../../frontend/comfyui/ui/surface/NativeChoiceRestrictions.js') =
        await import(uri);
      const lease = new NativeChoiceRestrictions(el.parentElement!);
      lease.update([{ value: 'heun', blockers: ['Other linked sampler'] }]);
      return () => lease.dispose();
    });
    const original = await sampler.innerText();
    await sampler.click();
    const blocked = list.getByRole('option', { name: 'heun', exact: true });
    await expect(blocked).toBeVisible();
    const reason = await blocked.getAttribute('aria-description');
    const locked = await blocked.getAttribute('aria-disabled');
    await blocked.hover();
    await page.mouse.down();
    await page.mouse.up();
    const afterPointer = await sampler.innerText();
    if (!(await list.isVisible())) await sampler.click();
    await blocked.hover();
    await page.keyboard.press('Enter');
    const afterKey = await sampler.innerText();
    if (!(await list.isVisible())) await sampler.click();
    await list.getByRole('option', { name: 'heunpp2', exact: true }).click();
    const allowed = await sampler.innerText();
    await scheduler.click();
    const unrelated = await list.locator('[data-sc-choice-locked]').count();
    await page.keyboard.press('Escape');
    await sampler.click();
    await guard.evaluate((release) => release());
    const released = await blocked.getAttribute('aria-disabled');
    await blocked.click();
    const actual = {
      reason,
      locked,
      pointerPreserved: original === afterPointer,
      keyboardPreserved: original === afterKey,
      allowed,
      unrelated,
      released,
      afterRelease: await sampler.innerText(),
    };
    await observeInstalledBehavior(info, { original, afterPointer, afterKey, ...actual }, actual);
    expect(
      actual,
      'S22: only the identified sampler choice is locked until release, both input methods preserve the original value, and another choice and an unrelated field remain usable',
    ).toMatchObject({
      reason: expect.stringContaining('Other linked sampler'),
      locked: 'true',
      pointerPreserved: true,
      keyboardPreserved: true,
      allowed: 'heunpp2',
      unrelated: 0,
      released: null,
      afterRelease: 'heun',
    });
  },
);
