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

import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, setting, importIntoBlank } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';

test(
  'the native node library scrolls to both ends using its themed replacement scrollbar',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await page.setViewportSize({ width: 1100, height: 650 });
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      (
        app as unknown as { extensionManager: { sidebarTab: { activeSidebarTabId: string } } }
      ).extensionManager.sidebarTab.activeSidebarTabId = 'node-library';
    });
    await expect(page.locator('#tabpanel-all')).toBeAttached();
    const receipts = [];
    for (const style of ['fluent', 'photopro']) {
      await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
      const owner = await page.evaluateHandle(() => {
        const prime = document.querySelector<HTMLElement>(
          '.comfy-vue-side-bar-body .p-scrollpanel-content',
        );
        const el = prime ?? document.getElementById('tabpanel-all')!.parentElement!;
        const content = el.firstElementChild as HTMLElement;
        content.style.minHeight = el.clientHeight + 480 + 'px';
        el.scrollTop = 20;
        return el;
      });
      await owner.asElement()!.hover();
      const id = await owner.evaluate((n) => n.id);
      const bar = page.locator(
        '.sc-style-scrollbar[aria-orientation=vertical][aria-controls="' + id + '"]',
      );
      await expect(bar)
        .toBeVisible()
        .catch(() => {});
      const available = await bar.isVisible();
      const sample = () =>
        owner.evaluate((el) => {
          const prime = el.closest('.p-scrollpanel')?.querySelector('.p-scrollpanel-bar-y');
          return {
            position: el.scrollTop,
            max: el.scrollHeight - el.clientHeight,
            width: getComputedStyle(el).scrollbarWidth,
            prime: prime ? getComputedStyle(prime).display : null,
          };
        });
      const before = await sample();
      if (available) await bar.press('End');
      await expect
        .poll(async () => {
          const x = await sample();
          return Math.abs(x.position - x.max) < 2;
        })
        .toBe(true)
        .catch(() => {});
      const end = await sample();
      if (available) await bar.press('Home');
      await expect
        .poll(async () => (await sample()).position)
        .toBe(0)
        .catch(() => {});
      const home = await sample();
      receipts.push({ style, id, available, before, end, home });
    }
    const actual = receipts.map((r) => ({
      style: r.style,
      overflow: r.before.max > 60,
      nativeHidden:
        r.before.width === 'none' && (r.before.prime === null || r.before.prime === 'none'),
      replacement: r.available,
      end: Math.abs(r.end.position - r.end.max) < 2,
      home: r.home.position === 0,
    }));
    await observeInstalledBehavior(info, receipts, actual);
    expect(
      actual,
      'S54: Fluent and PhotoPro hide the native sidebar scrollbar and its overflowing content can be scrolled to both ends with the replacement control',
    ).toEqual(
      ['fluent', 'photopro'].map((style) => ({
        style,
        overflow: true,
        nativeHidden: true,
        replacement: true,
        end: true,
        home: true,
      })),
    );
  },
);
for (const target of ['navigation', 'unprojected'] as const) {
  const title =
    target === 'navigation'
      ? 'late native navigation preserves its inert state and opacity priority after framed masonry release'
      : 'an unprojected native card fades with masonry and regains its exact opacity and keyboard availability';
  test(title, { tag: '@browser' }, async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'Comfy.Minimap.Visible', false);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const id = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const n = window.LiteGraph!.createNode('EmptyLatentImage')!;
      app.graph.add(n);
      return String(n.id);
    });
    const card = page.locator('.lg-node[data-node-id="' + id + '"]').first();
    await expect(card).toBeAttached();
    const result = await page.evaluate(
      async ({ target, id }) => {
        const { app } = await import('/scripts/app.js');
        const base = '/extensions/SugarCubes/comfyui/ui/surface/masonry/';
        const {
          WorkflowMasonryGraphReveal,
        }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryGraphReveal.js') =
          await import(base + 'WorkflowMasonryGraphReveal.js');
        const {
          projectWorkflowMasonry,
        }: typeof import('../../../frontend/comfyui/ui/surface/masonry/WorkflowMasonryProjection.js') =
          await import(base + 'WorkflowMasonryProjection.js');
        const graph = app.graph as unknown as ComfyGraph;
        const cube = (graph as unknown as { _nodes: Parameters<typeof projectWorkflowMasonry>[1] })
          ._nodes[0]!;
        const sections = projectWorkflowMasonry(graph, [cube]).filter(
          (section) => section.cube === cube,
        );
        const root = document.getElementById('graph-canvas-container')!;
        const reveal = new WorkflowMasonryGraphReveal();
        const ordinary = root.querySelector<HTMLElement>('.lg-node[data-node-id="' + id + '"]')!;
        // Under reduced motion Comfy gives every element a near-instant transition, and an
        // engine may report the opacity an element is leaving until that transition has ended.
        const shown = (e: HTMLElement): string => {
          void getComputedStyle(e).opacity;
          for (const animation of e.getAnimations())
            if (Reflect.get(animation, 'transitionProperty') === 'opacity') animation.finish();
          return getComputedStyle(e).opacity;
        };
        const observe = (e: HTMLElement | null) =>
          e
            ? {
                opacity: e.style.getPropertyValue('opacity'),
                priority: e.style.getPropertyPriority('opacity'),
                inert: e.inert,
                computed: shown(e),
              }
            : null;
        const selector =
          target === 'navigation'
            ? '.minimap-main-container'
            : '.lg-node[data-node-id="' + id + '"]';
        let subject = target === 'navigation' ? null : ordinary;
        const initialNavigation = !!root.querySelector('.minimap-main-container');
        if (subject) {
          subject.style.setProperty('opacity', '0.63', 'important');
          subject.inert = false;
        }
        reveal.reconcile(root, sections);
        const forward = reveal.frames(true);
        const entering = subject ? forward.find((f) => f.element === subject)?.frames : null;
        if (target === 'navigation') {
          const settings = (
            app as unknown as {
              ui: { settings: { setSettingValue(k: string, v: boolean): Promise<void> } };
            }
          ).ui.settings;
          await settings.setSettingValue('Comfy.Minimap.Visible', true);
          for (let i = 0; i < 90 && !root.querySelector(selector); i++)
            await new Promise(requestAnimationFrame);
          subject = root.querySelector<HTMLElement>(selector);
          if (subject) {
            subject.style.setProperty('opacity', '0.63', 'important');
            subject.inert = true;
          }
          reveal.reconcile(root, sections);
        }
        const during = observe(subject),
          back = reveal.frames(false).find((r) => r.element === subject)?.frames ?? null;
        reveal.dispose();
        const after = observe(subject);
        return {
          initialNavigation,
          sections: sections.length,
          entering,
          during,
          back,
          after,
          found: !!subject,
          connected: subject?.isConnected === true,
        };
      },
      { target, id },
    );
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    const expectedInert = target === 'navigation';
    const actual = {
      found: result.found,
      connected: result.connected,
      hidden: result.during?.computed === '0' && result.during?.inert === true,
      restored:
        result.after?.opacity === '0.63' &&
        result.after.priority === 'important' &&
        result.after.inert === expectedInert,
      exit: result.back?.at(-1)?.opacity,
      enter:
        target === 'navigation'
          ? !result.initialNavigation
          : result.entering?.at(-1)?.opacity === '0',
    };
    await observeInstalledBehavior(info, result, actual);
    expect(
      actual,
      'The real graph surface is inert and invisible during masonry travel, then recovers its original 0.63 opacity, important priority and independent inert state',
    ).toEqual({
      found: true,
      connected: true,
      hidden: true,
      restored: true,
      exit: '0.63',
      enter: true,
    });
  });
}

