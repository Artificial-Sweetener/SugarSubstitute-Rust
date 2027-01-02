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
/** Prove the queue reads ComfyUI's jobs, their workflow names and the running job's progress. */
import { expect, jest, test } from '@jest/globals';
import { comfyQueuedPrompts } from '../../../frontend/comfyui/ui/core/ComfyQueuedPrompts.js';
import {
  ComfyQueueJobSource,
  type ComfyQueueApi,
  type QueueSnapshot,
} from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

import { WorkflowProgressStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowProgressStore.js';
import { promptId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';

const SAVING = (name: string) => ({ sugarcubes_output_saving: { workflow_name: name } });

/** A ComfyUI that answers from `routes` and lets a test raise its events. */
function comfy(routes: Record<string, unknown>) {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const asked: string[] = [];
  const api: ComfyQueueApi = {
    fetchApi: async (route) => {
      asked.push(route);
      const body = routes[route];
      return {
        ok: body !== undefined,
        status: body === undefined ? 404 : 200,
        json: async () => body,
      } as Response;
    },
    addEventListener: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener: (type, listener) => void listeners.get(type)?.delete(listener),
  };
  const raise = (type: string, detail?: unknown): void => {
    const event = new Event(type);
    Object.defineProperty(event, 'detail', { value: detail });
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
  };
  const listening = (): number =>
    [...listeners.values()].reduce((total, set) => total + set.size, 0);
  return { api, asked, raise, listening, routes };
}

const ACTIVE = '/jobs?status=in_progress,pending&limit=200&offset=0';
const HISTORY = '/jobs?status=completed,failed,cancelled&limit=64&offset=0';
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 60; turn += 1) await Promise.resolve();
};

test('queue traversal preserves group order and reads extra data only for a requesting consumer', () => {
  let extraReads = 0;
  const running: unknown[] = [8, 'same'];
  Object.defineProperty(running, 3, { get: () => ++extraReads });
  const queue = {
    queue_running: [null, running, ['short'], [0, 4]],
    queue_pending: [
      [0, 'same'],
      [0, ''],
    ],
  };
  expect([...comfyQueuedPrompts(queue)].map((job) => job.id)).toEqual(['same', 'same', '']);
  expect(extraReads).toBe(0);
  const jobs = [...comfyQueuedPrompts(queue)];
  expect(jobs.map((job) => job.extraData)).toEqual([1, undefined, undefined]);
  expect(extraReads).toBe(1);
  expect(
    [...comfyQueuedPrompts({ queue_running: {}, queue_pending: [running] })].map((job) => job.id),
  ).toEqual(['same']);
  expect([...comfyQueuedPrompts(null)]).toEqual([]);
});

test('jobs carry the workflow name their page recorded, read once per job', async () => {
  const host = comfy({
    [ACTIVE]: {
      jobs: [
        { id: 'run', status: 'in_progress', priority: 1, create_time: 10 },
        { id: 'wait', status: 'pending', priority: 2, create_time: 20 },
      ],
    },
    [HISTORY]: {
      jobs: [
        {
          id: 'done',
          status: 'completed',
          priority: 0,
          create_time: 1,
          execution_start_time: 2,
          execution_end_time: 5002,
          outputs_count: 1,
          workflow_id: 'w1',
          preview_output: { filename: 'a b.png', type: 'output', subfolder: 'x' },
        },
        {
          id: 'bad',
          status: 'failed',
          execution_error: { exception_message: 'Out of memory' },
        },
        { id: 7, status: 'completed' },
        { id: 'odd', status: 'unheard-of' },
      ],
    },
    '/queue': {
      queue_running: [[1, 'run', {}, SAVING('Demo')]],
      queue_pending: [[2, 'wait', {}, {}]],
    },
    '/jobs/done': { workflow: { extra_data: SAVING(' Portrait ') } },
  });
  const diagnose = jest.fn();
  const source = new ComfyQueueJobSource(host.api, diagnose, new WorkflowProgressStore(() => null));
  const seen: QueueSnapshot[] = [];
  const stop = source.subscribe((snapshot) => seen.push(snapshot));
  await settle();

  const jobs = source.snapshot.jobs;
  expect(jobs.map((job) => `${job.id}:${job.status}:${String(job.workflowName)}`)).toEqual([
    'run:running:Demo',
    'wait:pending:null',
    'done:completed:Portrait',
    'bad:failed:null',
  ]);
  // ComfyUI's own count of queued jobs numbers each run; a job without a place in it has none.
  expect(jobs.map((job) => job.runNumber)).toEqual([1, 2, null, null]);
  expect(jobs[2]).toMatchObject({
    startTime: 2,
    endTime: 5002,
    outputsCount: 1,
    workflowId: 'w1',
    outputFile: 'a b.png',
    previewUrl: '/api/view?filename=a+b.png&type=output&subfolder=x',
  });
  expect(jobs[3]?.error).toBe('Out of memory');
  // Two jobs had no readable record: both were diagnosed, and neither hid the queue.
  expect(diagnose).toHaveBeenCalledTimes(2);

  host.asked.length = 0;
  host.raise('status');
  await settle();
  // Names already learned are not asked for again.
  expect(host.asked.sort()).toEqual([ACTIVE, HISTORY].sort());
  expect(seen.length).toBeGreaterThanOrEqual(2);

  stop();
  expect(host.listening()).toBe(0);
});

