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
/** Cancel only the selected waiting jobs through the installed generation queue. */
import { test, expect } from '../support/LiveComfy.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import type { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
import type {
  ComfyQueueApi,
  ComfyQueueJobSource,
} from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

/** Locate the submitted identities and their page-provided names independently of the installed decoder. */
function queueTupleLocations(reply: unknown, names: ReadonlyMap<string, string>) {
  const locations: {
    group: string;
    job: string;
    idSlots: number[];
    workflowNameSlots: number[];
  }[] = [];
  if (!isRecord(reply)) return locations;
  for (const [group, entries] of Object.entries(reply)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries as unknown[]) {
      if (!Array.isArray(entry)) continue;
      for (const [id, job] of names) {
        const idSlots: number[] = [],
          workflowNameSlots: number[] = [];
        entry.forEach((value: unknown, slot: number) => {
          if (value === id) idSlots.push(slot);
          if (
            isRecord(value) &&
            isRecord(value.sugarcubes_output_saving) &&
            value.sugarcubes_output_saving.workflow_name === job
          )
            workflowNameSlots.push(slot);
        });
        if (idSlots.length || workflowNameSlots.length)
          locations.push({ group, job, idSlots, workflowNameSlots });
      }
    }
  }
  return locations.sort((a, b) => a.job.localeCompare(b.job));
}

test('single and batch cancellation remove only the selected pending jobs and retain workflow names', async ({
  loaded: page,
  request,
}) => {
  const survivor = await withHeldNativeQueue(request, async (hold, submit) => {
    const single = await submit('Single');
    const batch = await submit('Batch');
    const second = await submit('Second');
    const survivor = await submit('Survivor');
    const reply = await request.get('/api/queue');
    await expect(reply).toBeOK();
    const names = new Map([
      [hold, 'Running'],
      [single, 'Single'],
      [batch, 'Batch'],
      [second, 'Second'],
      [survivor, 'Survivor'],
    ]);
    const tuples = queueTupleLocations(await reply.json(), names);
    await test.info().attach('native-queue-entry-locations', {
      body: JSON.stringify(tuples),
      contentType: 'application/json',
    });
    expect.soft(tuples, 'Native /queue collection and exact slots for each submitted job').toEqual(
      [...names.values()].sort().map((job) => ({
        group: job === 'Running' ? 'queue_running' : 'queue_pending',
        job,
        idSlots: [1],
        workflowNameSlots: [3],
      })),
    );
    const result = await page.evaluate(
      async (ids) => {
        const actionsModule =
          '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
        const sourceModule =
          '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
        const clientModule = '/scripts/api.js';
        const { ComfyQueueActions: Actions }: { ComfyQueueActions: typeof ComfyQueueActions } =
          await import(actionsModule);
        const { ComfyQueueJobSource: Source }: { ComfyQueueJobSource: typeof ComfyQueueJobSource } =
          await import(sourceModule);
        const { api }: { api: ComfyQueueApi } = await import(clientModule);
        const errors: string[] = [];
        let changes = 0;
        const actions = new Actions(api, null, () => {
          changes++;
        });
        const source = new Source(api, (error) => errors.push(String(error)));
        const state = async () => {
          await source.refresh();
          return Object.keys(ids).map((key) => {
            const job = source.snapshot.jobs.find((row) => row.id === ids[key as keyof typeof ids]);
            return job ? [job.workflowName, job.status] : null;
          });
        };
        const before = await state();
        await actions.cancel(ids.single);
        const afterSingle = await state();
        await actions.cancelAll([ids.batch, ids.second]);
        return { before, afterSingle, afterBatch: await state(), changes, errors };
      },
      { hold, single, batch, second, survivor },
    );
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ ...result, tuples }),
    });
    const before = [
      ['Running', 'running'],
      ['Single', 'pending'],
      ['Batch', 'pending'],
      ['Second', 'pending'],
      ['Survivor', 'pending'],
    ];
    expect(result).toEqual({
      before,
      afterSingle: [before[0], null, ...before.slice(2)],
      afterBatch: [before[0], null, null, null, before[4]],
      changes: 2,
      errors: [],
    });
    return survivor;
  });
  await expect
    .poll(async () => {
      const response = await request.get('/api/jobs/' + survivor);
      const body: unknown = await response.json();
      return isRecord(body) && body.status;
    })
    .toBe('completed');
});
