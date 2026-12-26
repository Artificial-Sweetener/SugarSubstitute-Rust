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

import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { command, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { openGenerationQueue } from '../support/GenerationQueueButton.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

async function frame(page: Page, on: boolean) {
  await page.evaluate((on) => window.SugarCubes.setSubstituteFrame(on), on);
}
async function phase(page: Page, id: string) {
  return page.evaluate((id) => {
    const indicator = document.querySelector<HTMLElement>('[data-testid="' + id + '"]');
    const target = id === 'linear-progress-overall' ? indicator?.parentElement : indicator;
    if (!indicator || !target)
      return { mounted: false, display: null, painted: false, text: '', children: [] };
    const css = getComputedStyle(target),
      r = target.getBoundingClientRect();
    return {
      mounted: true,
      display: css.display,
      painted:
        r.width > 0 && r.height > 0 && css.visibility === 'visible' && Number(css.opacity) > 0,
      text: target.textContent,
      children: [...target.children].map((c) => ({
        width: (c as HTMLElement).style.width,
        opacity: getComputedStyle(c).opacity,
      })),
    };
  }, id);
}
async function heldBrowserWorkflow(page: Page, request: APIRequestContext, linear: boolean) {
  const gate = await request.post('/api/sugar-test-host/queue-gates');
  await expect(gate).toBeOK();
  const { token } = await gate.json();
  const release = async () => {
    await expect(await request.delete('/api/sugar-test-host/queue-gates/' + token)).toBeOK();
  };
  try {
    await page.evaluate(async (token) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as { loadGraphData(d: unknown): Promise<void> };
      await host.loadGraphData({
        version: 0.4,
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        extra: {},
      });
      const n = window.LiteGraph?.createNode('SugarCompatibilityQueueHold');
      if (!n) throw new Error('Missing installed CPU queue witness');
      const widgets = (n as unknown as { widgets: { name: string; value: unknown }[] }).widgets;
      widgets.find((w) => w.name === 'token')!.value = token;
      widgets.find((w) => w.name === 'behavior')!.value = 'previews';
      app.graph.add(n);
    }, token);
    if (linear) await command(page, 'Comfy.ToggleLinear');
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      await (
        app as unknown as { queuePrompt(front: number, batch: number): Promise<void> }
      ).queuePrompt(0, 1);
    });
    return release;
  } catch (e) {
    await release();
    throw e;
  }
}
async function observeTakeover(page: Page, info: TestInfo, id: string, testId: string) {
  const running = async () => {
    if (id === 'S8') return [];
    const response = await page.request.get('/api/queue');
    await expect(response).toBeOK();
    const queue = (await response.json()) as { queue_running: [number, string][] };
    return queue.queue_running.map((item) => item[1]);
  };

  await expect
    .poll(async () => (await phase(page, testId)).painted)
    .toBe(true)
    .catch(() => {});
  const before = await phase(page, testId);
  if (!before.painted) {
    await info.attach('measured-host-state', {
      body: JSON.stringify({
        unreachedBehaviors: [id],
        stage: 'The installed native indicator did not paint before frame takeover',
        testId,
        before,
      }),
      contentType: 'application/json',
    });
    expect(
      before.painted,
      'The installed ' + testId + ' must visibly paint before testing frame suppression',
    ).toBe(true);
  }
  const started = await running();
  await frame(page, true);
  await expect(page.locator('html')).toHaveAttribute('data-sc-substitute-frame', '');
  const during = await phase(page, testId);
  await frame(page, false);
  await expect
    .poll(async () => (await phase(page, testId)).painted)
    .toBe(true)
    .catch(() => {});
  const after = await phase(page, testId);
  const held = await running();
  if (id !== 'S8' && (!started.length || !started.some((job) => held.includes(job)))) {
    await info.attach('measured-host-state', {
      body: JSON.stringify({
        unreachedBehaviors: [id],
        stage: 'The same native job must still be running after releasing the frame',
        started,
        held,
        before,
        during,
        after,
      }),
      contentType: 'application/json',
    });
    throw new Error('The native progress witness ended before frame release');
  }
  const actual = {
    nativeBefore: before.painted,
    frameHidden: !during.painted,
    nativeAfter: after.painted,
  };
  await observeInstalledBehavior(info, { testId, started, held, before, during, after }, actual);
  expect(
    actual,
    id +
      ': frame takeover hides the genuine ' +
      testId +
      ' while active, then returns the indicator to its original visible state',
  ).toEqual({ nativeBefore: true, frameHidden: true, nativeAfter: true });
}
for (const [id, testId, title] of [
  ['S7', 'queue-inline-progress', 'the active native inline progress bar'],
  ['S8', 'queue-notification-banner', 'the mounted native queue notification banner'],
  ['S9', 'linear-progress-overall', 'the visible native linear workflow progress bar'],
] as const) {
  test(
    'Substitute frame hides and restores ' + title,
    { tag: '@browser' },
    async ({ loaded: page, request }, info) => {
      await waitForWorkflowRestore(page);
      await frame(page, false);
      await setting(page, 'Comfy.Queue.QPOV2', true);
      await setting(page, 'Comfy.Queue.ShowRunProgressBar', true);
      // The host stores nothing for a value equal to its default; the user's choice is stored here
      // so the frame hides the bar they asked for and gives it back.
      await request.post('/api/settings/Comfy.Queue.ShowRunProgressBar', { data: true });
      let release: (() => Promise<void>) | null = null;
      try {
        if (id === 'S8') {
          await page.evaluate(async () => {
            const { api } = await import('/scripts/api.js');
            (api as unknown as EventTarget).dispatchEvent(
              new CustomEvent('promptQueueing', {
                detail: { requestId: 'native-banner-queued', batchCount: 2 },
              }),
            );
          });
        } else release = await heldBrowserWorkflow(page, request, id === 'S9');
        await observeTakeover(page, info, id, testId);
      } finally {
        if (release) await release();
      }
    },
  );
}

