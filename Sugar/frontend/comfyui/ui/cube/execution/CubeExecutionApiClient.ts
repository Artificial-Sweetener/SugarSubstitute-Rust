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
import { comfyPromptHistoryEntry } from '../../core/ComfyPromptHistory.js';
import { COMFY_PROMPT_QUEUE, comfyPromptHistoryPath } from '../../core/ComfyPromptQueueRoutes.js';
import { comfyQueueHoldings } from '../../core/ComfyQueuedPrompts.js';
import { randomUuid } from '../../core/RandomUuid.js';
import { isRecord } from '../../types/common.js';
import type { ApiResponse } from '../../types/graph.js';
import type { ComfyPromptAnswer } from '../../execution/infrastructure/ComfyDirectPromptTransport.js';
import type { WorkflowPreparedInput } from '../../execution/domain/WorkflowPreparation.js';

export interface CubeExecutionRequestPayload {
  prepared_inputs?: readonly WorkflowPreparedInput[];
  schema_version: 1;
  workflow: unknown;
  /** The prompt ComfyUI built for the same workflow; it alone knows the nodes outside the Cubes. */
  prompt?: Readonly<Record<string, unknown>>;
  proximity_connections: unknown[];
  queue: {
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

/** Waits before each look for a run whose reply was lost; ComfyUI may still be validating it. */
const CONFIRMATION_WAITS_MS = [0, 250, 500, 1000, 2000, 4000] as const;

/** Whether ComfyUI has a job, has none, or could not be asked. */
type JobPresence = 'present' | 'absent' | 'unknown';

/** Hand Cube runs to SugarCubes and answer as ComfyUI's own prompt route does. */
export class CubeExecutionApiClient {
  readonly #api: ComfyApiRequests;
  readonly #nextId: () => string;

  constructor(options: CubeExecutionApiClientOptions) {
    this.#api = options.api;
    this.#nextId = options.nextId ?? randomUuid;
  }

  /**
   * Send one run, once, under a job id named here, and answer for ComfyUI's prompt route.
   *
   * ComfyUI can queue a run whose reply never arrives. The id finds that run in ComfyUI's queue or
   * history, so it is accepted as it stands and never sent a second time.
   */
  async queue(request: CubeExecutionRequestPayload): Promise<ComfyPromptAnswer> {
    const id = this.#nextId();
    let response: ApiResponse;
    try {
      response = await this.#api.fetchApi('/sugarcubes/v2/executions/queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...request, queue: { ...request.queue, prompt_id: id } }),
      });
    } catch (cause: unknown) {
      return await this.#confirm(id, cause);
    }
    const status = response.status ?? (response.ok === false ? 500 : 200);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (cause: unknown) {
      if (refuses(status)) return refusal(null, status);
      return await this.#confirm(id, cause);
    }
    if (response.ok !== false && isRecord(payload) && payload.accepted === true)
      return { status: 200, body: payload };
    const refused = refusal(payload, status);
    // Queueing is the backend's last step before it accepts, so a refusal queued nothing.
    if ((isRecord(payload) && payload.accepted === false) || refuses(status)) return refused;
    return await this.#confirm(id, new Error(refused.body.error.message));
  }

  /** Accept a run ComfyUI has; a run it does not have by the last look ends unconfirmed. */
  async #confirm(id: string, cause: unknown): Promise<ComfyPromptAnswer> {
    for (const wait of CONFIRMATION_WAITS_MS) {
      if (wait) await new Promise<void>((resolve) => setTimeout(resolve, wait));
      const presence = await this.#presence(id);
      if (presence === 'present')
        return {
          status: 200,
          body: { accepted: true, prompt_id: id, number: null, error: null, node_errors: {} },
        };
      // A server that cannot be asked now will not say more on the next look.
      if (presence === 'unknown') break;
    }
    throw new CubeExecutionUnconfirmedError(id, cause);
  }

  /** Look for one job in ComfyUI's queue, then in the history a finished job moves to. */
  async #presence(id: string): Promise<JobPresence> {
    try {
      const holdings = comfyQueueHoldings(await this.#api.timedJson(COMFY_PROMPT_QUEUE));
      if (holdings.recognized && holdings.jobs.has(id)) return 'present';
      const history = comfyPromptHistoryEntry(
        await this.#api.timedJson(comfyPromptHistoryPath(id)),
        id,
      );
      if (history.kind === 'recorded') return 'present';
      return holdings.recognized && history.kind === 'absent' ? 'absent' : 'unknown';
    } catch {
      return 'unknown';
    }
  }
}

/** A client error says the request was turned away before anything was queued. */
function refuses(status: number): boolean {
  return status >= 400 && status < 500;
}

/** Report a run that was sent once and that ComfyUI neither confirmed nor refused. */
export class CubeExecutionUnconfirmedError extends Error {
  constructor(
    readonly promptId: string,
    cause: unknown,
  ) {
    super('ComfyUI did not confirm this run. Check the queue before running it again.', { cause });
    this.name = 'CubeExecutionUnconfirmedError';
  }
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
