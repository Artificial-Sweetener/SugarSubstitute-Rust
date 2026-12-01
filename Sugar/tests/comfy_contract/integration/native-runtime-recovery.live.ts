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

import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { withHeldNativeQueue, submitNativePreview } from '../support/HeldNativeQueue.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyWorkflowExecutionRuntime } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowExecutionRuntime.js';

async function preview(request: APIRequestContext, color: number, clientId?: string) {
  const received = await request.post('/prompt', {
    data: {
      client_id: clientId,
      prompt: {
        '1': { class_type: 'EmptyImage', inputs: { width: 16, height: 16, batch_size: 1, color } },
        '2': { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
      },
    },
  });
  await expect(received).toBeOK();
  const id = (await received.json()).prompt_id as string;
  const image = async () => {
    const response = await request.get('/history/' + id);
    return (await response.json())[id]?.outputs?.['2']?.images?.[0]?.filename as string | undefined;
  };
  await expect.poll(image).toBeTruthy();
  return { id, file: await image() };
}

test('the workflow history adapter restores only its exact native output and cancels a second active workflow', async ({
  loaded: page,
  request,
}, info) => {
  const a = await preview(request, 0x1144fe),
    b = await preview(request, 0xc83b14);
  expect(a.file).not.toBe(b.file);
  const requested: string[] = [];
  let arrived = () => {};
  const waiting = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  let resume = () => {};
  const late = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/history/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!;
    requested.push(id);
    if (id === b.id) {
      arrived();
      await late;
    }
    await route.continue().catch(() => {});
  });
  const recovery = await page.evaluateHandle(
    async ({ a, b }) => {
      const base = '/extensions/SugarCubes/comfyui/ui/execution/';
      const { api } = await import('/scripts/api.js');
      const {
        WorkflowRunRegistry,
      }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowRunRegistry.js') =
        await import(base + 'application/WorkflowRunRegistry.js');
      const {
        WorkflowResultStore,
      }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js') =
        await import(base + 'application/WorkflowResultStore.js');
      const {
        WorkflowExecutionIngestor,
      }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowExecutionIngestor.js') =
        await import(base + 'application/WorkflowExecutionIngestor.js');
      const {
        ComfyWorkflowHistoryAdapter,
      }: typeof import('../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowHistoryAdapter.js') =
        await import(base + 'infrastructure/ComfyWorkflowHistoryAdapter.js');
      const {
        promptId,
        workflowSessionId,
        outputSourceId,
      }: typeof import('../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js') =
        await import(base + 'domain/ExecutionIdentity.js');
      const results = new WorkflowResultStore(),
        runs = new WorkflowRunRegistry();
      const errors: string[] = [];
      const ingestor = new WorkflowExecutionIngestor({
        results,
        runs,
        clock: {
          now: () => Date.now(),
          later: (ms, fn) => {
            const timer = setTimeout(fn, ms);
            return () => clearTimeout(timer);
          },
        },
        logger: console,
        recover: () => {},
      });
      const source = {
        id: outputSourceId('2'),
        executionPath: '2',
        label: 'PreviewImage',
        breadcrumb: [],
        order: 0,
      };
      const contexts = [a, b].map((job) => ({
        session: { sessionId: workflowSessionId(job.id), title: job.id, path: '', generation: 1 },
        sources: [source],
      }));
      results.synchronize(contexts.map((c) => c.session));
      for (const [i, job] of [a, b].entries())
        ingestor.accepted(ingestor.submitting(contexts[i]!), promptId(job.id));
      const history = new ComfyWorkflowHistoryAdapter({
        api,
        runs,
        results,
        ingestor,
        logger: { error: (...args) => errors.push(args.map(String).join(' ')) },
      });
      const foreign = await history.reconcile(promptId('unassociated-native-job'));
      const first = history.reconcile(promptId(a.id)),
        coalesced = first === history.reconcile(promptId(a.id));
      const second = history.reconcile(promptId(b.id));
      return {
        cancel: () => history.cancelSession(contexts[1]!.session.sessionId),
        async finish() {
          const counts = await Promise.all([first, second]);
          const filenames = contexts.map(
            (c) =>
              results
                .read(c.session.sessionId)
                ?.outputs.flatMap((o) => o.items.map((i) => i.file.filename)) ?? [],
          );
          return { counts, foreign, coalesced, filenames, errors };
        },
        dispose: () => {
          history.dispose();
          ingestor.dispose();
          runs.dispose();
          results.dispose();
        },
      };
    },
    { a, b },
  );
  try {
    await waiting;
    await recovery.evaluate((h) => h.cancel());
    resume();
    const result = await recovery.evaluate((h) => h.finish());
    const actual = {
      counts: result.counts,
      foreign: result.foreign,
      coalesced: result.coalesced,
      ownImage: result.filenames[0]?.length === 1 && result.filenames[0][0] === a.file,
      cancelledImages: result.filenames[1],
      requests: [a, b].map((j) => requested.filter((id) => id === j.id).length),
      foreignRequests: requested.filter((id) => id !== a.id && id !== b.id),
    };
    await observeInstalledBehavior(info, { a, b, requested, result }, actual);
    expect(
      actual,
      'S17: the exact-job Comfy history request restores only the selected image, cancels the other session, coalesces duplicates and refuses foreign IDs',
    ).toEqual({
      counts: [1, 0],
      foreign: 0,
      coalesced: true,
      ownImage: true,
      cancelledImages: [],
      requests: [1, 1],
      foreignRequests: [],
    });
  } finally {
    resume();
    await recovery.evaluate((h) => h.dispose());
  }
});