test('a queue signal reads once for the source it reaches, and a replaced source answers neither host', async () => {
  const jobs = (id: string) => ({
    [ACTIVE]: { jobs: [{ id, status: 'pending' }] },
    [HISTORY]: { jobs: [] },
    '/queue': { queue_running: [], queue_pending: [[1, id, {}, {}]] },
  });
  const old = comfy(jobs('old'));
  const next = comfy(jobs('next'));
  const first = new ComfyQueueJobSource(old.api, jest.fn());
  const stopFirst = first.subscribe(() => {});
  const stopSecondListener = first.subscribe(() => {});
  await settle();
  expect(old.listening()).toBe(6);

  jest.useFakeTimers();
  try {
    for (const signal of [
      'status',
      'execution_start',
      'execution_success',
      'execution_error',
      'execution_interrupted',
      'reconnected',
    ]) {
      old.asked.length = 0;
      old.raise(signal);
      jest.advanceTimersByTime(100);
      await settle();
      expect(old.asked.filter((route) => route === ACTIVE)).toHaveLength(1);
    }
  } finally {
    jest.useRealTimers();
  }
  stopFirst();
  expect(old.listening()).toBe(6);
  stopSecondListener();
  expect(old.listening()).toBe(0);
  const second = new ComfyQueueJobSource(next.api, jest.fn());
  const stopSecond = second.subscribe(() => {});
  await settle();

  old.asked.length = 0;
  next.asked.length = 0;
  old.raise('status');
  next.raise('status');
  await settle();
  expect(old.asked).toEqual([]);
  expect(next.asked.filter((route) => route === ACTIVE)).toHaveLength(1);
  expect(first.snapshot.jobs.map((job) => job.id)).toEqual(['old']);
  expect(second.snapshot.jobs.map((job) => job.id)).toEqual(['next']);

  stopSecond();
  stopSecond();
  expect(next.listening()).toBe(0);
});
test('queue overlays only the active job with the execution store’s sampler and frame', async () => {
  const host = comfy({
    [ACTIVE]: {
      jobs: [
        { id: 'run', status: 'in_progress' },
        { id: 'external', status: 'pending' },
      ],
    },
    [HISTORY]: { jobs: [] },
    '/queue': { queue_running: [[1, 'run', {}, {}]], queue_pending: [[2, 'external', {}, {}]] },
  });
  const urls = { createObjectURL: jest.fn(() => 'blob:live'), revokeObjectURL: jest.fn() };
  const progress = new WorkflowProgressStore(() => null);
  const source = new ComfyQueueJobSource(
    host.api,
    jest.fn(),
    progress,
    (id) => (id === 'b' ? 'KSampler' : null),
    urls,
  );
  const stop = source.subscribe(() => undefined);
  await settle();
  const run = promptId('run');
  progress.started(run);
  progress.sampler(run, 'b', 5, 10);
  progress.preview(run, new Blob(['x']));
  progress.preview(promptId('external'), new Blob(['stale']));
  expect(source.snapshot.progress).toEqual({
    jobId: 'run',
    percent: null,
    node: 'KSampler',
    nodePercent: progress.readActive()?.sampler,
    previewUrl: 'blob:live',
  });
  expect(source.snapshot.jobs.map((job) => [job.id, job.status])).toEqual([
    ['run', 'running'],
    ['external', 'pending'],
  ]);
  expect(urls.createObjectURL).toHaveBeenCalledTimes(1);

  progress.terminal(run);
  expect(source.snapshot.progress.previewUrl).toBeNull();
  expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:live');
  stop();
});