test('the Substitute Generate action follows the mounted primary native Run button through disable and restore', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await frame(page, true);
  const native = page.locator('.actionbar').getByTestId('queue-button'),
    generate = page
      .locator('.sc-substitute-frame')
      .getByRole('button', { name: 'Generate', exact: true });
  await expect(generate).toBeVisible();
  const states: { native: boolean; generate: boolean }[] = [];
  for (const disabled of [false, true, false]) {
    await native.evaluate((el, disabled) => {
      (el as HTMLButtonElement).disabled = disabled;
    }, disabled);
    await expect
      .poll(() => generate.isDisabled())
      .toBe(disabled)
      .catch(() => {});
    states.push({ native: await native.isDisabled(), generate: await generate.isDisabled() });
  }
  await observeInstalledBehavior(
    info,
    { states, primary: await native.getAttribute('aria-label') },
    states,
  );
  expect(
    states,
    'S85: the enabled, disabled and restored primary native Run states are mirrored by the actual Substitute Generate control',
  ).toEqual([false, true, false].map((disabled) => ({ native: disabled, generate: disabled })));
});

test(
  'the frame restores the selected native job as its own graph with the recorded nodes, connection and titles',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await waitForWorkflowRestore(page);
    await frame(page, true);
    const payload = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        loadGraphData(d: unknown): Promise<void>;
        graphToPrompt(): Promise<{ workflow: unknown; output: unknown }>;
      };
      await host.loadGraphData({
        version: 0.4,
        nodes: [],
        links: [],
        groups: [],
        extra: {},
        last_node_id: 0,
        last_link_id: 0,
      });
      const color = window.LiteGraph?.createNode('EmptyImage'),
        preview = window.LiteGraph?.createNode('PreviewImage');
      if (!color || !preview) throw new Error('Native color and preview nodes are required');
      color.title = 'Archived queue swatch';
      preview.title = 'Archived queue preview';
      app.graph.add(color);
      app.graph.add(preview);
      (color as unknown as { connect(slot: number, node: unknown, input: number): void }).connect(
        0,
        preview,
        0,
      );
      return host.graphToPrompt();
    });
    const sent = await request.post('/api/prompt', {
      data: {
        prompt: payload.output,
        extra_data: {
          extra_pnginfo: { workflow: payload.workflow },
          sugarcubes_output_saving: { workflow_name: 'Archived swatch graph' },
        },
      },
    });
    await expect(sent).toBeOK();
    const id = (await sent.json()).prompt_id;
    await expect
      .poll(async () => Object.hasOwn(await (await request.get('/api/history/' + id)).json(), id))
      .toBe(true);
    const read = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const graph = app.graph as unknown as {
          _nodes: {
            id: string | number;
            title: string;
            type: string;
            inputs?: { link: unknown }[];
          }[];
        };
        return graph._nodes.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          connected: n.inputs?.some((i) => i.link != null) ?? false,
        }));
      });
    const expected = await read();
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      await (app as unknown as { loadGraphData(d: unknown): Promise<void> }).loadGraphData({
        version: 0.4,
        nodes: [],
        links: [],
        groups: [],
        extra: {},
        last_node_id: 0,
        last_link_id: 0,
      });
      const other = window.LiteGraph?.createNode('EmptyImage');
      if (!other) throw new Error('Missing native image node');
      other.title = 'Current unrelated swatch';
      app.graph.add(other);
    });
    const before = await read(),
      opening = await openGenerationQueue(page);
    await page
      .locator('.sc-generation-queue-row[data-job-id="' + id + '"]')
      .click({ button: 'right' });
    await page.getByText('Open as Workflow Tab', { exact: true }).click();
    await expect
      .poll(read)
      .toEqual(expected)
      .catch(() => {});
    const after = await read();
    const actual = {
      archived: after.map((n) => [n.type, n.title, n.connected]),
      exact: JSON.stringify(after) === JSON.stringify(expected),
      previous: before.map((n) => n.title),
    };
    await observeInstalledBehavior(info, { id, before, expected, after, opening }, actual);
    expect(
      actual,
      'S173: the selected job opens its exact native graph in the workflow canvas, including both named nodes and the saved image link',
    ).toEqual({
      archived: [
        ['EmptyImage', 'Archived queue swatch', false],
        ['PreviewImage', 'Archived queue preview', true],
      ],
      exact: true,
      previous: ['Current unrelated swatch'],
    });
  },
);