test('the generation settings restore the chosen native preview method on the next actual prompt', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.Execution.PreviewMethod', 'default');
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  const open = async () => {
    await page.locator('header.sc-substitute-frame .sc-app-orb').click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    const d = page.getByTestId('settings-dialog');
    await d.locator('.sc-sw-nav-item[data-entry="generation"]').click();
    return d;
  };
  let dialog = await open();
  const choice = () => dialog.locator('[data-row="generation.preview.type"] select');
  const toggle = () =>
    dialog.locator('[data-row="generation.preview.configuration"]').getByRole('switch');
  const read = () =>
    page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return (
        app as unknown as { ui: { settings: { getSettingValue(k: string): unknown } } }
      ).ui.settings.getSettingValue('Comfy.Execution.PreviewMethod');
    });
  await choice().selectOption('latent2rgb');
  const chosen = await read();
  await toggle().click();
  await expect(toggle())
    .toHaveAttribute('aria-checked', 'false')
    .catch(() => {});
  const off = await read();
  await toggle().click();
  await expect
    .poll(read)
    .toBe('latent2rgb')
    .catch(() => {});
  const on = await read();
  await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
  dialog = await open();
  const reopened = await choice().inputValue();
  await dialog.getByRole('button', { name: 'Close settings', exact: true }).click();
  const posted = page.waitForResponse(
    (r) => new URL(r.url()).pathname.endsWith('/prompt') && r.request().method() === 'POST',
  );
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as {
      graph: { add(n: unknown): void };
      loadGraphData(d: unknown): Promise<void>;
      queuePrompt(front: number, batch: number): Promise<void>;
    };
    await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    const src = window.LiteGraph!.createNode('EmptyImage')!,
      out = window.LiteGraph!.createNode('PreviewImage')!;
    h.graph.add(src);
    h.graph.add(out);
    (src as unknown as { connect(a: number, b: unknown, c: number): void }).connect(0, out, 0);
    await h.queuePrompt(0, 1);
  });
  const response = await posted;
  const payload = response.request().postDataJSON(),
    body = await response.json();
  const actual = {
    chosen,
    off,
    on,
    reopened,
    submitted: payload.extra_data?.preview_method ?? null,
    accepted: response.ok() && typeof body.prompt_id === 'string',
  };
  await observeInstalledBehavior(
    info,
    { actual, extraKeys: Object.keys(payload.extra_data ?? {}), promptId: body.prompt_id },
    actual,
  );
  expect(
    actual,
    'P33: the exact nondefault Latent RGB method survives disable, enable and reopening settings, and is submitted with the accepted native job',
  ).toEqual({
    chosen: 'latent2rgb',
    off: 'none',
    on: 'latent2rgb',
    reopened: 'latent2rgb',
    submitted: 'latent2rgb',
    accepted: true,
  });
});

