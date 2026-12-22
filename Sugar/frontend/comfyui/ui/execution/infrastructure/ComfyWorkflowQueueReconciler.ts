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
 * Retire known waiting jobs that ComfyUI no longer holds.
 *
 * A job deleted from ComfyUI's queue produces no execution event, so its workflow would report a
 * waiting job forever. ComfyUI does report how many jobs remain for every client. When that count
 * is below the jobs known here, or falls by more than the known jobs that ended, the queue is read
 * and each known waiting job that a complete queue reply does not hold and the history confirms
 * was never run is ended as cancelled. A reply that cannot be read in full ends nothing.
 */

import { comfyPromptHistoryEntry } from '../../core/ComfyPromptHistory.js';
import { comfyQueueHoldings } from '../../core/ComfyQueuedPrompts.js';
import { COMFY_PROMPT_QUEUE, comfyPromptHistoryPath } from '../../core/ComfyPromptQueueRoutes.js';
import type { PromptId } from '../domain/ExecutionIdentity.js';
import type { WorkflowRun } from '../domain/WorkflowRun.js';
import type { WorkflowExecutionIngestor } from '../application/WorkflowExecutionIngestor.js';
import type { WorkflowRunRegistry } from '../application/WorkflowRunRegistry.js';
import { isRecord } from '../../types/common.js';

export interface ComfyWorkflowQueueReconcilerOptions {
  readonly api: unknown;
  readonly runs: WorkflowRunRegistry;
  readonly ingestor: WorkflowExecutionIngestor;
  readonly logger: Pick<Console, 'error'>;
}

/** What a count reported during a read asks for once that read ends. */
type Follow = 'nothing' | 'recount' | 'read';

/** Read ComfyUI's queue only when its own count shows a known job may be gone. */
export class ComfyWorkflowQueueReconciler {
  #reading = false;
  #follow: Follow = 'nothing';
  /** ComfyUI's latest count, beside the known jobs it was compared with. */
  #count = 0;
  readonly #counted = new Set<PromptId>();
  /** The unreadable reply already reported, so a host that keeps sending it is reported once. */
  #reported: string | null = null;

  /** Bind the run owners and the public Comfy transport. */
  constructor(private readonly options: ComfyWorkflowQueueReconcilerOptions) {}

  /** Receive ComfyUI's count of jobs still running or waiting, for every client. */
  remaining(count: number): void {
    const known = this.#known();
    let ended = 0;
    for (const id of this.#counted) if (!known.has(id)) ended++;
    // Other clients' jobs keep the count up, so a fall no known job accounts for is a loss too.
    const lost = count < this.#count - ended;
    this.#count = count;
    this.#counted.clear();
    for (const id of known) this.#counted.add(id);
    if (!lost && count >= known.size) return;
    if (!this.#reading) this.#read();
    else if (lost) this.#follow = 'read';
    else if (this.#follow === 'nothing') this.#follow = 'recount';
  }

  /** Reconcile once, then once more when a count reported meanwhile still calls for it. */
  #read(): void {
    this.#reading = true;
    this.#follow = 'nothing';
    void this.#reconcile()
      .catch((error: unknown) => {
        this.options.logger.error('SugarCubes queue reconciliation failed.', { error });
      })
      .finally(() => {
        this.#reading = false;
        const follow = this.#follow;
        this.#follow = 'nothing';
        // A loss reported during the read may postdate its reply; a shortfall may be settled by it.
        if (follow === 'read' || (follow === 'recount' && this.#count < this.#known().size))
          this.#read();
      });
  }

  /** End each job that was waiting before the read and is in neither the queue nor the history. */
  async #reconcile(): Promise<void> {
    const waiting = this.options.runs.outstanding().filter((run) => run.status === 'queued');
    if (!waiting.length) return;
    const holdings = comfyQueueHoldings(await this.#json(COMFY_PROMPT_QUEUE));
    if (!holdings.recognized) {
      this.#report(`ComfyUI's queue reply was not recognized: ${holdings.reason}.`);
      return;
    }
    let recognized = true;
    for (const run of waiting) {
      const raw = run.promptId.slice('prompt:'.length);
      if (holdings.ids.has(raw) || !this.#waits(run)) continue;
      const history = comfyPromptHistoryEntry(await this.#json(comfyPromptHistoryPath(raw)), raw);
      if (history.kind === 'unrecognized') {
        recognized = false;
        this.#report("ComfyUI's history reply for a waiting job was not recognized.");
      }
      // A job that already ran is in the history: its own events, not this owner, settle it.
      if (history.kind !== 'absent' || !this.#waits(run)) continue;
      // The count that led here already fell for this job.
      this.#counted.delete(run.promptId);
      this.options.ingestor.terminal(run.promptId, 'cancelled');
    }
    if (recognized) this.#reported = null;
  }

  /** The known jobs ComfyUI's count includes. */
  #known(): ReadonlySet<PromptId> {
    return new Set(
      this.options.runs
        .outstanding()
        .filter((run) => run.status === 'queued' || run.status === 'running')
        .map((run) => run.promptId),
    );
  }

  /**
   * Whether this very run is still waiting.
   *
   * The registry replaces a run when its status changes and drops it when its workflow closes, so
   * a job accepted later under the same id is another run and is not this read's to end.
   */
  #waits(run: WorkflowRun): boolean {
    return this.options.runs.read(run.promptId) === run;
  }

  /** Report a reply that could end nothing, once until ComfyUI answers readably again. */
  #report(reason: string): void {
    if (this.#reported === reason) return;
    this.#reported = reason;
    this.options.logger.error('SugarCubes left its waiting jobs as they were.', { reason });
  }

  /** Read one JSON document through the public Comfy transport. */
  async #json(path: string): Promise<unknown> {
    const api = this.options.api;
    if (!isRecord(api) || typeof api.fetchApi !== 'function')
      throw new TypeError('Comfy queue transport is unavailable.');
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new Error(`Comfy ${path} timed out after 15 seconds.`)),
      15000,
    );
    try {
      const response: unknown = await api.fetchApi.call(api, path, { signal: controller.signal });
      if (!isRecord(response) || response.ok !== true || typeof response.json !== 'function')
        throw new Error(`Comfy ${path} request did not return a successful response.`);
      const payload: unknown = await response.json.call(response);
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }
}
