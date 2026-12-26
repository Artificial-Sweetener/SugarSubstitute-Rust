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
/** Check the user-visible run order against the entries Comfy actually serves and executes. */
import { test, expect } from '../support/LiveComfy.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import type { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
import type { ComfyQueueApi } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

test('reordering waiting jobs exchanges only their places and preserves the running job', async ({
  loaded: page,
  request,
}, info) => {
  const jobs = await withHeldNativeQueue(request, async (running, submit) => {
    const first = await submit('First');
    const middle = await submit('Middle');
    const last = await submit('Last');
    const observed = await page.evaluate(
      async (ids) => {
        const actionPath =
          '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
        const apiPath = '/scripts/api.js';
        const { ComfyQueueActions: Actions }: { ComfyQueueActions: typeof ComfyQueueActions } =
          await import(actionPath);
        const { api }: { api: ComfyQueueApi } = await import(apiPath);
        let changes = 0;
        const actions = new Actions(api, null, () => {
          changes++;
        });
        type Job = [number, string, ...unknown[]];
        const snapshot = async () => {
          const response = await fetch('/api/queue');
          if (!response.ok)
            throw new Error('Native queue read failed with ' + String(response.status));
          const state = (await response.json()) as { queue_running: Job[]; queue_pending: Job[] };
          return {
            running: state.queue_running,
            waiting: state.queue_pending.sort((a, b) => a[0] - b[0]),
          };
        };
        const labels = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
        const before = await snapshot();
        const order = [ids.last, ids.running, 'missing-job', ids.last, ids.first];
        await actions.reorder(order);
        const after = await snapshot();
        await actions.reorder(order);
        const repeated = await snapshot();
        return {
          before: before.waiting.map((row) => labels.get(row[1]) ?? 'unknown'),
          after: after.waiting.map((row) => labels.get(row[1]) ?? 'unknown'),
          running: after.running.map((row) => labels.get(row[1]) ?? 'unknown'),
          runningUnchanged: JSON.stringify(before.running) === JSON.stringify(after.running),
          changedPlaces: after.waiting.flatMap(([place], index) => {
            const previous = before.waiting[index]?.[0];
            return previous === place ? [] : [{ index, previous, place }];
          }),
          changedTupleFields: after.waiting.flatMap((row) => {
            const prior = before.waiting.find((entry) => entry[1] === row[1]);
            if (!prior) return [{ job: labels.get(row[1]) ?? 'unknown', field: 1 }];
            const differences = [];
            for (let field = 2; field < Math.max(prior.length, row.length); field++) {
              if (JSON.stringify(prior[field]) !== JSON.stringify(row[field]))
                differences.push({
                  job: labels.get(row[1]) ?? 'unknown',
                  field,
                  previous: prior[field],
                  observed: row[field],
                });
            }
            return differences;
          }),
          repeatedUnchanged: JSON.stringify(repeated) === JSON.stringify(after),
          changes,
        };
      },
      { running, first, middle, last },
    );
    await info.attach('measured-host-state', {
      body: JSON.stringify(observed),
      contentType: 'application/json',
    });
    expect(observed).toEqual({
      before: ['first', 'middle', 'last'],
      after: ['last', 'middle', 'first'],
      running: ['running'],
      runningUnchanged: true,
      changedPlaces: [],
      changedTupleFields: [],
      repeatedUnchanged: true,
      changes: 2,
    });
    return { first, middle, last };
  });
  const labels = new Map(Object.entries(jobs).map(([name, id]) => [id, name]));
  let completed: string[] = [];
  await expect
    .configure({ soft: true })
    .poll(
      async () => {
        const response = await request.get('/api/history');
        await expect(response).toBeOK();
        const history = (await response.json()) as Record<string, unknown>;
        completed = Object.keys(history).flatMap((id) => (labels.has(id) ? [labels.get(id)!] : []));
        return completed.length;
      },
      { message: 'The isolated native worker completes each retained prompt' },
    )
    .toBe(3);
  await info.attach('measured-host-state', {
    body: JSON.stringify({ completed }),
    contentType: 'application/json',
  });
  expect(completed, 'Comfy completes the waiting jobs in their new order').toEqual([
    'last',
    'middle',
    'first',
  ]);
});

