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
/** Correlate scene and Cube submissions at Comfy's transport boundary, preserving queue observers. */
import { ComfyApiRequests } from '../../core/ComfyApiRequests.js';
import { confirmComfyPrompt, type ComfyPromptAnswer } from '../../core/ComfyPromptConfirmation.js';
import { acceptedComfyPromptId } from '../../core/ComfyQueuedPrompts.js';
import { randomUuid } from '../../core/RandomUuid.js';
import { isRecord } from '../../types/common.js';
import type { ApiResponse } from '../../types/graph.js';
import type { ComfyPromptSubmission } from './ComfyPromptQueueBridge.js';

type FetchApi = (path: string, options?: RequestInit) => Promise<ApiResponse>;

interface TransportApi {
  fetchApi: FetchApi;
}

interface PendingSubmission {
  readonly execute: ((id: string) => Promise<ComfyPromptAnswer>) | null;
  readonly payload: unknown;
  release?: (() => void) | undefined;
  claimed: boolean;
}

interface TransportInstallation {
  readonly original: FetchApi;
  readonly wrapper: FetchApi;
}

export interface ComfyPromptTransportOptions {
  readonly api: unknown;
  /** Associate the actual wire ID before a fast failure can beat the HTTP response. */
  sending?(payload: unknown, id: string): (() => void) | undefined;
  readonly nextId?: () => string;
  readonly response?: (answer: ComfyPromptAnswer) => ApiResponse;
}

const requestField = '__sugarcubesQueueRequest';

/** Correlate each request explicitly without changing the user's graph or host queue. */
export class ComfyPromptTransport {
  readonly #api: TransportApi;
  readonly #requests: ComfyApiRequests;
  readonly #nextId: () => string;
  readonly #response: (answer: ComfyPromptAnswer) => ApiResponse;
  readonly #sending: ComfyPromptTransportOptions['sending'];
  readonly #pending = new Map<string, PendingSubmission>();
  #installation: TransportInstallation | null = null;

  /** Validate the host transport and bind response construction at the browser boundary. */
  constructor(options: ComfyPromptTransportOptions) {
    if (!isTransportApi(options.api))
      throw new TypeError('Comfy prompt queue transport is unavailable.');
    this.#api = options.api;
    this.#requests = new ComfyApiRequests(options.api);
    this.#nextId = options.nextId ?? randomUuid;
    this.#sending = options.sending;
    this.#response = options.response ?? promptResponse;
  }

  /** Ask ComfyUI to accept this scene under a known id through its own prompt route. */
  nativeScene(payload: unknown, submit: ComfyPromptSubmission): Promise<unknown> {
    return this.#correlate(payload, null, submit);
  }

  /** Traverse native queue observers and substitute exactly one correlated POST operation. */
  queue(
    payload: unknown,
    execute: (id: string) => Promise<ComfyPromptAnswer>,
    submit: ComfyPromptSubmission,
  ): Promise<unknown> {
    return this.#correlate(payload, execute, submit);
  }

  /** Keep the correlation tag off the user's workflow and out of native PNG metadata. */
  async #correlate(
    payload: unknown,
    execute: PendingSubmission['execute'],
    submit: ComfyPromptSubmission,
  ): Promise<unknown> {
    if (!isRecord(payload) || !isRecord(payload.workflow))
      throw new TypeError('Execution requires a serialized Comfy workflow.');
    const id = this.#nextId();
    if (this.#pending.has(id)) throw new Error('Duplicate queue request identity.');
    const submission: PendingSubmission = { execute, payload, claimed: false };
    this.#pending.set(id, submission);
    try {
      this.#install();
      const result = await submit({
        ...payload,
        workflow: { ...payload.workflow, [requestField]: id },
      });
      if (!submission.claimed)
        throw new Error('The submission did not reach the Comfy prompt transport.');
      return result;
    } finally {
      submission.release?.();
      this.#pending.delete(id);
      this.#release();
    }
  }

  /** Install a pass-through adapter only while submissions need correlation. */
  #install(): void {
    if (this.#installation) return;
    const original = this.#api.fetchApi;
    const wrapper: FetchApi = async (path, options) => {
      const request = promptRequest(path, options);
      if (!request) return await original.call(this.#api, path, options);
      const submission = this.#pending.get(request.id);
      if (!submission || submission.claimed)
        throw new Error('The prompt transport received an expired or duplicate request.');
      submission.claimed = true;
      const { prompt_id: offered } = request.body;
      const id = (!submission.execute && typeof offered === 'string' && offered) || request.id;
      submission.release = this.#sending?.(submission.payload, id);
      if (submission.execute) return this.#response(await submission.execute(id));
      return await this.#native(request, id, original, path, options);
    };
    this.#installation = { original, wrapper };
    this.#api.fetchApi = wrapper;
  }

  /** A lost acceptance is read back by id. A refusal stays ComfyUI's own response. */
  async #native(
    request: PromptRequest,
    id: string,
    original: FetchApi,
    path: string,
    options?: RequestInit,
  ): Promise<ApiResponse> {
    const { body, workflow } = request;
    Reflect.deleteProperty(workflow, requestField);
    body.prompt_id = id;
    const outgoing = { ...options, body: JSON.stringify(body) };
    try {
      const response = await original.call(this.#api, path, outgoing);
      if (response.status !== undefined && response.status >= 400 && response.status < 500)
        return response;
      if (response.ok === false) throw new Error('ComfyUI did not confirm this scene.');
      // Preserve the original response and its headers for native observers.
      if (
        typeof Response !== 'undefined' &&
        response instanceof Response &&
        acceptedComfyPromptId(await response.clone().json()) === null
      )
        throw new Error('ComfyUI did not return this scene’s job ID.');
      return response;
    } catch (cause: unknown) {
      return this.#response(await confirmComfyPrompt(this.#requests, id, cause));
    }
  }

  /** Restore only our own transport once every concurrent submission has settled. */
  #release(): void {
    if (this.#pending.size || !this.#installation) return;
    if (this.#api.fetchApi === this.#installation.wrapper)
      this.#api.fetchApi = this.#installation.original;
    this.#installation = null;
  }
}

/** Narrow the external host before any internal collaboration uses it. */
function isTransportApi(api: unknown): api is TransportApi {
  return isRecord(api) && typeof api.fetchApi === 'function';
}

interface PromptRequest {
  readonly id: string;
  readonly body: Record<string, unknown>;
  readonly workflow: Record<string, unknown>;
}

/** Read our ephemeral correlation field from Comfy's serialized POST body. */
function promptRequest(path: string, options: RequestInit | undefined): PromptRequest | null {
  if (
    path !== '/prompt' ||
    options?.method?.toUpperCase() !== 'POST' ||
    typeof options.body !== 'string'
  )
    return null;
  let body: unknown;
  try {
    body = JSON.parse(options.body);
  } catch {
    // Malformed native requests retain Comfy's own transport error handling.
    return null;
  }
  if (!isRecord(body) || !isRecord(body.extra_data) || !isRecord(body.extra_data.extra_pnginfo))
    return null;
  const workflow = body.extra_data.extra_pnginfo.workflow;
  if (!isRecord(workflow)) return null;
  const id = workflow[requestField];
  return typeof id === 'string' ? { id, body, workflow } : null;
}

/** Return the full browser response contract expected by native queue wrappers. */
function promptResponse({ status, body }: ComfyPromptAnswer): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
