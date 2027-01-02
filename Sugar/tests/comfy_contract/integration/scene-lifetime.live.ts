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
/** Stop, skip, fail and recover inside actual native scene groups. */
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { command } from '../support/NativeWorkflow.js';
import { expectBrowserError } from '../support/BrowserErrorGate.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { quiet, sceneNotice, watchSceneNotices } from '../support/SceneNotices.js';
import {
  observeSceneResults,
  sceneHistory,
  sceneQueueRoute,
  sceneWorkflow,
  submittedScenes,
  type SceneGate,
} from '../support/SceneWorkflow.js';

const gates = '/api/sugar-test-host/queue-gates';
async function nativeQueue(request: APIRequestContext) {
  const queue = await request.get('/api/queue');
  await expect(queue).toBeOK();
  const { queue_running, queue_pending } = (await queue.json()) as {
    queue_running: [number, string][];
    queue_pending: [number, string][];
  };
  return {
    running: queue_running.map((row) => row[1]),
    waiting: queue_pending.sort(([a], [b]) => a - b).map((row) => row[1]),
  };
}
const titles = ['Morning', 'Noon', 'Dusk', 'Evening', 'Night'];
const script = (values: string[]) =>
  values.map((value, i) => '**' + titles[i] + '\n' + value).join('\n\n');

/** Hold the third job by wiring its prompt text to the compatibility worker's gate input. */
async function atDusk(
  page: Page,
  request: APIRequestContext,
  behavior: SceneGate,
  act: (release: () => Promise<void>, ids: string[]) => Promise<void>,
) {
  const opened = await request.post(gates);
  await expect(opened).toBeOK();
  const { token } = (await opened.json()) as { token: string };
  const release = async () => {
    await expect(await request.delete(gates + '/' + token)).toBeOK();
  };
  try {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const outputs = await sceneWorkflow(
      page,
      [
        script(titles.map((title, i) => (i === 2 ? token : title))),
        script(titles.map((t) => 'second ' + t)),
      ],
      { gate: behavior },
    );
    const slots = await observeSceneResults(page);
    const notices = await watchSceneNotices(page);
    const sent = submittedScenes(page);
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect.poll(() => sent.ids.length).toBe(5);
    await expect
      .poll(() => nativeQueue(request))
      .toEqual({ running: [sent.ids[2]], waiting: sent.ids.slice(3) });
    await act(release, sent.ids);
    await expect.poll(() => nativeQueue(request)).toEqual({ running: [], waiting: [] });
    sent.stop();
    expect(new Set(sent.ids).size).toBe(5);
    expect(sent.ids).toHaveLength(5);
    return { ids: sent.ids, outputs, slots, notices };
  } finally {
    await release();
  }
}

for (const control of ['Skip', 'Stop', 'Error'] as const) {
  test(
    control + ' during the third scene of two Cubes accounts for every scene in the run',
    { tag: '@browser' },
    async ({ loaded: page, request }, info) => {
      const stop = control === 'Stop',
        fail = control === 'Error';
      const { ids, outputs, slots, notices } = await atDusk(
        page,
        request,
        fail ? 'error' : 'interrupt',
        async (release) => {
          if (fail) return release();
          const button = page.getByRole('button', {
            name: stop ? 'Cancel generation' : 'Skip generation',
            exact: true,
          });
          const [interrupted] = await Promise.all([
            page.waitForResponse(
              (r) =>
                r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/interrupt'),
            ),
            button.click(),
          ]);
          expect(interrupted.ok()).toBe(true);
        },
      );
      const completed = stop ? ids.slice(0, 3) : ids;
      const history = await sceneHistory(request, completed);
      const ended = history.map((job) => job.status.messages.at(-1)?.[0]);
      const text = history.map((row) => row.outputs[outputs[1]!]?.text?.[0]);
      if (stop) {
        const all = (await (await request.get('/api/history')).json()) as Record<string, unknown>;
        expect(ids.slice(3).filter((id) => id in all)).toEqual([]);
      }
      const expected = titles.map((title, i) =>
        i === 2 ? (fail ? 'failed' : 'cancelled') : stop && i > 2 ? 'cancelled' : 'output',
      );
      const read = async () => slots.evaluate((read) => read().map((scene) => scene.reason));
      await expect.poll(read).toEqual(expected);
      const reasons = await read();
      if (fail) await expect(sceneNotice(page)).toContainText('1 of 5 scenes failed');
      expect((await notices()).mounts).toEqual({ ...quiet, notices: fail ? 1 : 0 });
      await observeInstalledBehavior(info, { ids, ended, reasons, text }, { ended, reasons });
      expect(ended).toEqual(
        completed.map((_, i) =>
          i === 2 ? (fail ? 'execution_error' : 'execution_interrupted') : 'execution_success',
        ),
      );
      for (const [i, title] of titles.slice(0, completed.length).entries())
        if (i !== 2) expect(text[i]).toBe('second ' + title);
    },
  );
}

