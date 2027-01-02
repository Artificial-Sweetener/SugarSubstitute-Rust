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
/** Queue canonical Cube workflows through SugarCubes' authoritative backend. */

import { backendFailure } from '../../core/BackendFailure.js';
import type { ComfyApiRequests } from '../../core/ComfyApiRequests.js';
import { confirmComfyPrompt, type ComfyPromptAnswer } from '../../core/ComfyPromptConfirmation.js';
import { acceptedComfyPromptId } from '../../core/ComfyQueuedPrompts.js';
import { randomUuid } from '../../core/RandomUuid.js';
import { isRecord } from '../../types/common.js';
import type { ApiResponse } from '../../types/graph.js';
import type { WorkflowPreparedInput } from '../../execution/domain/WorkflowPreparation.js';

export interface CubeExecutionRequestPayload {
  prepared_inputs?: readonly WorkflowPreparedInput[];
  schema_version: 1;
  workflow: unknown;
  /** The prompt ComfyUI built for the same workflow; it alone knows the nodes outside the Cubes. */
  prompt?: Readonly<Record<string, unknown>>;
  proximity_connections: unknown[];
  queue: {
    prompt_id?: string;
    client_id: string | null;
    front: boolean;
    number: number | null;
    partial_execution_targets: string[];
    atomic: boolean;
  };
  optimization: {
    enabled: boolean;
    bypass_empty_lazy_lora: boolean;
    intern_pure_values: boolean;
    intern_resource_streams: boolean;
  };
  extra_data: Record<string, unknown>;
}

export interface CubeExecutionApiClientOptions {
  readonly api: ComfyApiRequests;
  readonly nextId?: () => string;
}

/** Hand Cube runs to SugarCubes and answer as ComfyUI's own prompt route does. */
export class CubeExecutionApiClient {
  readonly #api: ComfyApiRequests;
  readonly #nextId: () => string;

  constructor(options: CubeExecutionApiClientOptions) {
    this.#api = options.api;
    this.#nextId = options.nextId ?? randomUuid;
  }

  /**
   * Send one run under the transport's job ID, assigning one here for a standalone request.
   *
   * ComfyUI can queue a run whose reply never arrives. The id finds that run in ComfyUI's queue or
   * history, so it is accepted as it stands and never sent a second time.
   */
  async queue(request: CubeExecutionRequestPayload): Promise<ComfyPromptAnswer> {
    const id = request.queue.prompt_id ?? this.#nextId();
    let response: ApiResponse;
    try {
      response = await this.#api.fetchApi('/sugarcubes/v2/executions/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...request, queue: { ...request.queue, prompt_id: id } }),
      });
    } catch (cause: unknown) {
      return await confirmComfyPrompt(this.#api, id, cause);
    }
    const status = response.status ?? (response.ok === false ? 500 : 200);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (cause: unknown) {
      if (refuses(status)) return refusal(null, status);
      return await confirmComfyPrompt(this.#api, id, cause);
    }
    if (
      response.ok !== false &&
      isRecord(payload) &&
      payload.accepted === true &&
      acceptedComfyPromptId(payload) !== null
    )
      return { status: 200, body: payload };
    const refused = refusal(payload, status);
    // Queueing is the backend's last step before it accepts, so a refusal queued nothing.
    if ((isRecord(payload) && payload.accepted === false) || refuses(status)) return refused;
    return await confirmComfyPrompt(this.#api, id, new Error(refused.body.error.message));
  }
}

/** A client error says the request was turned away before anything was queued. */
function refuses(status: number): boolean {
  return status >= 400 && status < 500;
}

/** ComfyUI's own description of a refused prompt: its page marks each named node. */
interface ComfyPromptRefusal extends ComfyPromptAnswer {
  readonly body: {
    readonly error: { readonly type: string; readonly message: string; readonly details: string };
    readonly node_errors: unknown;
  };
}

/** Say why a run was turned away in the shape ComfyUI shows, from either backend error shape. */
function refusal(payload: unknown, status: number): ComfyPromptRefusal {
  const { message, detail, fields } = backendFailure(payload);
  const kind = [fields.type, fields.code].find((value) => typeof value === 'string');
  return {
    status: refuses(status) ? status : 400,
    body: {
      error: {
        type: typeof kind === 'string' ? kind : 'sugarcubes_execution_refused',
        message: message || `ComfyUI refused this run (HTTP ${status}).`,
        details: detail,
      },
      node_errors: isRecord(payload) && isRecord(payload.node_errors) ? payload.node_errors : {},
    },
  };
}
