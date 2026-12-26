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

/** Follow real jobs, queue changes and binary previews through the installed browser client. */
import { expect, test } from '../support/LiveComfy.js';
import { observeInstalledQueueProgress } from '../support/InstalledQueueProgress.js';
import type { Page } from '@playwright/test';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type {
  ComfyQueueApi,
  ComfyQueueJobSource,
} from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

async function frame(page: Page, enabled: boolean) {
  await page.evaluate((value) => window.SugarCubes.setSubstituteFrame(value), enabled);
}

async function watchQueue(page: Page) {
  const installed = await observeInstalledQueueProgress(page);
  return page
    .evaluateHandle(async ({ live, errors, close }) => {
      const module = '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
      const client = '/scripts/api.js';
      const { ComfyQueueJobSource: Source } = (await import(module)) as {
        ComfyQueueJobSource: typeof ComfyQueueJobSource;
      };
      const { api } = (await import(client)) as { api: ComfyQueueApi & { clientId: string } };
      const events: { type: string; id: string }[] = [],
        revoked: string[] = [];
      const urls = new Map<string, Promise<number[]>>();
      const source = new Source(
        api,
        (error) => errors.push(String(error)),
        live,
        () => null,
        {
          createObjectURL(blob) {
            return URL.createObjectURL(blob);
          },
          revokeObjectURL(url) {
            revoked.push(url);
            URL.revokeObjectURL(url);
          },
        },
      );
      const transitions = new Map<string, string[]>();
      const nativeEvent = (event: Event) => {
        const id = (event as CustomEvent<{ prompt_id?: string }>).detail?.prompt_id;
        if (id) events.push({ type: event.type, id });
      };
      const names = [
        'execution_start',
        'execution_error',
        'execution_interrupted',
        'execution_success',
      ];
      for (const name of names) api.addEventListener(name, nativeEvent);
      const unsubscribe = source.subscribe((snapshot) => {
        for (const { id, status } of snapshot.jobs) {
          const states = transitions.get(id) ?? [];
          if (states.at(-1) !== status) states.push(status);
          transitions.set(id, states);
        }
        const url = snapshot.progress.previewUrl;
        if (url && !urls.has(url)) {
          urls.set(
            url,
            fetch(url)
              .then((r) => r.blob())
              .then(async (blob) => {
                const bitmap = await createImageBitmap(blob);
                try {
                  const canvas = document.createElement('canvas');
                  canvas.width = bitmap.width;
                  canvas.height = bitmap.height;
                  const ctx = canvas.getContext('2d')!;
                  ctx.drawImage(bitmap, 0, 0);
                  return [bitmap.width, bitmap.height, ...ctx.getImageData(0, 0, 1, 1).data];
                } finally {
                  bitmap.close();
                }
              })
              .catch((error: unknown) => {
                errors.push(String(error));
                return [];
              }),
          );
        }
      });
      return {
        clientId: api.clientId,
        job(id: string) {
          const job = source.snapshot.jobs.find((j) => j.id === id);
          return {
            status: job?.status,
            error: job?.error,
            name: job?.workflowName,
            transitions: transitions.get(id) ?? [],
            events: events.filter((e) => e.id === id).map((e) => e.type),
            errors,
          };
        },
        async previews() {
          const ids = [...urls.keys()];
          return {
            pixels: await Promise.all(urls.values()),
            revoked: revoked.map((url) => ids.indexOf(url)),
            current: ids.indexOf(source.snapshot.progress.previewUrl ?? ''),
            errors,
          };
        },
        release() {
          unsubscribe();
          close();
          for (const name of names) api.removeEventListener(name, nativeEvent);
        },
      };
    }, installed)
    .finally(() => installed.dispose());
}

for (const lifecycle of ['mounted', 'released'] as const) {
  test(
    lifecycle + ' generation strip displays exactly the native waiting count and running state',
    async ({ loaded: page }, info) => {
      await frame(page, true);
      const badge = page.locator('.sc-generation-queue-badge');
      const cancel = page.getByRole('button', { name: 'Cancel generation', exact: true });
      await expect(cancel).toBeDisabled();
      const clientId = await page.evaluate(async () => {
        const client = '/scripts/api.js';
        const { api } = (await import(client)) as { api: { clientId: string } };
        return api.clientId;
      });
      await withHeldNativeQueue(
        page.request,
        async (running, submit) => {
          await submit('First waiting image');
          await expect(
            badge,
            'S168: one native job is waiting behind the running worker',
          ).toHaveText('1');
          const keep = await badge.evaluateHandle((el) => el);
          if (lifecycle === 'released') {
            await frame(page, false);
            await expect(badge, 'Releasing the frame detaches its waiting-count badge').toHaveCount(
              0,
            );
            await frame(page, true);
            await expect(badge).toHaveText('1');
          }
          const changes = await badge.evaluateHandle((el) => {
            const seen: string[] = [];
            const observer = new MutationObserver((entries) => {
              for (const entry of entries)
                if (entry.type === 'childList' || entry.type === 'characterData')
                  seen.push(el.textContent ?? '');
            });
            observer.observe(el, { childList: true, characterData: true, subtree: true });
            return () => {
              observer.disconnect();
              return seen;
            };
          });
          const next = await submit('Second waiting image');
          await expect(
            badge,
            (lifecycle === 'released' ? 'S168-release' : 'S168') +
              ': the live frame displays two waiting jobs, excluding the running job',
          ).toHaveText('2');
          const actual = {
            old: await keep.evaluate((el) => ({ connected: el.isConnected, text: el.textContent })),
            live: await badge.innerText(),
            ...(lifecycle === 'mounted' ? { enabled: await cancel.isEnabled() } : {}),
            deliveries: await changes.evaluate((read) => read()),
          };
          await observeInstalledBehavior(info, { running, next, actual }, actual);
          expect(
            actual,
            lifecycle === 'released'
              ? 'S168-release: only the replacement badge updates once; the detached badge retains its prior count'
              : 'S168: the original mounted strip updates once, keeps the running control enabled and displays both waiting jobs',
          ).toEqual({
            old: { connected: lifecycle === 'mounted', text: lifecycle === 'mounted' ? '2' : '1' },
            live: '2',
            ...(lifecycle === 'mounted' ? { enabled: true } : {}),
            deliveries: ['2'],
          });
          await keep.dispose();
          await changes.dispose();
        },
        { clientId },
      );
    },
  );
}

