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
import type { WorkflowPreparedInput } from '../../execution/domain/WorkflowPreparation.js';

export interface CubeExecutionRequestPayload {
  prepared_inputs?: readonly WorkflowPreparedInput[];
  schema_version: 1;
  workflow: unknown;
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

/** Own transport and error normalization for direct Cube execution. */
export class CubeExecutionApiClient {
  readonly #api: ComfyApiRequests;
  readonly #nextId: () => string;

  constructor(options: CubeExecutionApiClientOptions) {
    this.#api = options.api;
    this.#nextId = options.nextId ?? randomUuid;
  }

  /**
   * Send one run, once, under a job id named here, and return Comfy-compatible response JSON.
   *
   * ComfyUI can queue a run whose reply never arrives. The id finds that run in ComfyUI's queue or
   * history, so it is accepted as it stands and never sent a second time.
   */
  async queue(request: CubeExecutionRequestPayload): Promise<unknown> {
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
      if (refuses(status)) throw new CubeExecutionApiError(null, status);
      return await this.#confirm(id, cause);
    }
    if (response.ok !== false && isRecord(payload) && payload.accepted === true) return payload;
    const failure = new CubeExecutionApiError(payload, status);
    // Queueing is the backend's last step before it accepts, so a refusal queued nothing.
    if ((isRecord(payload) && payload.accepted === false) || refuses(status)) throw failure;
    return await this.#confirm(id, failure);
  }

  /** Accept a run ComfyUI has; a run it does not have by the last look ends unconfirmed. */
  async #confirm(id: string, cause: unknown): Promise<unknown> {
    for (const wait of CONFIRMATION_WAITS_MS) {
      if (wait) await new Promise<void>((resolve) => setTimeout(resolve, wait));
      const presence = await this.#presence(id);
      if (presence === 'present')
        return { accepted: true, prompt_id: id, number: null, error: null, node_errors: {} };
      // A server that cannot be asked now will not say more on the next look.
      if (presence === 'unknown') break;
    }
    throw new CubeExecutionUnconfirmedError(id, cause);
  }

  /** Look for one job in ComfyUI's queue, then in the history a finished job moves to. */
  async #presence(id: string): Promise<JobPresence> {
    try {
      const holdings = comfyQueueHoldings(await this.#api.timedJson(COMFY_PROMPT_QUEUE));
      if (holdings.recognized && holdings.ids.has(id)) return 'present';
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

/** Retain structured backend diagnostics for Comfy's queue caller. */
export class CubeExecutionApiError extends Error {
  constructor(
    readonly payload: unknown,
    readonly status: number,
  ) {
    super(readExecutionError(payload));
    this.name = 'CubeExecutionApiError';
  }
}

/** Read one useful diagnostic from either execution or repository error shape. */
function readExecutionError(payload: unknown): string {
  const { text, fields } = backendFailure(payload);
  return (
    text || (typeof fields.type === 'string' ? fields.type : '') || 'SugarCubes execution failed.'
  );
}