/** Observe the real workflow progress store while its installed Comfy event adapter handles native jobs. */
async function watchWorkflowEvents(page: Page, standalone: boolean) {
  return page.evaluateHandle(async (standalone) => {
    const { app } = await import('/scripts/app.js'),
      { api } = await import('/scripts/api.js');
    const base = '/extensions/SugarCubes/comfyui/ui/execution/';
    const {
      WorkflowProgressStore,
    }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowProgressStore.js') =
      await import(base + 'application/WorkflowProgressStore.js');
    const {
      createComfyWorkflowExecutionRuntime,
    }: typeof import('../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowExecutionRuntime.js') =
      await import(base + 'infrastructure/ComfyWorkflowExecutionRuntime.js');
    const runtime: ComfyWorkflowExecutionRuntime | null = standalone
      ? createComfyWorkflowExecutionRuntime({
          app,
          api,
          logger: console,
          resolveWildcards: () => false,
        })
      : null;
    const store = runtime?.progress ?? WorkflowProgressStore.prototype;
    const trace: { event: string; id: string; node?: string; value?: number; max?: number }[] = [];
    const started = store.started,
      sampler = store.sampler,
      terminal = store.terminal;
    store.started = function (id) {
      trace.push({ event: 'started', id });
      return started.call(this, id);
    };
    store.sampler = function (id, node, value, max) {
      trace.push({ event: 'sampler', id, node, value, max });
      return sampler.call(this, id, node, value, max);
    };
    store.terminal = function (id) {
      trace.push({ event: 'terminal', id });
      return terminal.call(this, id);
    };
    runtime?.install();
    return {
      read: () => [...trace],
      clientId: (api as unknown as { clientId: string }).clientId,
      retire: () => runtime?.dispose(),
      close: () => {
        runtime?.dispose();
        store.started = started;
        store.sampler = sampler;
        store.terminal = terminal;
      },
    };
  }, standalone);
}

