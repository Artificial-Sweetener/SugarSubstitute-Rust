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

import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { openGenerationQueue } from '../support/GenerationQueueButton.js';
import { seededNativeCube } from '../support/SeededNativeCube.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyQueueApi } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
import { expectBrowserError } from '../support/BrowserErrorGate.js';

async function jobState(request: APIRequestContext, id: string) {
  const response = await request.get('/api/jobs/' + encodeURIComponent(id));
  if (!response.ok()) return 'HTTP ' + response.status();
  return (await response.json()).status as string;
}

test('a historical native job key with reserved characters opens and cancels only the selected waiting row', async ({
  loaded: page,
  request,
}, info) => {
  await withHeldNativeQueue(request, async (_running, submit) => {
    const nearby = await submit('Unaffected neighbor');
    const marker = {
      version: 0.4,
      nodes: [],
      links: [],
      extra: { compatibility: 'reserved job exact identity' },
    };
    const sent = await request.post('/api/prompt', {
      data: {
        prompt: {
          A: {
            class_type: 'EmptyImage',
            inputs: { width: 16, height: 16, batch_size: 1, color: 187 },
          },
          B: { class_type: 'PreviewImage', inputs: { images: ['A', 0] } },
        },
        extra_data: {
          sugarcubes_output_saving: { workflow_name: 'Reserved route fixture' },
          extra_pnginfo: { workflow: marker },
        },
      },
    });
    await expect(sent).toBeOK();
    const original = (await sent.json()).prompt_id;
    const changed = await request.post('/api/sugar-test-host/historical-job-id', {
      data: { original },
    });
    await expect(
      changed,
      'Install the historical pending record alongside its ordinary neighbor',
    ).toBeOK();
    const id = (await changed.json()).id as string;
    const calls: { method: string; path: string }[] = [];
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname;
      if (
        path.includes('/jobs/') &&
        (path.includes(original) || path.includes('compatibility%20route'))
      )
        calls.push({ method: r.method(), path });
    });
    const details: Promise<{ id?: string; status?: string }>[] = [];
    page.on('response', (r) => {
      const path = new URL(r.url()).pathname;
      if (r.request().method() === 'GET' && path.includes('/jobs/') && path.includes(original))
        details.push(r.json().catch(() => ({})));
    });
    const measured = await page.evaluate(async (id) => {
      const { api } = await import('/scripts/api.js');
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
      const {
        ComfyQueueActions,
      }: typeof import('../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js') =
        await import(uri);
      let changed = 0;
      const errors: string[] = [];
      const actions = new ComfyQueueActions(api as unknown as ComfyQueueApi, null, () => {
        changed++;
      });
      const detail = await actions.workflow(id).catch((e: unknown) => {
        errors.push(String(e));
        return null;
      });
      await actions.cancel(id).catch((e: unknown) => errors.push(String(e)));
      return { detail, changed, errors };
    }, id);
    const neighbor = await jobState(request, nearby),
      state = await jobState(request, id);
    const raw = await (await request.get('/api/queue')).json();
    const stillQueued = raw.queue_pending.some((item: unknown[]) => item[1] === id);
    const expected = '/api/jobs/' + encodeURIComponent(id);
    const detail = (await Promise.all(details))[0];
    const actual = {
      rightId: detail?.id === id,
      pendingStatus: detail?.status,
      workflowPreserved:
        measured.detail === null || JSON.stringify(measured.detail) === JSON.stringify(marker),
      changes: measured.changed,
      errors: measured.errors,
      neighbor,
      stillQueued,
      exactReads: calls.filter((c) => c.method === 'GET' && c.path === expected).length,
      exactCancels: calls.filter((c) => c.method === 'POST' && c.path === expected + '/cancel')
        .length,
    };
    await observeInstalledBehavior(
      info,
      { measured, id, detail, neighbor: nearby, neighborState: neighbor, state, calls, actual },
      actual,
    );
    expect(
      actual,
      'job-reserved-id: exactly one encoded detail lookup and cancel reach the historical native record, return its job identity and remove only that waiting job',
    ).toEqual({
      rightId: true,
      pendingStatus: 'pending',
      workflowPreserved: true,
      changes: 1,
      errors: [],
      neighbor: 'pending',
      stillQueued: false,
      exactReads: 1,
      exactCancels: 1,
    });
  });
});