test('a job listing read before the job started never drops the picture it sent since', async () => {
  const host = comfy({
    [ACTIVE]: { jobs: [{ id: 'run', status: 'pending' }] },
    [HISTORY]: { jobs: [] },
    '/queue': { queue_running: [], queue_pending: [[1, 'run', {}, {}]] },
  });
  let answer: () => void = () => undefined;
  const fetchApi = host.api.fetchApi;
  let holdNext = false;
  host.api.fetchApi = async (route) => {
    if (holdNext && route === ACTIVE) {
      holdNext = false;
      await new Promise<void>((resolve) => (answer = resolve));
    }
    return fetchApi(route);
  };
  const urls = { createObjectURL: jest.fn(() => 'blob:live'), revokeObjectURL: jest.fn() };
  const progress = new WorkflowProgressStore(() => null);
  const source = new ComfyQueueJobSource(host.api, jest.fn(), progress, () => null, urls);
  const stop = source.subscribe(() => undefined);
  await settle();

  // ComfyUI answers this read as of before the job started; its first picture arrives meanwhile.
  holdNext = true;
  host.raise('status');
  await settle();
  const run = promptId('run');
  progress.started(run);
  progress.preview(run, new Blob(['x']));
  answer();
  await settle();
  expect(source.snapshot.progress.previewUrl).toBe('blob:live');
  expect(urls.revokeObjectURL).not.toHaveBeenCalled();

  // A read that begins after the job ended still lets the picture go.
  expect(source.snapshot.jobs[0]?.status).toBe('running');
  progress.terminal(run);
  host.routes[ACTIVE] = { jobs: [] };
  host.raise('execution_success');
  await settle();
  expect(source.snapshot.progress.previewUrl).toBeNull();
  expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:live');
  stop();
});

test('a failed read is diagnosed and the last good queue stays', async () => {
  const host = comfy({
    [ACTIVE]: { jobs: [{ id: 'wait', status: 'pending' }] },
    [HISTORY]: { jobs: [] },
    '/queue': { queue_running: [], queue_pending: [[1, 'wait', {}, SAVING('Demo')]] },
  });
  const diagnose = jest.fn();
  const source = new ComfyQueueJobSource(host.api, diagnose, new WorkflowProgressStore(() => null));
  const stop = source.subscribe(() => undefined);
  await settle();
  expect(source.snapshot.jobs).toHaveLength(1);

  Reflect.deleteProperty(host.routes, HISTORY);
  host.raise('status');
  await settle();
  expect(diagnose).toHaveBeenCalledTimes(1);
  expect(source.snapshot.jobs.map((job) => job.workflowName)).toEqual(['Demo']);
  stop();
});

test('the empty status ComfyUI sends when its connection closes asks nothing of it', async () => {
  const host = comfy({ [ACTIVE]: { jobs: [] }, [HISTORY]: { jobs: [] } });
  const diagnose = jest.fn();
  const source = new ComfyQueueJobSource(host.api, diagnose, new WorkflowProgressStore(() => null));
  const stop = source.subscribe(() => undefined);
  await settle();
  const asked = host.asked.length;

  host.raise('status', null);
  await settle();
  expect(host.asked).toHaveLength(asked);
  host.raise('status', { exec_info: { queue_remaining: 0 } });
  await settle();
  expect(host.asked.length).toBeGreaterThan(asked);
  expect(diagnose).not.toHaveBeenCalled();
  stop();
});

test('a burst of scene events reads immediately and settles the latest count without continuing after disposal', async () => {
  jest.useFakeTimers();
  try {
    const host = comfy({ [ACTIVE]: { jobs: [] }, [HISTORY]: { jobs: [] } });
    const source = new ComfyQueueJobSource(host.api, jest.fn());
    const stop = source.subscribe(() => {});
    await settle();
    host.asked.length = 0;
    for (let index = 0; index < 100; index++) {
      host.raise('status');
      await settle();
    }
    expect(host.asked).toEqual([ACTIVE, HISTORY]);
    host.routes[ACTIVE] = { jobs: [{ id: 'last', status: 'pending' }] };
    host.routes['/queue'] = { queue_running: [], queue_pending: [[100, 'last', {}, {}]] };
    jest.advanceTimersByTime(100);
    await settle();
    expect(source.snapshot.jobs.map((job) => job.id)).toEqual(['last']);
    expect(host.asked).toEqual([ACTIVE, HISTORY, ACTIVE, HISTORY, '/queue']);
    host.raise('execution_success');
    stop();
    jest.advanceTimersByTime(100);
    await settle();
    expect(host.asked).toHaveLength(5);
  } finally {
    jest.useRealTimers();
  }
});