test(
  'the stored native run-progress preference defaults off and an explicit queue-menu choice survives reloading',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const key = 'Comfy.Queue.ShowRunProgressBar',
      path = '/api/settings/' + key;
    await frame(page, false);
    await expect(
      await request.post(path, { headers: { 'content-type': 'application/json' }, data: 'null' }),
    ).toBeOK();
    const saved = async () => (await request.get(path)).json() as Promise<boolean | null>;
    const unset = await saved();
    await frame(page, true);
    await expect
      .poll(saved)
      .toBe(false)
      .catch(() => {});
    const defaulted = await saved();
    const menu = async () => {
      await openGenerationQueue(page);
      await page
        .locator('.sc-generation-queue:visible')
        .getByRole('button', { name: 'More options' })
        .click();
      return page.getByRole('menuitemcheckbox', { name: /Show run progress bar/ });
    };
    let choice = await menu();
    const initial = await choice.getAttribute('aria-checked');
    await choice.click();
    await expect
      .poll(saved)
      .toBe(true)
      .catch(() => {});
    const chosen = await saved();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForWorkflowRestore(page);
    await frame(page, true);
    choice = await menu();
    const restored = await choice.getAttribute('aria-checked');
    const actual = { unset, defaulted, initial, chosen, restored, persisted: await saved() };
    await observeInstalledBehavior(info, { path, actual }, actual);
    expect(
      actual,
      'P26: an unset server preference becomes off, and choosing Show run progress bar is reflected in both the reopened queue and native user settings',
    ).toEqual({
      unset: null,
      defaulted: false,
      initial: 'false',
      chosen: true,
      restored: 'true',
      persisted: true,
    });
  },
);

test('replacing the native action bar while one job runs releases its retired cancel control', async ({
  loaded: page,
  request,
}, info) => {
  await waitForWorkflowRestore(page);
  const release = await heldBrowserWorkflow(page, request, false);
  try {
    const running = async () => {
      const r = await request.get('/api/queue');
      await expect(r).toBeOK();
      return (await r.json()).queue_running.map((row: unknown[]) => String(row[1])) as string[];
    };
    await expect.poll(running).toHaveLength(1);
    const beforeJobs = await running();
    await frame(page, true);
    const cancel = page
      .locator('.actionbar-container button[aria-label="Cancel current run"]')
      .first();
    const old = await cancel.elementHandle().catch(() => null);
    const before = old
      ? await old.evaluate((n) => ({
          disabled: (n as HTMLButtonElement).disabled,
          marked: n.hasAttribute('data-sc-generation-native'),
        }))
      : null;
    await command(page, 'Workspace.ToggleFocusMode');
    if (old)
      await expect
        .poll(() => old.evaluate((n) => n.isConnected))
        .toBe(false)
        .catch(() => {});
    const retired = old ? await old.evaluate((n) => !n.isConnected) : false;
    await command(page, 'Workspace.ToggleFocusMode');
    const next = await cancel.elementHandle().catch(() => null);
    const current = next
      ? await next.evaluate(
          (n, old) => ({
            new: n !== old,
            disabled: (n as HTMLButtonElement).disabled,
            marked: n.hasAttribute('data-sc-generation-native'),
          }),
          old,
        )
      : null;
    const oldReleased = old
      ? await old.evaluate((n) => !n.hasAttribute('data-sc-generation-native'))
      : false;
    const afterJobs = await running();
    const projected = page.getByRole('button', { name: 'Cancel generation', exact: true });
    const active = (await projected.count()) === 1 && (await projected.isEnabled());
    const actual = {
      before,
      retired,
      current,
      oldReleased,
      active,
      sameJob: beforeJobs.length === 1 && beforeJobs[0] === afterJobs[0],
    };
    await observeInstalledBehavior(info, { beforeJobs, afterJobs, actual }, actual);
    expect(
      actual,
      'P14: focus mode retires the running native toolbar; its replacement owns Cancel, the old control loses the frame marker and the same native job remains cancellable',
    ).toEqual({
      before: { disabled: false, marked: true },
      retired: true,
      current: { new: true, disabled: false, marked: true },
      oldReleased: true,
      active: true,
      sameJob: true,
    });
  } finally {
    await release();
  }
});