test('a real websocket reconnect recovers the native job that completed while the browser was offline exactly once', async ({
  loaded: page,
  request,
}, info) => {
  // The scenario takes the browser offline, so requests in flight fail by design.
  expectBrowserError(info, 'net::ERR_INTERNET_DISCONNECTED');
  await withHeldNativeQueue(request, async (id, _submit, release) => {
    const feed = await page.evaluateHandle(async (id) => {
      const { api } = await import('/scripts/api.js');
      const client = api as unknown as ComfyQueueApi & { socket: WebSocket };
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
      const {
        ComfyQueueJobSource,
      }: typeof import('../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js') =
        await import(uri);
      const errors: string[] = [],
        transitions: string[] = [],
        transport: string[] = [];
      const source = new ComfyQueueJobSource(client, (e) => errors.push(String(e)));
      const stop = source.subscribe((snapshot) => {
        const job = snapshot.jobs.find((j) => j.id === id);
        if (job && transitions.at(-1) !== job.status) transitions.push(job.status);
      });
      const connected = () => transport.push('reconnected');
      const success = (event: Event) => {
        if ((event as CustomEvent).detail?.prompt_id === id) transport.push('success');
      };
      client.addEventListener('reconnected', connected);
      client.addEventListener('execution_success', success);
      return {
        read: () => ({
          transitions: [...transitions],
          transport: [...transport],
          errors: [...errors],
          matches: source.snapshot.jobs.filter((j) => j.id === id).length,
        }),
        disconnect: () => {
          if (client.socket?.readyState === WebSocket.OPEN) client.socket.close();
        },
        dispose: () => {
          stop();
          client.removeEventListener('reconnected', connected);
          client.removeEventListener('execution_success', success);
        },
      };
    }, id);
    try {
      await expect.poll(() => feed.evaluate((o) => o.read().transitions)).toContain('running');
      await page.context().setOffline(true);
      await feed.evaluate((o) => o.disconnect());
      await release();
      await expect.poll(() => jobState(request, id)).toBe('completed');
      const offline = await feed.evaluate((o) => o.read());
      await page.context().setOffline(false);
      await expect.poll(() => feed.evaluate((o) => o.read().transport)).toContain('reconnected');
      await expect
        .poll(() => feed.evaluate((o) => o.read().transitions))
        .toContain('completed')
        .catch(() => {});
      const restored = await feed.evaluate((o) => o.read());
      const actual = {
        offline: offline.transitions,
        // The browser heard no completion while offline; a newer host replays it on reconnect.
        missed: !offline.transport.includes('success'),
        reconnected: restored.transport.includes('reconnected'),
        transitions: restored.transitions,
        matches: restored.matches,
      };
      await observeInstalledBehavior(info, { id, offline, restored }, actual);
      expect(
        actual,
        'missed-terminal-job: when this job finishes offline, the reconnect reads its real history and publishes one completed row after running',
      ).toEqual({
        offline: ['running'],
        missed: true,
        reconnected: true,
        transitions: ['running', 'completed'],
        matches: 1,
      });
    } finally {
      await page.context().setOffline(false);
      await feed.evaluate((o) => o.dispose());
    }
  });
});

test(
  'the selected generation queue row applies its exact native seed beyond the JavaScript integer range',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const seed = await seededNativeCube(page);
    const digits = '18446744073709551615';
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const workflow = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return (app.graph as unknown as { serialize(): unknown }).serialize();
    });
    const body = {
      prompt: {
        [seed.instanceId + ':' + seed.nodeSymbol]: {
          class_type: 'RandomNoise',
          inputs: { noise_seed: '__exact_integer__' },
        },
        A: {
          class_type: 'EmptyImage',
          inputs: { width: 16, height: 16, batch_size: 1, color: 1234 },
        },
        B: { class_type: 'PreviewImage', inputs: { images: ['A', 0] } },
      },
      extra_data: {
        sugarcubes_output_saving: { workflow_name: 'Exact job seed' },
        extra_pnginfo: { workflow },
      },
    };
    const response = await request.post('/api/prompt', {
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify(body).replace('"__exact_integer__"', digits),
    });
    await expect(response).toBeOK();
    const id = (await response.json()).prompt_id;
    await expect.poll(() => jobState(request, id)).toBe('completed');
    const { pointer, obstruction } = await openGenerationQueue(page);
    const row = page.locator('.sc-generation-queue-row[data-job-id="' + id + '"]');
    await expect(
      row,
      'S167: the native completed job appears in the installed generation queue',
    ).toBeVisible();
    await row.click({ button: 'right' });
    const action = page.getByText('Use Seeds in Current Workflow', { exact: true });
    const [adoption] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/queue/job-seeds')),
      action.click(),
    ]);
    const receipt = await adoption.json();
    const read = () =>
      page.evaluate(async (target) => {
        const { app } = await import('/scripts/app.js');
        const uri = '/extensions/SugarCubes/comfyui/ui/workflow/ExactIntegerRelations.js';
        const {
          readExactDigits,
        }: typeof import('../../../frontend/comfyui/ui/workflow/ExactIntegerRelations.js') =
          await import(uri);
        const graph = app.graph as unknown as {
          serialize(): object;
          _nodes: {
            subgraph: {
              _nodes: {
                properties: { sugarcubes_symbol?: string };
                widgets: { name: string; value: unknown }[];
              }[];
            };
          }[];
        };
        const noise = graph._nodes[0]!.subgraph._nodes.find(
          (n) => n.properties.sugarcubes_symbol === target.nodeSymbol,
        );
        const widget = noise?.widgets.find((w) => w.name === target.inputName);
        return {
          digits: readExactDigits(graph, target, Number(widget?.value)),
          persisted: readExactDigits(graph.serialize(), target, Number(widget?.value)),
          nativeValue: String(widget?.value),
        };
      }, seed);
    await expect
      .poll(async () => (await read()).digits)
      .toBe(digits)
      .catch(() => {});
    const field = await read(),
      recorded = await (await request.get('/api/history/' + id)).text();
    const actual = {
      historyExact: recorded.includes(digits),
      received: receipt.seeds?.map((s: { digits: string }) => s.digits),
      digits: field.digits,
      persisted: field.persisted,
    };
    await observeInstalledBehavior(
      info,
      { seed, id, receipt, field, pointer, obstruction, actual },
      actual,
    );
    expect(
      actual,
      'S167: the selected job transfers its exact 20 decimal digits through the native row menu into the live and serialized Cube seed',
    ).toEqual({ historyExact: true, received: [digits], digits, persisted: digits });
  },
);