test('native workflow progress and terminal events retain their own prompt identities while another job waits', async ({
  loaded: page,
  request,
}, info) => {
  const witness = await watchWorkflowEvents(page, false);
  const clientId = await witness.evaluate((o) => o.clientId);
  try {
    await withHeldNativeQueue(
      request,
      async (held, _submit, release) => {
        const neighbor = await submitNativePreview(
          request,
          'Separate native workflow event',
          clientId,
        );
        const before = await witness.evaluate((o) => o.read());
        await release();
        await expect
          .poll(async () => {
            const r = await request.get('/history/' + neighbor);
            return Object.hasOwn(await r.json(), neighbor);
          })
          .toBe(true);
        await expect
          .poll(
            () => witness.evaluate((o) => o.read().filter((e) => e.event === 'terminal').length),
            { timeout: 1800 },
          )
          .toBeGreaterThanOrEqual(2)
          .catch(() => {});
        const after = await witness.evaluate((o) => o.read());
        const own = after.filter((e) => e.id === 'prompt:' + held),
          other = after.filter((e) => e.id === 'prompt:' + neighbor);
        const statuses = (group: typeof after) =>
          group.filter((e) => e.event !== 'sampler').map((e) => e.event);
        const values = [
          ...new Set(
            own
              .filter((e) => e.event === 'sampler' && e.node === '1' && e.max === 10)
              .map((e) => e.value),
          ),
        ];
        const actual = {
          separateWhileWaiting: !before.some((e) => e.id === 'prompt:' + neighbor),
          own: statuses(own),
          values,
          other: statuses(other),
          neighborReceivedHeldSteps: other.some((e) => e.event === 'sampler' && e.max === 10),
        };
        await observeInstalledBehavior(info, { held, neighbor, before, after, actual }, actual);
        expect(
          actual,
          'S18: the submitted native job owns its two preview progress values, starts and completes once, and the neighboring job receives only its own lifecycle',
        ).toEqual({
          separateWhileWaiting: true,
          own: ['started', 'terminal'],
          values: [3, 7],
          other: ['started', 'terminal'],
          neighborReceivedHeldSteps: false,
        });
      },
      { clientId, behavior: 'previews' },
    );
  } finally {
    await witness.evaluate((o) => o.close());
  }
});

test('replacing a workflow runtime retires its native event listeners before the next real job starts', async ({
  loaded: page,
  request,
}, info) => {
  const old = await watchWorkflowEvents(page, true);
  try {
    const first = await preview(request, 0x346712, await old.evaluate((o) => o.clientId));
    await expect
      .poll(() => old.evaluate((o) => o.read().filter((e) => e.event === 'terminal').length))
      .toBeGreaterThan(0);
    await old.evaluate((o) => o.retire());
    const replacement = await watchWorkflowEvents(page, true);
    try {
      const second = await preview(
        request,
        0x885531,
        await replacement.evaluate((o) => o.clientId),
      );
      await expect
        .poll(
          () => replacement.evaluate((o) => o.read().filter((e) => e.event === 'terminal').length),
          { timeout: 2200 },
        )
        .toBeGreaterThan(0)
        .catch(() => {});
      const prior = await old.evaluate((o) => o.read()),
        next = await replacement.evaluate((o) => o.read());
      const lifecycle = (trace: typeof prior, id: string) =>
        trace.filter((e) => e.id === 'prompt:' + id && e.event !== 'sampler').map((e) => e.event);
      const actual = {
        first: lifecycle(prior, first.id),
        retired: lifecycle(prior, second.id),
        replacement: lifecycle(next, second.id),
        replayed: lifecycle(next, first.id),
      };
      await observeInstalledBehavior(info, { first, second, prior, next }, actual);
      expect(
        actual,
        'S18-release: once a real runtime is disposed, the replacement alone sees the second native prompt start and finish exactly once',
      ).toEqual({
        first: ['started', 'terminal'],
        retired: [],
        replacement: ['started', 'terminal'],
        replayed: [],
      });
    } finally {
      await replacement.evaluate((o) => o.close());
    }
  } finally {
    await old.evaluate((o) => o.close());
  }
});
