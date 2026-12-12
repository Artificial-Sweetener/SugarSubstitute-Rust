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
 * Own one workflow's place on ComfyUI's execution timeline.
 *
 * ComfyUI runs one job at a time, in an order only it decides. A job that is waiting in the queue
 * has no place on the timeline: it changes nothing a canvas shows until ComfyUI starts it. The
 * frontier is the newest job that started, and every result owner measures "older" against it.
 */

import type { PromptId } from '../domain/ExecutionIdentity.js';
import type { WorkflowRun } from '../domain/WorkflowRun.js';
import type { WorkflowRunStatus } from '../domain/WorkflowOutput.js';

type Settled = Extract<WorkflowRunStatus, 'complete' | 'cancelled' | 'error'>;

interface SceneJob {
  readonly run: string;
  readonly key: string;
}

/** What a run's status did to the timeline: nothing, the reported status only, or the frontier. */
export type WorkflowTimelineStep = 'ignored' | 'status' | 'frontier';

/** Whether `status` ends a run. */
function settles(status: WorkflowRunStatus): status is Settled {
  return status === 'complete' || status === 'cancelled' || status === 'error';
}

/** Track the frontier run, the job executing now and the jobs still waiting for one workflow. */
export class WorkflowRunTimeline {
  readonly #waiting = new Map<PromptId, SceneJob | null>();
  #executing: { readonly prompt: PromptId; readonly scene: SceneJob | null } | null = null;
  #frontier = 0;
  /** How the frontier run ended, or null while it has not. */
  #settled: Settled | null = null;

  /** The order of the newest run ComfyUI started for this workflow. */
  get frontier(): number {
    return this.#frontier;
  }

  /** Running while a job executes, queued while only waiting jobs remain, else how the last ended. */
  get status(): WorkflowRunStatus | 'idle' {
    if (this.#executing) return 'running';
    if (this.#waiting.size) return 'queued';
    return this.#settled ?? 'idle';
  }

  /** Project pending positions for one shown scene group from the same jobs as the timeline. */
  pendingScenes(run: string): ReadonlySet<string> {
    const pending = new Set<string>();
    for (const scene of this.#waiting.values()) if (scene?.run === run) pending.add(scene.key);
    const executing = this.#executing?.scene;
    if (executing?.run === run) pending.add(executing.key);
    return pending;
  }

  /**
   * Place a run's reported status on the timeline.
   *
   * A queued run only joins the waiting jobs. A run that ends without ever starting, such as one
   * deleted from the queue, only leaves them. A status of a run older than the frontier, or a
   * repeat for a frontier run that already ended, changes nothing.
   */
  follow(run: WorkflowRun): WorkflowTimelineStep {
    const id = run.promptId;
    const scene = run.scene ? { run: run.scene.run.id, key: run.scene.key } : null;
    if (run.status === 'queued') {
      if (this.#waiting.has(id) || this.#executing?.prompt === id) return 'ignored';
      this.#waiting.set(id, scene);
      return 'status';
    }
    const waited = this.#waiting.delete(id);
    if (waited && settles(run.status)) return 'status';
    if (run.order < this.#frontier || (run.order === this.#frontier && this.#settled)) {
      if (this.#executing?.prompt !== id) return waited ? 'status' : 'ignored';
      this.#executing = null;
      return 'status';
    }
    if (run.status === 'running') this.#executing = { prompt: id, scene };
    else if (this.#executing?.prompt === id) this.#executing = null;
    this.#frontier = run.order;
    this.#settled = settles(run.status) ? run.status : null;
    return 'frontier';
  }

  /**
   * Whether a preview of run `id` at `order` may show: only a started run's, at or beyond the
   * frontier, and not after the frontier run ended.
   */
  admits(id: PromptId, order: number): boolean {
    return (
      !this.#waiting.has(id) &&
      (order > this.#frontier || (order === this.#frontier && !this.#settled))
    );
  }

  /** Record an admitted preview as proof that its run is the one executing. */
  previewed(id: PromptId, order: number): void {
    if (this.#executing?.prompt !== id) this.#executing = { prompt: id, scene: null };
    if (order > this.#frontier) {
      this.#frontier = order;
      this.#settled = null;
    }
  }

  /** Resume above restored results without marking any job as waiting or executing. */
  restore(order: number): void {
    this.#waiting.clear();
    this.#executing = null;
    this.#frontier = order;
    this.#settled = null;
  }
}
