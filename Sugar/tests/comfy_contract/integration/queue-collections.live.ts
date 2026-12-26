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
/** Compare installed queue mutations against Comfy's own pending and completed collections. */
import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { submitNativePreview, withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import type { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
import type { ComfyQueueApi } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

async function nativeCollections(request: APIRequestContext) {
  const [queue, history] = await Promise.all([
    request.get('/api/queue'),
    request.get('/api/history'),
  ]);
  await expect(queue).toBeOK();
  await expect(history).toBeOK();
  const jobs: unknown = await queue.json();
  const finished: unknown = await history.json();
  if (!isRecord(jobs) || !isRecord(finished))
    throw new Error('Comfy did not return its job collections.');
  function ids(rows: unknown): string[] {
    if (!Array.isArray(rows)) throw new Error('Comfy did not expose its ordered queue entries.');
    return rows.map((row: unknown) => {
      if (!Array.isArray(row) || typeof row[1] !== 'string')
        throw new Error('A native queue entry has no prompt ID at index 1.');
      return row[1];
    });
  }
  return {
    running: ids(jobs.queue_running),
    pending: ids(jobs.queue_pending),
    finished: Object.keys(finished).sort(),
  };
}

const operations = [
  {
    method: 'remove',
    gap: 'history-deletion',
    outcome: 'removing one finished job preserves its neighbors and waiting work',
  },
  {
    method: 'clearWaiting',
    gap: 'queue-clearing',
    outcome: 'clearing waiting jobs preserves completed history and the running job',
  },
  {
    method: 'clearFinished',
    gap: 'history-clearing',
    outcome: 'clearing finished history preserves the pending order and the running job',
  },
] as const;

for (const { method, gap, outcome } of operations) {
  test(outcome, async ({ loaded: page, request }, info) => {
    const target = await submitNativePreview(request, 'Completed target');
    const neighbor = await submitNativePreview(request, 'Completed neighbor');
    await expect
      .poll(async () => (await nativeCollections(request)).finished)
      .toEqual(expect.arrayContaining([target, neighbor]));
    await withHeldNativeQueue(request, async (running, submit) => {
      const first = await submit('First waiting');
      const second = await submit('Second waiting');
      const before = await nativeCollections(request);
      expect(before.running).toContain(running);
      expect(before.pending).toEqual([first, second]);
      await page.evaluate(
        async ({ method, target }) => {
          const actionsModule =
            '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
          const clientModule = '/scripts/api.js';
          const { ComfyQueueActions: Actions }: { ComfyQueueActions: typeof ComfyQueueActions } =
            await import(actionsModule);
          const { api }: { api: ComfyQueueApi } = await import(clientModule);
          const actions = new Actions(api, null, () => {});
          if (method === 'remove') await actions.remove(target);
          else await actions[method]();
        },
        { method, target },
      );
      const after = await nativeCollections(request);
      const expected = { ...before };
      if (method === 'remove') expected.finished = before.finished.filter((id) => id !== target);
      if (method === 'clearWaiting') expected.pending = [];
      if (method === 'clearFinished') expected.finished = [];
      // The attachment uses stable role names so paired successful runs compare across prompt IDs.
      const roles = new Map([
        [running, 'running'],
        [first, 'first waiting'],
        [second, 'second waiting'],
        [target, 'target'],
        [neighbor, 'neighbor'],
      ]);
      const display = (items: readonly string[]) => items.map((id) => roles.get(id) ?? 'other');
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({
          operation: method,
          running: display(after.running),
          pending: display(after.pending),
          finishedWitnesses: [after.finished.includes(target), after.finished.includes(neighbor)],
        }),
      });
      expect(after, gap + ': ' + outcome).toEqual(expected);
    });
  });
}