test(
  'native job row actions distinguish matching thumbnails by an exact ID and reject ambiguous titles',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await waitForWorkflowRestore(page);
    const url = '/api/sugarcubes/output-saving/settings',
      prior = (await (await request.get(url)).json()).data.preferences;
    await expect(await request.post(url, { data: { ...prior, manage_workflow: false } })).toBeOK();
    try {
      const prefix = 'QueueOwner' + Date.now(),
        jobs = [];
      for (const [i, dir] of ['North', 'South', 'Only'].entries()) {
        const res = await request.post('/api/prompt', {
          data: {
            prompt: {
              A: {
                class_type: 'EmptyImage',
                inputs: { width: 16, height: 16, batch_size: 1, color: 16 + i },
              },
              B: {
                class_type: 'SaveImage',
                inputs: {
                  images: ['A', 0],
                  filename_prefix: dir + '/' + prefix + (i === 2 ? 'Only' : 'Twin'),
                },
              },
            },
          },
        });
        await expect(res).toBeOK();
        const id = (await res.json()).prompt_id as string;
        const read = async () => {
          const r = await request.get('/api/history/' + id);
          return (await r.json())[id]?.outputs?.B?.images?.[0] as
            | { filename: string; subfolder: string }
            | undefined;
        };
        await expect.poll(read).toBeDefined();
        jobs.push({ id, image: (await read())! });
      }
      // Exercise Comfy's original flyout as well as the historical unmarked-row fallback.
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
      const list = page.getByTestId('job-assets-list');
      if (!(await list.isVisible()))
        await page
          .getByTestId('queue-overlay-toggle')
          .first()
          .evaluate((el) => (el as HTMLElement).click());
      await expect(list).toBeVisible();
      const installed = await page.evaluateHandle(async () => {
        const { app } = await import('/scripts/app.js');
        const url = '/extensions/SugarCubes/comfyui/ui/surface/frame/GenerationQueueRowMenu.js';
        const {
          GenerationQueueRowMenu,
        }: typeof import('../../../frontend/comfyui/ui/surface/frame/GenerationQueueRowMenu.js') =
          await import(url);
        return new GenerationQueueRowMenu({
          document,
          app,
          seedAdoption: () => () => 0,
          report: console.error,
          notify: () => {},
        });
      });
      const historyReads: string[] = [];
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname;
        const match = path.match(/\/history\/([^/]+)$/);
        if (match) historyReads.push(decodeURIComponent(match[1]!));
      });
      const results = [];
      try {
        for (const mode of ['unique', 'ambiguous', 'marked']) {
          const entry = mode === 'unique' ? jobs[2]! : jobs[1]!;
          const rows = list.locator('.h-12 > div').filter({ hasText: entry.image.filename });
          const count = await rows.count();
          const row = rows.first();
          await expect(row).toBeVisible();
          await row.evaluate(
            (el, { mode, id }) => {
              el.closest('[data-job-id]')?.removeAttribute('data-job-id');
              if (mode === 'marked') el.setAttribute('data-job-id', id);
            },
            { mode, id: entry.id },
          );
          const offset = historyReads.length;
          await row.click({ button: 'right' });
          const action = page.getByText('Use Seeds in Current Workflow', { exact: true }).last();
          await expect(action).toBeAttached();
          const menuRow = action.locator(
            'xpath=ancestor-or-self::*[@role="menuitem" or @role="menuitemradio" or @role="menuitemcheckbox"][1]',
          );
          const enabled = await menuRow.isEnabled();
          if (enabled) {
            await action.click();
            await expect
              .poll(() => historyReads.length)
              .toBeGreaterThan(offset)
              .catch(() => {});
          } else await page.keyboard.press('Escape');
          const requested = historyReads.slice(offset);
          results.push({ mode, count, enabled, requested, expectedId: entry.id });
        }
      } finally {
        await installed.evaluate((menu) => menu.dispose());
      }
      const actual = results.map((r) => ({
        mode: r.mode,
        count: r.count,
        enabled: r.enabled,
        correctHistory: r.enabled
          ? r.requested.includes(r.expectedId) && r.requested.every((id) => id === r.expectedId)
          : !r.requested.length,
      }));
      await observeInstalledBehavior(info, { jobs, results }, actual);
      expect(
        actual,
        'S166: a unique native row resolves its one history, identical thumbnail names are disabled until an exact job ID is present, and no adjacent history is requested',
      ).toEqual([
        { mode: 'unique', count: 1, enabled: true, correctHistory: true },
        { mode: 'ambiguous', count: 2, enabled: false, correctHistory: true },
        { mode: 'marked', count: 2, enabled: true, correctHistory: true },
      ]);
    } finally {
      await expect(await request.post(url, { data: prior })).toBeOK();
    }
  },
);