for (const operation of ['skip', 'interrupt', 'error'] as const) {
  test(
    operation +
      ' of a running native job reaches the installed generation queue once with its exact identity',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await frame(page, true);
      const observer = await watchQueue(page),
        clientId = await observer.evaluate((o) => o.clientId);
      try {
        await withHeldNativeQueue(
          page.request,
          async (running, submit, release) => {
            const neighbor = await submit('Unaffected waiting image');
            const read = () => observer.evaluate((o, id) => o.job(id), running);
            await expect.poll(async () => (await read()).status).toBe('running');
            if (operation === 'skip') {
              const skip = page.getByRole('button', { name: 'Skip generation', exact: true });
              await expect(
                skip,
                'S84: the running worker enables the Substitute interrupt control',
              ).toBeEnabled();
              const [response] = await Promise.all([
                page.waitForResponse(
                  (r) =>
                    r.request().method() === 'POST' &&
                    new URL(r.url()).pathname.endsWith('/interrupt'),
                ),
                skip.click(),
              ]);
              expect(
                response.ok(),
                'S84: the installed Substitute control sends a successful native interrupt',
              ).toBe(true);
            } else if (operation === 'interrupt') {
              await expect(
                await page.request.post('/api/interrupt', { data: { prompt_id: running } }),
              ).toBeOK();
            } else await release();
            const expected = operation === 'error' ? 'failed' : 'cancelled',
              event = operation === 'error' ? 'execution_error' : 'execution_interrupted';
            const key =
              operation === 'skip'
                ? 'S84'
                : operation === 'interrupt'
                  ? 'execution-interrupted-job'
                  : 'execution-error-job';
            await expect
              .poll(async () => (await read()).status, {
                message: key + ': the running row reaches the matching terminal status',
              })
              .toBe(expected);
            await expect
              .poll(() => observer.evaluate((o, id) => o.job(id).status, neighbor), {
                message: key + ': the independent waiting job completes normally',
              })
              .toBe('completed');
            const actual = await read(),
              other = await observer.evaluate((o, id) => o.job(id), neighbor);
            await observeInstalledBehavior(
              info,
              { running, neighbor, actual, other },
              {
                status: actual.status,
                error: actual.error,
                terminalStates: actual.transitions.filter((s) => s === expected),
                events: actual.events.filter((s) => s === event),
                neighbor: other.status,
              },
            );
            expect(
              actual.events.filter((e) => e === event),
              key + ': Comfy delivers one matching terminal event for that exact prompt',
            ).toEqual([event]);
            expect(
              actual.transitions.filter((s) => s === expected),
              key + ': this prompt transitions to its terminal state once',
            ).toEqual([expected]);
            expect(
              actual.name,
              key + ': the terminal row keeps the submitted workflow identity',
            ).toBe('Running');
            if (operation === 'error')
              expect(
                actual.error,
                'execution-error-job: the failed row reports the native node exception',
              ).toContain('Compatibility image evaluation failed');
            expect(
              other.events,
              key + ': that terminal error or interrupt belongs only to the running prompt',
            ).not.toContain(event);
          },
          { clientId, behavior: operation === 'skip' ? 'interrupt' : operation },
        );
      } finally {
        await observer.evaluate((o) => o.release());
        await observer.dispose();
      }
    },
  );
}

test(
  'replacing the native running preview revokes its exact old URL and releasing the queue revokes the last preview',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const observer = await watchQueue(page),
      clientId = await observer.evaluate((o) => o.clientId);
    try {
      await withHeldNativeQueue(
        page.request,
        async (running) => {
          const read = () => observer.evaluate((o) => o.previews());
          await expect
            .poll(async () => (await read()).pixels.length, {
              message:
                'preview-replacement-release: two distinct native preview packets are displayed for the held job',
            })
            .toBe(2);
          const before = await read();
          await observer.evaluate((o) => o.release());
          const after = await read();
          await observeInstalledBehavior(info, { running, before, after }, { before, after });
          expect(
            before,
            'preview-replacement-release: the second PNG is current and only the first object URL has been revoked',
          ).toMatchObject({
            pixels: [
              [2, 1, 17, 85, 204, 255],
              [2, 1, 200, 30, 90, 255],
            ],
            revoked: [0],
            current: 1,
            errors: [],
          });
          expect(
            after.revoked,
            'preview-replacement-release: releasing the final observer revokes the remaining preview exactly once',
          ).toEqual([0, 1]);
        },
        { clientId, behavior: 'previews' },
      );
    } finally {
      await observer.evaluate((o) => o.release());
      await observer.dispose();
    }
  },
);
