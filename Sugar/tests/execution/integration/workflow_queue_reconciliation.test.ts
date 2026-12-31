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
/** Prove queue reconciliation settles a known job only by what ComfyUI confirms about it. */

import { ComfyWorkflowQueueReconciler } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowQueueReconciler.js';
import { promptId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import { workflowFinal, workflowResultsFixture } from '../support/workflow_results.js';
import type { PromptId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import { buildCubeOutputExecutionId } from '../../../frontend/comfyui/ui/cube/execution/CubeOutputExecutionIdentity.js';
import { ComfyWorkflowHistoryAdapter } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowHistoryAdapter.js';

/** Serve ComfyUI's queue and exact-job history, with replies a test can hold, replace or fail. */
class ComfyQueueServer {
  readonly running: string[] = [];
  readonly pending: string[] = [];
  readonly recorded = new Set<string>();
  /** The prompt a job was sent with, as its queue row and its history record hold it. */
  readonly prompts = new Map<string, unknown>();
  readonly requests: string[] = [];
  readonly methods: string[] = [];
  /** Answer `/queue` with this body instead of the held jobs. */
  queueBody: (() => unknown) | null = null;
  /** Answer an exact-job history request with this body instead of the recorded jobs. */
  historyBody: ((id: string) => unknown) | null = null;
  /** Answer requests to this path with a failed response. */
  failing: string | null = null;
  #released: Promise<void> = Promise.resolve();

  /** Keep every reply from now on undelivered until the returned function is called. */
  hold(): () => void {
    let release = (): void => {};
    this.#released = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  /** The rows ComfyUI serves: number, job id, prompt, extra data and outputs to execute. */
  #rows(ids: readonly string[]): unknown[] {
    return ids.map((id, index) => [
      index,
      id,
      this.prompts.get(id) ?? {},
      { client_id: 'client' },
      [],
    ]);
  }

  /** Take the reply as ComfyUI holds it when asked, and deliver it once released. */
  readonly fetchApi = async (path: string, init?: RequestInit): Promise<unknown> => {
    this.requests.push(path);
    this.methods.push(init?.method ?? 'GET');
    const id = decodeURIComponent(path.split('/').pop() ?? '');
    const body: unknown =
      path === '/queue'
        ? this.queueBody
          ? this.queueBody()
          : { queue_running: this.#rows(this.running), queue_pending: this.#rows(this.pending) }
        : this.historyBody
          ? this.historyBody(id)
          : this.recorded.has(id)
            ? {
                [id]: {
                  prompt: this.#rows([id])[0],
                  outputs: { '42:23': { images: [{ filename: `${id}.png` }] } },
                  status: { status_str: 'success', completed: true },
                },
              }
            : {};
    const ok = this.failing !== path;
    await this.#released;
    return { ok, json: () => Promise.resolve(body) };
  };

  /** How often the queue itself was read. */
  get queueReads(): number {
    return this.requests.filter((path) => path === '/queue').length;
  }
}

/** Bind the real run registry and ingestor to a reconciler reading the scripted server. */
function fixture() {
  const f = workflowResultsFixture();
  const server = new ComfyQueueServer();
  const errors: unknown[][] = [];
  const owners = {
    api: { fetchApi: server.fetchApi },
    runs: f.runs,
    ingestor: f.ingestor,
    logger: { error: (...args: unknown[]) => errors.push(args) },
  };
  const history = new ComfyWorkflowHistoryAdapter({ ...owners, results: f.results });
  const recovered: PromptId[] = [];
  const queue = new ComfyWorkflowQueueReconciler({
    ...owners,
    recover: (id) => {
      recovered.push(id);
      return history.reconcile(id);
    },
  });
  /** Accept a job for a workflow as ComfyUI's acknowledgement does. */
  const accept = (name: string, context = f.a) => {
    const id = promptId(name);
    f.ingestor.accepted(f.ingestor.submitting(context), id);
    return id;
  };
  /** Name a job as a restored workflow left it, `delivered` when it showed an output before. */
  const left = (name: string, order: number, delivered = false) => ({
    promptId: promptId(name),
    submission: { ...f.a, order },
    delivered,
  });
  /** The file each source of the first workflow shows. */
  const shown = () =>
    f.results.read(f.a.session.sessionId)?.outputs.map((output) => output.items[0]?.file.filename);
  return { ...f, server, errors, queue, accept, recovered, left, shown };
}

/** Let every pending reply, read and retirement finish. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 6; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

test('a waiting job ComfyUI confirms deleted is retired once, one that ran ends by its record, and the jobs it still holds stay waiting', async () => {
  const f = fixture();
  const deleted = f.accept('deleted');
  const waiting = f.accept('waiting');
  const ran = f.accept('ran');
  f.server.pending.push('waiting');
  f.server.recorded.add('ran');
  const session = f.results.read(f.a.session.sessionId);
  expect(session?.runStatus).toBe('queued');

  f.queue.remaining(1);
  await settled();
  f.queue.remaining(1);
  await settled();

  expect(f.runs.read(deleted)).toBeNull();
  expect(f.runs.read(waiting)?.status).toBe('queued');
  expect(f.runs.read(ran)).toBeNull();
  expect(f.shown()).toEqual(['ran.png']);
  expect(f.recovered).toEqual([ran]);
  expect(f.server.requests.filter((path) => path === '/history/deleted')).toHaveLength(1);
  expect(new Set(f.server.methods)).toEqual(new Set(['GET']));
  expect(f.errors).toEqual([]);
});

test.each<[string, (held: unknown[]) => unknown]>([
  ['renamed lists', (held) => ({ running: [], pending: held })],
  ['a missing running list', (held) => ({ queue_pending: held })],
  ['a missing waiting list', () => ({ queue_running: [] })],
  ['a list that is not a list', (held) => ({ queue_running: {}, queue_pending: held })],
  [
    'a row that is not a row',
    (held) => ({ queue_running: [], queue_pending: [...held, 'held-b'] }),
  ],
  [
    'a row without a job id',
    (held) => ({ queue_running: [], queue_pending: [...held, [1, { id: 'held-b' }]] }),
  ],
  ['a reply that is not an object', () => null],
])('a queue reply with %s retires nothing and is reported once', async (_shape, reply) => {
  const f = fixture();
  const first = f.accept('held-a');
  const second = f.accept('held-b');
  f.server.queueBody = () => reply([[0, 'held-a', {}, {}, []]]);

  f.queue.remaining(0);
  await settled();
  f.queue.remaining(0);
  await settled();

  expect(f.runs.read(first)?.status).toBe('queued');
  expect(f.runs.read(second)?.status).toBe('queued');
  expect(f.server.queueReads).toBe(2);
  expect(f.server.requests.every((path) => path === '/queue')).toBe(true);
  expect(f.errors).toHaveLength(1);
});

test.each<[string, (id: string) => unknown]>([
  ['null', () => null],
  ['a list', () => []],
  ['a null record for the job', (id) => ({ [id]: null })],
  ['only another job', () => ({ other: { outputs: {} } })],
  ['a renamed envelope', (id) => ({ history: { [id]: {} } })],
])('a history reply that is %s retires nothing and is reported once', async (_shape, reply) => {
  const f = fixture();
  const job = f.accept('unknown');
  f.server.historyBody = reply;

  f.queue.remaining(0);
  await settled();
  f.queue.remaining(0);
  await settled();

  expect(f.runs.read(job)?.status).toBe('queued');
  expect(f.server.requests).toEqual(['/queue', '/history/unknown', '/queue', '/history/unknown']);
  expect(f.errors).toHaveLength(1);
});

test.each(['/queue', '/history/gone'])('a failed %s request retires nothing', async (path) => {
  const f = fixture();
  const job = f.accept('gone');
  f.server.failing = path;

  f.queue.remaining(0);
  await settled();

  expect(f.runs.read(job)?.status).toBe('queued');
  expect(f.errors).toHaveLength(1);

  f.server.failing = null;
  f.queue.remaining(0);
  await settled();
  expect(f.runs.read(job)).toBeNull();
});

test('a read answered after its workflow closed cannot retire a replacement job that reuses the id', async () => {
  const f = fixture();
  const id = f.accept('reused');
  const release = f.server.hold();
  f.queue.remaining(0);
  await settled();

  f.ingestor.closeSession(f.a.session.sessionId);
  f.ingestor.accepted(f.ingestor.submitting(f.b), id);
  f.server.pending.push('reused');
  release();
  await settled();

  expect(f.runs.read(id)?.status).toBe('queued');
  expect(f.runs.read(id)?.session.sessionId).toBe(f.b.session.sessionId);
  expect(f.results.read(f.b.session.sessionId)?.runStatus).toBe('queued');

  f.queue.remaining(1);
  await settled();
  expect(f.runs.read(id)?.status).toBe('queued');
  expect(f.errors).toEqual([]);
});

test("a deletion is noticed while another client's job keeps ComfyUI's count up", async () => {
  const f = fixture();
  const deleted = f.accept('deleted');
  const waiting = f.accept('waiting');
  f.server.running.push('foreign-running');
  f.server.pending.push('deleted', 'waiting', 'foreign-waiting');
  f.queue.remaining(4);
  await settled();
  expect(f.server.requests).toEqual([]);

  f.server.pending.splice(f.server.pending.indexOf('deleted'), 1);
  f.queue.remaining(3);
  await settled();

  expect(f.runs.read(deleted)).toBeNull();
  expect(f.runs.read(waiting)?.status).toBe('queued');
  expect(f.server.requests).toEqual(['/queue', '/history/deleted']);

  // The other client's job leaving costs one queue read and retires nothing.
  f.server.pending.splice(f.server.pending.indexOf('foreign-waiting'), 1);
  f.queue.remaining(2);
  await settled();
  expect(f.runs.read(waiting)?.status).toBe('queued');
  expect(f.server.requests).toEqual(['/queue', '/history/deleted', '/queue']);
  expect(new Set(f.server.methods)).toEqual(new Set(['GET']));
  expect(f.errors).toEqual([]);
});

test('two running jobs are both held and only the missing waiting job is retired', async () => {
  const f = fixture();
  const first = f.accept('first');
  const second = f.accept('second', f.b);
  const held = f.accept('held');
  const missing = f.accept('missing', f.b);
  f.ingestor.started(first);
  f.ingestor.started(second);
  f.server.running.push('first', 'second');
  f.server.pending.push('held');

  f.queue.remaining(3);
  await settled();

  expect(f.runs.read(first)?.status).toBe('running');
  expect(f.runs.read(second)?.status).toBe('running');
  expect(f.runs.read(held)?.status).toBe('queued');
  expect(f.runs.read(missing)).toBeNull();
  expect(f.server.requests).toEqual(['/queue', '/history/missing']);
});

test('a job that starts or finishes while its reads are pending is left to its own events', async () => {
  const f = fixture();
  const starts = f.accept('starts');
  const finishes = f.accept('finishes');
  const release = f.server.hold();
  f.queue.remaining(0);
  await settled();

  f.ingestor.started(starts);
  f.ingestor.started(finishes);
  f.ingestor.terminal(finishes, 'complete');
  release();
  await settled();

  expect(f.runs.read(starts)?.status).toBe('running');
  expect(f.runs.read(finishes)?.status).toBe('complete');
  expect(f.results.read(f.a.session.sessionId)?.runStatus).not.toBe('cancelled');
  expect(f.server.requests).toEqual(['/queue']);
});

test('statuses during a read cause one further read for a new loss and none once the count recovers', async () => {
  const lost = fixture();
  const one = lost.accept('one');
  const two = lost.accept('two');
  lost.server.pending.push('one', 'two');
  lost.queue.remaining(2);
  lost.server.pending.splice(0, 1);
  const release = lost.server.hold();
  lost.queue.remaining(1);
  await settled();
  lost.server.pending.splice(0, 1);
  lost.queue.remaining(0);
  lost.queue.remaining(0);
  lost.queue.remaining(0);
  release();
  await settled();
  expect(lost.runs.read(one)).toBeNull();
  expect(lost.runs.read(two)).toBeNull();
  expect(lost.server.queueReads).toBe(2);

  const recovered = fixture();
  const held = recovered.accept('held');
  recovered.server.pending.push('held');
  const resume = recovered.server.hold();
  recovered.queue.remaining(0);
  await settled();
  recovered.queue.remaining(0);
  recovered.queue.remaining(1);
  resume();
  await settled();
  expect(recovered.runs.read(held)?.status).toBe('queued');
  expect(recovered.server.queueReads).toBe(1);
});

test("submissions and this client's own finished jobs cause no queue read", async () => {
  const f = fixture();
  // ComfyUI reports a new job before its acknowledgement arrives.
  f.queue.remaining(1);
  const first = f.accept('first');
  f.queue.remaining(2);
  const second = f.accept('second');
  f.queue.remaining(2);
  f.ingestor.started(first);
  f.queue.remaining(2);
  f.ingestor.terminal(first, 'complete');
  f.queue.remaining(1);
  f.ingestor.started(second);
  f.ingestor.terminal(second, 'error');
  f.queue.remaining(0);
  await settled();

  expect(f.server.requests).toEqual([]);
  expect(f.errors).toEqual([]);
});

test('a running job ComfyUI lost in a restart ends with it', async () => {
  const f = fixture();
  const running = f.accept('running');
  f.ingestor.started(running);
  f.ingestor.executing(running, ['42:23']);
  expect(f.results.read(f.a.session.sessionId)?.runStatus).toBe('running');

  f.queue.remaining(0);
  await settled();

  expect(f.runs.read(running)).toBeNull();
  expect(f.results.read(f.a.session.sessionId)?.runStatus).toBe('cancelled');
  expect(f.errors).toEqual([]);
});

test('restored jobs wait from the start and go on as the queue holds them', async () => {
  const f = fixture();
  f.server.running.push('first');
  f.server.pending.push('second');
  f.queue.resume([f.left('first', 1), f.left('second', 2)]);
  expect(f.results.read(f.a.session.sessionId)?.runStatus).toBe('queued');
  await settled();

  expect(f.runs.read(promptId('first'))?.status).toBe('running');
  expect(f.runs.read(promptId('second'))?.status).toBe('queued');
  expect(f.ingestor.final(workflowFinal(promptId('first'), 'first.png'))).toBe(true);
  f.ingestor.terminal(promptId('first'), 'complete');
  expect(f.ingestor.final(workflowFinal(promptId('second'), 'second.png'))).toBe(true);
  expect(f.shown()).toEqual(['second.png']);
  expect(f.server.requests).toEqual(['/queue']);
  expect(f.errors).toEqual([]);
});

test('a restored job is known by every node of the prompt ComfyUI holds, so what one reports is shown', async () => {
  const f = fixture();
  const output = buildCubeOutputExecutionId(23, 0);
  f.server.prompts.set('cube', {
    'instance:sampler': { class_type: 'KSampler' },
    'instance:decode': {
      class_type: 'VAEDecode',
      inputs: { samples: ['instance:sampler', 0] },
    },
    [output]: {
      class_type: 'SugarCubes.CubeOutput',
      inputs: { instance_id: 'instance', value: ['instance:decode', 0] },
    },
  });
  f.server.running.push('cube');
  const id = promptId('cube');
  f.queue.resume([f.left('cube', 1)]);
  expect(f.ingestor.resolveSource(id, ['instance:sampler'])).toBeNull();
  await settled();
  expect(f.ingestor.resolveSource(id, ['instance:sampler'])?.source.id).toBe(`source:${output}`);
  expect(f.errors).toEqual([]);
});

test('restored jobs that ended meanwhile show what they made, or end without it', async () => {
  const f = fixture();
  f.server.recorded.add('made');
  f.queue.resume([f.left('made', 1), f.left('never-ran', 2)]);
  await settled();
  expect(f.shown()).toEqual(['made.png']);
  expect(f.runs.outstanding()).toEqual([]);
  expect(f.results.read(f.a.session.sessionId)?.runStatus).toBe('complete');
  expect(f.errors).toEqual([]);
});

test('a restored job that delivered before changes nothing unless ComfyUI still knows it', async () => {
  const f = fixture();
  const states: (string | undefined)[] = [];
  f.results.subscribe((id) => states.push(f.results.read(id)?.runStatus));
  f.queue.resume([f.left('over', 1, true)]);
  await settled();
  expect(states).toEqual([]);
  expect(f.runs.outstanding()).toEqual([]);
  expect(f.server.requests).toEqual(['/queue', '/history/over']);

  f.server.running.push('still');
  f.queue.resume([f.left('still', 2, true)]);
  await settled();
  expect(f.runs.read(promptId('still'))?.status).toBe('running');

  f.server.recorded.add('last');
  f.queue.resume([f.left('last', 3, true)]);
  await settled();
  expect(f.shown()).toEqual(['last.png']);
  expect(f.errors).toEqual([]);
});

test('restored jobs keep waiting while ComfyUI does not answer, and are asked about again', async () => {
  const f = fixture();
  f.server.failing = '/queue';
  f.server.recorded.add('made');
  f.queue.resume([f.left('before', 1, true), f.left('made', 2)]);
  await settled();
  expect(f.runs.read(promptId('made'))?.status).toBe('queued');
  expect(f.errors).toHaveLength(1);

  f.server.failing = null;
  f.queue.remaining(0);
  await settled();
  expect(f.shown()).toEqual(['made.png']);
  expect(f.server.requests).toContain('/history/before');
});
