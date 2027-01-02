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
/** Model ComfyUI's queue from the press of Run to the order its server runs the jobs in. */
import type { ApiResponse } from '../../../frontend/comfyui/ui/types/graph.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { WorkflowHostFixture, type WorkflowFixture } from './workflow_host.js';

/** One job as the server holds it: its place in the queue and the prompt text it renders. */
interface ServerJob {
  readonly number: number;
  readonly text: string;
}

/**
 * ComfyUI's server queue. A job that arrives while nothing runs starts at once; the rest wait, the
 * lowest number first. A job without a number takes the next whole one, negated for the front.
 */
export class ComfyQueueServer {
  readonly started: string[] = [];
  #counter = 0;
  #running = false;
  #waiting: ServerJob[] = [];
  #held: { readonly after: number; readonly opened: Promise<void>; open(): void } | null = null;
  #arrivals = 0;
  readonly #watchers = new Set<() => void>();

  /** Requests that reached the server. */
  get arrivals(): number {
    return this.#arrivals;
  }

  /** Leave every request after `after` unanswered until the returned call. */
  holdAfter(after: number): () => void {
    let open = (): void => undefined;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    this.#held = { after, opened, open };
    return open;
  }

  /** Settle once `count` requests have reached the server. */
  async arrived(count: number): Promise<void> {
    while (this.#arrivals < count)
      await new Promise<void>((resolve) => {
        const watcher = (): void => {
          this.#watchers.delete(watcher);
          resolve();
        };
        this.#watchers.add(watcher);
      });
  }

  async enqueue(text: string, front: boolean, number: number | null): Promise<unknown> {
    this.#arrivals += 1;
    const arrival = this.#arrivals;
    for (const watcher of [...this.#watchers]) watcher();
    if (this.#held && arrival > this.#held.after) await this.#held.opened;
    const counter = this.#counter++;
    const job = { number: number ?? (front ? -counter : counter), text };
    if (this.#running) this.#waiting.push(job);
    else {
      this.#running = true;
      this.started.push(job.text);
    }
    return {
      accepted: true,
      prompt_id: `job-${String(arrival)}`,
      number: job.number,
      node_errors: {},
    };
  }

  /** Drop the waiting jobs, as ComfyUI's Clear does. */
  clear(): void {
    this.#waiting = [];
  }

  /** Run every waiting job to its end. */
  finish(): readonly string[] {
    this.#waiting.sort((a, b) => a.number - b.number);
    this.started.push(...this.#waiting.map((job) => job.text));
    this.#waiting = [];
    this.#running = false;
    return this.started;
  }
}

/** The page's ComfyUI: an app whose graph holds one prompt text per workflow, and its API client. */
export class ComfyQueueHost extends WorkflowHostFixture {
  readonly server = new ComfyQueueServer();
  readonly refused: unknown[] = [];
  readonly api: {
    clientId: string;
    fetchApi(path: string, options?: RequestInit): Promise<ApiResponse>;
    queuePrompt(position: number, payload: unknown, options?: unknown): Promise<unknown>;
    clearItems(type: string): Promise<void>;
    addEventListener(): void;
    removeEventListener(): void;
  };
  readonly #presses: { readonly position: number; readonly batch: number }[] = [];
  #sending = false;

  /** `texts` names the prompt text of each workflow; `cubes` makes SugarCubes run them. */
  constructor(
    initial: WorkflowFixture,
    private readonly texts: ReadonlyMap<WorkflowFixture, string>,
    private readonly cubes: boolean,
  ) {
    super(initial);
    this.api = {
      clientId: 'page',
      fetchApi: async (path, options) => {
        if (path === '/system_stats') return answer({ system: { argv: ['main.py'] } });
        const body: unknown = JSON.parse(String(options?.body ?? '{}'));
        if (!isRecord(body)) throw new TypeError('The queue request has no body.');
        if (path === '/sugarcubes/v2/executions/queue') {
          const queue = isRecord(body.queue) ? body.queue : {};
          return answer(
            await this.server.enqueue(
              workflowText(body.workflow),
              queue.front === true,
              typeof queue.number === 'number' ? queue.number : null,
            ),
          );
        }
        if (path === '/prompt')
          return answer(
            await this.server.enqueue(
              promptText(body.prompt),
              body.front === true,
              typeof body.number === 'number' ? body.number : null,
            ),
          );
        return answer({}, 404);
      },
      queuePrompt: async (position, payload) => {
        if (!isRecord(payload)) throw new TypeError('The prompt is unavailable.');
        const response = await this.api.fetchApi('/prompt', {
          method: 'POST',
          body: JSON.stringify({
            prompt: payload.output,
            extra_data: { extra_pnginfo: { workflow: payload.workflow } },
            ...(position === -1 ? { front: true } : position !== 0 ? { number: position } : {}),
          }),
        });
        return await response.json();
      },
      clearItems: async (type) => {
        if (type === 'queue') this.server.clear();
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  }

  /** The live graph of whichever workflow the page shows. */
  get liveGraph(): unknown {
    const text = this.#text();
    return {
      _nodes: [
        {
          id: 6,
          type: 'CLIPTextEncode',
          title: 'Positive Prompt',
          widgets: [{ name: 'text', type: 'customtext', value: text }],
          inputs: [],
          outputs: [],
        },
      ],
      _subgraphs: new Map(),
      serialize: () => this.#serialized(text),
    };
  }

  /** Construct the shown workflow's prompt a turn later, as ComfyUI does. */
  async graphToPrompt(): Promise<{ output: Record<string, unknown>; workflow: unknown }> {
    await Promise.resolve();
    const text = this.#text();
    return {
      output: { '6': { class_type: 'CLIPTextEncode', inputs: { text } } },
      workflow: this.#serialized(text),
    };
  }

  /** Send presses one after another; a press made meanwhile joins them and returns at once. */
  async queuePrompt(position: number, batch = 1): Promise<boolean> {
    this.#presses.push({ position, batch });
    if (this.#sending) return false;
    this.#sending = true;
    try {
      for (let press = this.#presses.pop(); press; press = this.#presses.pop())
        for (let index = 0; index < press.batch; index++) {
          const prompt = await this.graphToPrompt();
          try {
            await this.api.queuePrompt(press.position, prompt);
          } catch (error: unknown) {
            this.refused.push(error);
            break;
          }
        }
    } finally {
      this.#sending = false;
    }
    return true;
  }

  #text(): string {
    const shown = this.extensionManager.workflow.activeWorkflow;
    return (shown && this.texts.get(shown)) ?? '';
  }

  #serialized(text: string): object {
    return {
      nodes: [
        {
          id: 6,
          type: 'CLIPTextEncode',
          properties: this.cubes ? { sugarcubes_kind: 'cube' } : {},
          widgets_values: [text],
        },
      ],
    };
  }
}

function answer(value: unknown, status = 200): ApiResponse {
  return { ok: status < 400, status, json: async () => value };
}

/** Read the prompt text of a workflow SugarCubes runs. */
function workflowText(workflow: unknown): string {
  const node = isRecord(workflow) && Array.isArray(workflow.nodes) ? workflow.nodes[0] : null;
  return String(isRecord(node) && Array.isArray(node.widgets_values) ? node.widgets_values[0] : '');
}

/** Read the prompt text of a prompt ComfyUI runs. */
function promptText(prompt: unknown): string {
  const node = isRecord(prompt) ? prompt['6'] : null;
  return String(isRecord(node) && isRecord(node.inputs) ? node.inputs.text : '');
}