/** Disconnect the page while the independent worker completes the last three jobs. */
async function finishOffline(page: Page, request: APIRequestContext, gate: 'hold' | 'error') {
  return atDusk(page, request, gate, async (release, ids) => {
    const socket = await page.evaluateHandle(async (holdReconnect) => {
      const { api } = await import('/scripts/api.js');
      const host = api as unknown as EventTarget & {
        socket: WebSocket;
        createSocket(reconnect?: boolean): Promise<void>;
      };
      // Hold just the real reconnect attempt while the worker finishes. Unrelated HTTP requests
      // (including the blueprint library) continue normally.
      const connect = host.createSocket;
      let resume!: () => void;
      const ready = new Promise<void>((resolve) => {
        resume = resolve;
      });
      if (holdReconnect) {
        host.createSocket = async (reconnect) => {
          await ready;
          await connect.call(host, reconnect);
        };
      }
      let connected = false;
      host.addEventListener(
        'reconnected',
        () => {
          connected = true;
        },
        { once: true },
      );
      return {
        close: () =>
          new Promise<void>((resolve) => {
            const socket = host.socket;
            socket.addEventListener('close', () => resolve(), { once: true });
            socket.close();
          }),
        restored: () => connected,
        resume: () => {
          if (holdReconnect) host.createSocket = connect;
          resume();
        },
      };
    }, gate === 'error');
    try {
      if (gate === 'hold') await page.context().setOffline(true);
      await socket.evaluate((client) => client.close());
      await release();
      const history = await sceneHistory(request, ids);
      expect(await socket.evaluate((client) => client.restored())).toBe(false);
      if (gate === 'hold') expect(history.every((row) => row.status.completed)).toBe(true);
      expect(history.map((row) => row.status.messages.at(-1)?.[0])).toEqual(
        ids.map((_, index) =>
          gate === 'error' && index === 2 ? 'execution_error' : 'execution_success',
        ),
      );
    } finally {
      await socket.evaluate((client) => client.resume());
      if (gate === 'hold') await page.context().setOffline(false);
    }
    await expect.poll(() => socket.evaluate((client) => client.restored())).toBe(true);
  });
}

test('a real websocket reconnect fills every scene that finished offline without another submission', async ({
  loaded: page,
  request,
}, info) => {
  expectBrowserError(info, 'net::ERR_INTERNET_DISCONNECTED');
  const { ids, slots } = await finishOffline(page, request, 'hold');
  const read = async () =>
    slots.evaluate((read) =>
      read().map(({ title, prompts }) => ({ title, ids: [...new Set(prompts)] })),
    );
  await expect.poll(read).toEqual(titles.map((title, i) => ({ title, ids: ['prompt:' + ids[i]] })));
  const recovered = await read();
  await observeInstalledBehavior(
    info,
    { ids, recovered },
    { titles: recovered.map((s) => s.title), jobs: recovered.map((s) => s.ids.length) },
  );
});

