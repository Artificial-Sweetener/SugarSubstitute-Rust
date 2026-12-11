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
/** Adapt Comfy's public events once, preserving preview byte ownership and disposing exact listeners. */

import { isRecord, type UnknownRecord } from '../../types/common.js';
import type { PromptId } from '../domain/ExecutionIdentity.js';
import type { WorkflowProgressStore } from '../application/WorkflowProgressStore.js';
import {
  applyComfySamplerProgress,
  applyComfyProgressState,
} from './ComfyWorkflowProgressDecoder.js';
import type {
  WorkflowExecutionIngestor,
  AttributedWorkflowSource,
} from '../application/WorkflowExecutionIngestor.js';
import {
  comfyEventDetail,
  decodeComfyPromptId,
  decodeComfyExecutionPaths,
  decodeComfyFinalEvent,
} from './ComfyExecutionEventDecoder.js';

export interface ComfyWorkflowEventAdapterOptions {
  readonly api: unknown;
  readonly ingestor: WorkflowExecutionIngestor;
  readonly progress: WorkflowProgressStore;
  readonly logger: Pick<Console, 'error'>;
  preview(source: AttributedWorkflowSource, blob: Blob): void;
  connection(connected: boolean): void;
  reconnect(): void;
  /** Receive ComfyUI's count of jobs still running or waiting. */
  queue(remaining: number): void;
}

interface ComfyExecutionEventApi {
  addEventListener(name: string, listener: (event: unknown) => void): void;
  removeEventListener(name: string, listener: (event: unknown) => void): void;
}

function isExecutionEventApi(api: unknown): api is ComfyExecutionEventApi {
  return (
    isRecord(api) &&
    typeof api.addEventListener === 'function' &&
    typeof api.removeEventListener === 'function'
  );
}