test('a reorder sent while one named job is cancelled and another job is queued leaves the survivors in the asked order', async ({
  loaded: page,
  request,
}, info) => {
  type Job = [number, string, ...unknown[]];
  const served = async () => {
    const response = await request.get('/api/queue');
    await expect(response).toBeOK();
    const state = (await response.json()) as { queue_running: Job[]; queue_pending: Job[] };
    return {
      running: state.queue_running,
      waiting: [...state.queue_pending].sort((a, b) => a[0] - b[0]),
    };
  };
  const jobs = await withHeldNativeQueue(request, async (running, submit) => {
    const first = await submit('First');
    const middle = await submit('Middle');
    const last = await submit('Last');
    const before = await served();
    const [added, pageErrors] = await Promise.all([
      submit('Added'),
      page.evaluate(
        async (ids) => {
          const actionPath =
            '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
          const apiPath = '/scripts/api.js';
          const { ComfyQueueActions: Actions }: { ComfyQueueActions: typeof ComfyQueueActions } =
            await import(actionPath);
          const { api }: { api: ComfyQueueApi } = await import(apiPath);
          const actions = new Actions(api, null, () => undefined);
          const settled = await Promise.allSettled([
            actions.reorder([ids.last, ids.middle, ids.running, ids.first]),
            actions.cancel(ids.middle),
          ]);
          return settled.flatMap((result) =>
            result.status === 'rejected' ? [String(result.reason)] : [],
          );
        },
        { running, first, middle, last },
      ),
    ]);
    const after = await served();
    const labels = new Map([
      [running, 'running'],
      [first, 'first'],
      [middle, 'middle'],
      [last, 'last'],
      [added, 'added'],
    ]);
    const name = (row: Job) => labels.get(row[1]) ?? 'unknown';
    const observed = {
      errors: pageErrors,
      before: before.waiting.map(name),
      after: after.waiting.map(name),
      running: after.running.map(name),
      runningUnchanged: JSON.stringify(before.running) === JSON.stringify(after.running),
      placesHeldBefore: after.waiting
        .filter((row) => row[1] !== added)
        .every(([place]) => before.waiting.some((row) => row[0] === place)),
      changedTupleFields: after.waiting.flatMap((row) => {
        const prior = before.waiting.find((entry) => entry[1] === row[1]);
        if (!prior) return [];
        const differences = [];
        for (let field = 2; field < Math.max(prior.length, row.length); field++)
          if (JSON.stringify(prior[field]) !== JSON.stringify(row[field]))
            differences.push({ job: name(row), field });
        return differences;
      }),
    };
    await info.attach('measured-host-state', {
      body: JSON.stringify(observed),
      contentType: 'application/json',
    });
    expect(observed).toEqual({
      errors: [],
      before: ['first', 'middle', 'last'],
      after: ['last', 'first', 'added'],
      running: ['running'],
      runningUnchanged: true,
      placesHeldBefore: true,
      changedTupleFields: [],
    });
    return { first, last, added };
  });
  const labels = new Map(Object.entries(jobs).map(([name, id]) => [id, name]));
  let completed: string[] = [];
  await expect
    .configure({ soft: true })
    .poll(
      async () => {
        const response = await request.get('/api/history');
        await expect(response).toBeOK();
        const history = (await response.json()) as Record<string, unknown>;
        completed = Object.keys(history).flatMap((id) => (labels.has(id) ? [labels.get(id)!] : []));
        return completed.length;
      },
      { message: 'The isolated native worker completes each surviving prompt' },
    )
    .toBe(3);
  await info.attach('measured-host-state', {
    body: JSON.stringify({ completed }),
    contentType: 'application/json',
  });
  expect(completed, 'Comfy completes the surviving jobs in the asked order').toEqual([
    'last',
    'first',
    'added',
  ]);
});