test(
  'reconnecting recovers one missed scene error from the exact job history',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const { ids, slots, notices } = await finishOffline(page, request, 'error');
    const read = () => slots.evaluate((get) => get().map((s) => s.reason));
    await expect.poll(read).toEqual(['output', 'output', 'failed', 'output', 'output']);
    const notice = sceneNotice(page);
    await expect(notice).toContainText('1 of 5 scenes failed');
    await expect(notice).toContainText('Dusk');
    const observed = await notices();
    // Newer Comfy frontends also replay the missed error on reconnect.
    expect([[], [ids[2]]]).toContainEqual(observed.errors);
    for (const toast of observed.toasts) expect(toast).toMatch(/reconnect|connection lost/i);
    expect(observed.mounts).toEqual({ ...quiet, notices: 1, toasts: observed.toasts.length });
    await notice.getByRole('button', { name: 'Details' }).click();
    const details = page.getByRole('dialog', { name: 'Scene failures' });
    await expect(details.locator('li')).toHaveCount(1);
    await expect(details.locator('li')).toContainText(ids[2]!);
    await expect(details).not.toContainText('ComfyUI did not provide');
    await observeInstalledBehavior(
      info,
      { ids, observed },
      {
        reasons: await read(),
        notices: observed.mounts.notices,
        entries: await details.locator('li').count(),
      },
    );
  },
);

test('a refused third scene reports the confirmed count and never sends later scenes', async ({
  loaded: page,
  request,
}, info) => {
  const reason = 'Scene test refused the third job';
  expectBrowserError(info, reason);
  await sceneWorkflow(page, [script(titles), script(titles.map((t) => 'second ' + t))]);
  const notices = await watchSceneNotices(page);
  const slots = await observeSceneResults(page);
  let attempt = 0;
  await page.route('**' + sceneQueueRoute, async (route) => {
    if (++attempt !== 3) return route.fallback();
    await route.fulfill({
      status: 400,
      json: {
        accepted: false,
        error: { type: 'refused', message: reason, details: '' },
        node_errors: {},
      },
    });
  });
  const sent = submittedScenes(page);
  await command(page, 'Comfy.QueuePrompt');
  sent.stop();
  expect(sent.ids).toHaveLength(3);
  await expect(page.getByText(/2 of 5 scenes confirmed/).first()).toBeVisible();
  const history = await sceneHistory(request, sent.ids.slice(0, 2));
  const read = async () => slots.evaluate((read) => read().map((s) => s.reason));
  await expect.poll(read).toEqual(['output', 'output', 'failed', 'cancelled', 'cancelled']);
  expect((await notices()).mounts).toEqual({ ...quiet, notices: 1 });
  await expect(sceneNotice(page)).toContainText(reason);
  const reasons = await read();
  await observeInstalledBehavior(
    info,
    { attempt, ids: sent.ids, reasons },
    { attempt, completed: history.filter((j) => j.status.completed).length, reasons },
  );
});

test('serial scene runs require a verifiable single workflow host before submitting any job', async ({
  loaded: page,
  request,
}, info) => {
  await sceneWorkflow(page, [script(titles)]);
  const settings = (await (await request.get('/api/system_stats')).json()) as {
    system: { argv: string[] };
  };
  expect(settings.system.argv.length).toBeGreaterThan(0);
  const sent = submittedScenes(page);
  const path = '**/system_stats';
  const counts: number[] = [];
  const notices = await watchSceneNotices(page);
  for (const [argv, message] of [
    [['main.py', '--max-concurrent-workflows', '2'], /one workflow at a time/],
    [null, /Could not verify/],
  ] as const) {
    await page.route(path, (r) => r.fulfill({ json: { system: { argv } } }), { times: 1 });
    await command(page, 'Comfy.QueuePrompt');
    await expect(page.getByText(message).first()).toBeVisible();
    await expect(sceneNotice(page)).not.toContainText(titles[0]!);
    counts.push(sent.ids.length);
    expect((await notices()).mounts).toEqual({ ...quiet, notices: counts.length });
    await sceneNotice(page).getByRole('button', { name: 'Dismiss' }).click();
  }
  sent.stop();
  const { running, waiting } = await nativeQueue(request);
  await observeInstalledBehavior(
    info,
    { counts, running, waiting },
    { counts, jobs: running.length + waiting.length },
  );
  expect(counts).toEqual([0, 0]);
  expect([...running, ...waiting]).toEqual([]);
});
