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
/**
 * Prove a direct run is sent once and settled from ComfyUI's own queue when its reply is lost.
 *
 * The server here is observed only at the wire: what was posted, what was read, and what its queue
 * and history hold. The page's direct execution is the product composition.
 */
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { createCubeDirectExecution } from '../../../frontend/comfyui/ui/cube/execution/CubeDirectExecutionService.js';
import { ComfyPromptTransport } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyPromptTransport.js';
import { ComfyPromptQueueBridge } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyPromptQueueBridge.js';
import type { ApiResponse, ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

type Reply =
  | 'answered'
  | 'incomplete'
  | 'lost'
  | 'unreadable'
  | 'gateway'
  | 'refused'
  | 'invalid'
  | 'too large';

/** A ComfyUI that queues what it accepts, whatever becomes of its reply. */
class DirectQueueServer {
  readonly posts: Record<string, unknown>[] = [];
  readonly reads: string[] = [];
  readonly waiting: string[] = [];
  readonly history = new Set<string>();
  reply: Reply = 'answered';
  reachable = true;
  firstPosition = 0;
  /** Queue reads that pass before an accepted run enters the queue. */
  entersAfterReads = 0;
  #minted = 0;
  #entering: { id: string; reads: number }[] = [];

  readonly fetchApi = async (path: string, options?: RequestInit): Promise<ApiResponse> => {
    if (options?.method === 'POST') return this.#post(path, options);
    if (!this.reachable) throw new TypeError('Failed to fetch');
    this.reads.push(path);
    if (path === '/queue') {
      for (const entering of this.#entering) entering.reads--;
      for (const entering of this.#entering.filter((candidate) => candidate.reads < 0))
        this.waiting.push(entering.id);
      this.#entering = this.#entering.filter((candidate) => candidate.reads >= 0);
      return answer(200, {
        queue_running: [],
        queue_pending: this.waiting.map((id, index) => [
          this.firstPosition + index,
          id,
          {},
          {},
          [],
        ]),
      });
    }
    const id = path.slice('/history/'.length);
    return answer(
      200,
      this.history.has(id)
        ? {
            [id]: {
              prompt: [this.firstPosition, id, {}, {}, []],
              outputs: {},
              status: { completed: true, status_str: 'success' },
            },
          }
        : {},
    );
  };

  /** Finish a waiting run, as ComfyUI does when it records it in the history. */
  finish(id: string): void {
    this.waiting.splice(this.waiting.indexOf(id), 1);
    this.history.add(id);
  }

  #post(path: string, options: RequestInit): ApiResponse {
    if (path !== '/sugarcubes/v2/executions/queue') throw new Error(`Unexpected POST ${path}`);
    const body: unknown = JSON.parse(String(options.body));
    if (!isRecord(body)) throw new Error('Expected a request object');
    this.posts.push(body);
    const named = isRecord(body.queue) ? body.queue.prompt_id : undefined;
    const id = typeof named === 'string' ? named : `server-minted-${++this.#minted}`;
    if (this.reply === 'refused')
      return answer(400, {
        accepted: false,
        prompt_id: id,
        number: null,
        error: { type: 'prompt_outputs_failed_validation', message: 'Outputs failed validation' },
        node_errors: { '4': { errors: [] } },
      });
    if (this.reply === 'invalid')
      return answer(422, {
        error: { message: 'A Cube is incomplete.', code: 'workflow.invalid', phase: 'workflow' },
      });
    if (this.reply === 'too large') return unreadable(413);
    if (this.entersAfterReads) this.#entering.push({ id, reads: this.entersAfterReads });
    else this.waiting.push(id);
    if (this.reply === 'lost') throw new TypeError('Failed to fetch');
    if (this.reply === 'incomplete') return answer(200, { accepted: true });
    if (this.reply === 'unreadable') return unreadable(200);
    if (this.reply === 'gateway') return unreadable(504);
    return answer(200, {
      accepted: true,
      prompt_id: id,
      number: this.posts.length,
      error: null,
      node_errors: {},
      execution_prompt: {},
      report: {},
    });
  }
}

function answer(status: number, value: unknown): ApiResponse {
  return { ok: status < 400, status, json: async () => value };
}

function unreadable(status: number): ApiResponse {
  return {
    ok: status < 400,
    status,
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON');
    },
  };
}

/** The product's direct execution over one scripted server. */
function direct(server: DirectQueueServer) {
  const api = { fetchApi: server.fetchApi, clientId: 'page' };
  const graph = {
    _nodes: [],
    _subgraphs: new Map(),
    serialize: () => ({ nodes: [], definitions: { subgraphs: [] } }),
  } as unknown as ComfyGraph;
  return {
    api,
    service: createCubeDirectExecution({ api, getGraph: () => graph, getStack: () => null }),
  };
}

/** Take one run from the page and send it, as the queue bridge does; read a queued run's reply. */
async function run(service: ReturnType<typeof direct>['service']): Promise<unknown> {
  const { status, body } = await (await service.capture({})).send(0);
  expect(status).toBe(200);
  return body;
}

type Outcome = { readonly value: unknown } | { readonly error: unknown };

/** Let every bounded wait of a submission pass, then report how it ended. */
async function settle(submission: Promise<unknown>): Promise<Outcome> {
  const outcome = submission.then(
    (value): Outcome => ({ value }),
    (error: unknown): Outcome => ({ error }),
  );
  await jest.advanceTimersByTimeAsync(120_000);
  return await outcome;
}

function namedId(server: DirectQueueServer, post = 0): unknown {
  const queue = server.posts[post]?.queue;
  return isRecord(queue) ? queue.prompt_id : undefined;
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

test('an answered run is sent once under the id the page named', async () => {
  const server = new DirectQueueServer();
  const outcome = await settle(run(direct(server).service));
  expect(server.posts).toHaveLength(1);
  expect(namedId(server)).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
  expect(outcome).toMatchObject({ value: { accepted: true, prompt_id: namedId(server) } });
  expect(server.waiting).toEqual([namedId(server)]);
  expect(server.reads).toEqual([]);
});

test.each<Reply>(['lost', 'unreadable', 'gateway', 'incomplete'])(
  'a run ComfyUI queued is accepted from its queue when the reply is %s, and is not sent again',
  async (reply) => {
    const server = new DirectQueueServer();
    server.reply = reply;
    const outcome = await settle(run(direct(server).service));
    expect(server.posts).toHaveLength(1);
    expect(server.waiting).toEqual([namedId(server)]);
    expect(outcome).toMatchObject({ value: { accepted: true, prompt_id: namedId(server) } });
  },
);

test('a run that already finished is accepted from the history when its reply is lost', async () => {
  const server = new DirectQueueServer();
  server.reply = 'lost';
  const submission = run(direct(server).service);
  await Promise.resolve();
  const id = server.waiting[0];
  if (!id) throw new Error('The run did not reach the server before its reply was lost.');
  server.finish(id);
  const outcome = await settle(submission);
  expect(server.posts).toHaveLength(1);
  expect(outcome).toMatchObject({ value: { accepted: true, prompt_id: id } });
});

test('a run that enters the queue after its reply is lost is still found', async () => {
  const server = new DirectQueueServer();
  server.reply = 'lost';
  server.entersAfterReads = 2;
  const outcome = await settle(run(direct(server).service));
  expect(server.posts).toHaveLength(1);
  expect(outcome).toMatchObject({ value: { accepted: true, prompt_id: namedId(server) } });
  expect(server.waiting).toEqual([namedId(server)]);
});

test('a lost reply for a run ComfyUI never queued ends unconfirmed after a bounded number of reads', async () => {
  const server = new DirectQueueServer();
  server.reply = 'lost';
  server.entersAfterReads = Number.MAX_SAFE_INTEGER;
  const outcome = await settle(run(direct(server).service));
  expect(server.posts).toHaveLength(1);
  expect(outcome).toMatchObject({
    error: { name: 'ComfyPromptUnconfirmedError', promptId: namedId(server) },
  });
  const queueReads = server.reads.filter((path) => path === '/queue').length;
  expect(queueReads).toBeGreaterThan(1);
  expect(queueReads).toBeLessThanOrEqual(8);
  expect(server.reads.length).toBeLessThanOrEqual(16);
  const settledReads = server.reads.length;
  await jest.advanceTimersByTimeAsync(600_000);
  expect(server.reads).toHaveLength(settledReads);
});

test('a lost reply from a server that cannot be read ends unconfirmed at once', async () => {
  const server = new DirectQueueServer();
  server.reply = 'lost';
  const submission = run(direct(server).service);
  server.reachable = false;
  const outcome = await settle(submission);
  expect(server.posts).toHaveLength(1);
  expect(server.reads).toEqual([]);
  expect(outcome).toMatchObject({ error: { name: 'ComfyPromptUnconfirmedError' } });
});

test.each<{ reply: Reply; status: number; body: unknown }>([
  {
    reply: 'refused',
    status: 400,
    body: {
      error: {
        type: 'prompt_outputs_failed_validation',
        message: 'Outputs failed validation',
        details: '',
      },
      node_errors: { '4': { errors: [] } },
    },
  },
  {
    reply: 'invalid',
    status: 422,
    body: {
      error: { type: 'workflow.invalid', message: 'A Cube is incomplete.', details: '' },
      node_errors: {},
    },
  },
  {
    reply: 'too large',
    status: 413,
    body: {
      error: {
        type: 'sugarcubes_execution_refused',
        message: 'ComfyUI refused this run (HTTP 413).',
        details: '',
      },
      node_errors: {},
    },
  },
])(
  'a run that is refused ($reply) reaches ComfyUI as a refusal of its own prompt route',
  async ({ reply, status, body }) => {
    const server = new DirectQueueServer();
    server.reply = reply;
    const { api, service } = direct(server);
    const transport = new ComfyPromptTransport({
      api,
      response: (refused) => answer(refused.status, refused.body),
    });
    const captured = await service.capture({});
    // ComfyUI's page throws its own error from exactly this answer, and marks the named nodes.
    const seen: unknown[] = [];
    await transport.queue(
      { workflow: {} },
      () => captured.send(0),
      async (payload) => {
        if (!isRecord(payload)) throw new TypeError('Expected prompt payload');
        const answered = await api.fetchApi('/prompt', {
          method: 'POST',
          body: JSON.stringify({ extra_data: { extra_pnginfo: { workflow: payload.workflow } } }),
        });
        seen.push(answered.status, await answered.json());
      },
    );
    expect(seen).toEqual([status, body]);
    expect(server.posts).toHaveLength(1);
    expect(server.reads).toEqual([]);
    expect(server.waiting).toEqual([]);
  },
);

test('overlapping runs settle under their own ids', async () => {
  const server = new DirectQueueServer();
  const { service } = direct(server);
  server.reply = 'lost';
  const lost = run(service);
  await Promise.resolve();
  server.reply = 'answered';
  const answered = run(service);
  const [first, second] = await Promise.all([settle(lost), settle(answered)]);
  expect(server.posts).toHaveLength(2);
  expect(namedId(server, 0)).not.toEqual(namedId(server, 1));
  expect(first).toMatchObject({ value: { prompt_id: namedId(server, 0) } });
  expect(second).toMatchObject({ value: { prompt_id: namedId(server, 1) } });
  expect(server.waiting).toEqual([namedId(server, 0), namedId(server, 1)]);
});

test('an earlier extension sees one accepted prompt for a run whose reply was lost', async () => {
  const server = new DirectQueueServer();
  server.reply = 'lost';
  const { api, service } = direct(server);
  const seen: unknown[] = [];
  const host: typeof api & {
    queuePrompt?(position: number, payload: unknown, options?: unknown): Promise<unknown>;
  } = api;
  host.queuePrompt = async (position, payload) => {
    if (!isRecord(payload)) throw new TypeError('Expected prompt payload');
    const reply = await host.fetchApi('/prompt', {
      method: 'POST',
      body: JSON.stringify({
        prompt: payload.output,
        number: position,
        extra_data: { extra_pnginfo: { workflow: payload.workflow } },
      }),
    });
    const value = await reply.json();
    seen.push(value);
    return value;
  };
  const native = host.fetchApi;
  const watched: string[] = [];
  const released: string[] = [];
  const transport = new ComfyPromptTransport({
    api: host,
    sending: (_payload, id) => {
      watched.push(id);
      return () => {
        released.push(id);
      };
    },
    response: ({ status, body }) => answer(status, body),
  });
  const bridge = new ComfyPromptQueueBridge({
    api: host,
    transform: async (payload) => ({ payload }),
    captureDirect: async (payload, options, submission) => {
      const captured = await service.capture(payload, options, submission);
      return {
        preparation: captured.preparation,
        send: (position, submit) =>
          transport.queue(payload, (id) => captured.send(position, id), submit),
      };
    },
  });
  bridge.install();
  const outcome = await settle(
    host.queuePrompt(0, { output: {}, workflow: { nodes: [] } }) ?? Promise.resolve(null),
  );
  expect(server.posts).toHaveLength(1);
  expect(seen).toHaveLength(1);
  expect(watched).toEqual([namedId(server)]);
  expect(released).toEqual(watched);
  expect(seen[0]).toMatchObject({ prompt_id: namedId(server) });
  expect(outcome).toMatchObject({ value: { prompt_id: namedId(server) } });
  expect(host.fetchApi).toBe(native);
  bridge.dispose();
});

test.each(['held', 'finished'])(
  'a lost front receipt preserves the accepted priority from the %s job',
  async (phase) => {
    const server = new DirectQueueServer();
    server.firstPosition = -37;
    server.reply = 'lost';
    const send = run(direct(server).service);
    await Promise.resolve();
    if (phase === 'finished') server.finish(String(namedId(server)));
    const outcome = await settle(send);
    expect(outcome).toMatchObject({ value: { number: -37, prompt_id: namedId(server) } });
    expect(server.posts).toHaveLength(1);
  },
);