/** Register job-qualified execution and previews without assigning anonymous bytes to current UI state. */
export class ComfyWorkflowEventAdapter {
  readonly #api: ComfyExecutionEventApi;
  readonly #listeners = new Map<string, (event: unknown) => void>();
  readonly #stateListener = this.#listener('progress_state', (event) => this.#progressState(event));
  readonly #previewListener = this.#listener('b_preview_with_metadata', (event) =>
    this.#enhancedPreview(event),
  );
  #installed = false;

  /** Validate host capabilities without depending on private frontend stores or WebSocket internals. */
  constructor(private readonly options: ComfyWorkflowEventAdapterOptions) {
    if (!isExecutionEventApi(options.api))
      throw new TypeError('Comfy execution event API is unavailable.');
    this.#api = options.api;
  }

  /** Register all listeners transactionally, containing unexpected adaptation failures at this boundary. */
  install(): void {
    if (this.#installed) return;
    const handlers: Readonly<Record<string, (event: unknown) => void>> = {
      executed: (event) => {
        const decoded = decodeComfyFinalEvent(event);
        if (decoded) this.options.ingestor.final(decoded);
        this.#job(event, (id) =>
          this.options.progress.nodeFinished(
            id,
            decodeComfyExecutionPaths([comfyEventDetail(event)?.node]),
          ),
        );
      },
      execution_start: (event) =>
        this.#job(event, (id) => {
          this.options.ingestor.started(id);
          this.options.progress.started(id);
        }),
      execution_success: (event) => this.#terminal(event, 'complete'),
      execution_interrupted: (event) => this.#terminal(event, 'cancelled'),
      execution_error: (event) => this.#terminal(event, 'error'),
      execution_cached: (event) =>
        this.#job(event, (id) => {
          this.options.ingestor.cached(id);
          const nodes: unknown = comfyEventDetail(event)?.nodes;
          if (Array.isArray(nodes))
            this.options.progress.completed(id, decodeComfyExecutionPaths(nodes));
        }),
      progress: (event) => this.#progress(event),
      status: (event) => {
        const info = comfyEventDetail(event)?.exec_info;
        const remaining = isRecord(info) ? info.queue_remaining : null;
        if (typeof remaining === 'number' && Number.isSafeInteger(remaining) && remaining >= 0)
          this.options.queue(remaining);
      },
      disconnected: () => this.#disconnect(),
      reconnecting: () => this.#disconnect(),
      reconnected: () => {
        this.options.connection(true);
        this.options.reconnect();
      },
    };
    try {
      for (const [name, handle] of Object.entries(handlers)) {
        const listener = this.#listener(name, handle);
        this.#listeners.set(name, listener);
        this.#api.addEventListener(name, listener);
      }
      this.#api.addEventListener('progress_state', this.#stateListener);
      this.#api.addEventListener('b_preview_with_metadata', this.#previewListener);
      this.#installed = true;
    } catch (error: unknown) {
      this.dispose();
      throw error;
    }
  }

  /** Detach precisely this adapter's listeners while preserving unrelated host subscriptions. */
  dispose(): void {
    this.#installed = false;
    if (!this.#listeners.size) return;
    this.#unsubscribe('progress_state', () =>
      this.#api.removeEventListener('progress_state', this.#stateListener),
    );
    this.#unsubscribe('b_preview_with_metadata', () =>
      this.#api.removeEventListener('b_preview_with_metadata', this.#previewListener),
    );
    for (const [name, listener] of this.#listeners)
      this.#unsubscribe(name, () => this.#api.removeEventListener(name, listener));
    this.#listeners.clear();
  }

  #listener(name: string, handle: (event: unknown) => void): (event: unknown) => void {
    return (event) => {
      if (!this.#installed) return;
      try {
        handle(event);
      } catch (error: unknown) {
        this.options.logger.error('SugarCubes workflow event adaptation failed.', {
          event: name,
          error,
        });
      }
    };
  }

  #unsubscribe(name: string, remove: () => void): void {
    try {
      remove();
    } catch (error: unknown) {
      this.options.logger.error('SugarCubes workflow event unsubscription failed.', {
        event: name,
        error,
      });
    }
  }

  /** Translate supported host connection-loss events through the same execution and connectivity owners. */
  #disconnect(): void {
    this.options.ingestor.disconnected();
    this.options.progress.reset();
    this.options.connection(false);
  }

  /** Dispatch a validated job-qualified status without forwarding dynamic external values into application code. */
  #job(
    event: unknown,
    receive: (id: NonNullable<ReturnType<typeof decodeComfyPromptId>>) => void,
  ): void {
    const detail = comfyEventDetail(event);
    const id = decodeComfyPromptId(detail?.prompt_id);
    if (id) receive(id);
  }

  /** Retire the same qualified execution from both result and progress owners. */
  #terminal(event: unknown, status: 'complete' | 'cancelled' | 'error'): void {
    this.#job(event, (id) => {
      this.options.ingestor.terminal(id, status);
      this.options.progress.terminal(id);
    });
  }

  /** Prefer qualified progress because Comfy's public executing notification loses its original job ID. */
  #progress(event: unknown): void {
    applyComfySamplerProgress(event, this.options.progress);
    const detail = comfyEventDetail(event);
    const id = decodeComfyPromptId(detail?.prompt_id);
    if (id && detail) this.options.ingestor.executing(id, decodeComfyExecutionPaths([detail.node]));
  }

  /** Translate running-node context from Comfy's enhanced progress-state map. */
  #progressState(event: unknown): void {
    applyComfyProgressState(event, this.options.progress);
    const detail = comfyEventDetail(event);
    const id = decodeComfyPromptId(detail?.prompt_id);
    if (!id || !detail || !isRecord(detail.nodes) || Array.isArray(detail.nodes)) return;
    for (const node of Object.values(detail.nodes))
      if (isRecord(node) && node.state === 'running')
        this.options.ingestor.executing(
          id,
          decodeComfyExecutionPaths([
            node.node_id,
            node.real_node_id,
            node.display_node_id,
            node.parent_node_id,
          ]),
        );
  }

  /** Require the backend's accepted job and executing path before admitting preview bytes. */
  #enhancedPreview(event: unknown): void {
    const detail = comfyEventDetail(event);
    if (!detail || !(detail.blob instanceof Blob)) return;
    const id = decodeComfyPreviewPromptId(detail);
    if (!id) return;
    this.options.progress.preview(id, detail.blob);
    const paths = decodeComfyExecutionPaths([
      detail.nodeId,
      detail.realNodeId,
      detail.displayNodeId,
      detail.parentNodeId,
    ]);
    // A preview proves ComfyUI is running the job, even when its start notice never arrived.
    this.options.ingestor.executing(id, paths);
    const source = this.options.ingestor.resolveSource(id, paths);
    if (source && !['complete', 'cancelled', 'error'].includes(source.run.status))
      this.options.preview(source, detail.blob);
  }
}

/** Accept ComfyUI's promptId/jobId preview metadata names only when present identities agree. */
function decodeComfyPreviewPromptId(detail: UnknownRecord): PromptId | null {
  const hasPromptId = Object.hasOwn(detail, 'promptId');
  const hasJobId = Object.hasOwn(detail, 'jobId');
  const prompt = hasPromptId ? decodeComfyPromptId(detail.promptId) : null;
  const job = hasJobId ? decodeComfyPromptId(detail.jobId) : null;
  if (hasPromptId && hasJobId) return prompt !== null && prompt === job ? prompt : null;
  return prompt ?? job;
}
