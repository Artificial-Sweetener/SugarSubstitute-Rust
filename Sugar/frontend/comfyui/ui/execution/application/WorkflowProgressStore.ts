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
/** Project accepted job progress without borrowing the currently displayed graph. */
import type { PromptId } from '../domain/ExecutionIdentity.js';
import type { WorkflowRun } from '../domain/WorkflowRun.js';
import type { WorkflowSessionContext } from '../domain/WorkflowSession.js';

export interface WorkflowProgressSnapshot {
  readonly visible: boolean;
  readonly workflow: number;
  readonly sampler: number;
}

export interface ActiveJobProgress {
  readonly id: PromptId;
  readonly workflow: number | null;
  readonly node: string | null;
  readonly sampler: number | null;
  readonly preview: Blob | null;
}

const idle: WorkflowProgressSnapshot = Object.freeze({ visible: false, workflow: 0, sampler: 0 });

/** Retain one backend execution while the existing run registry owns workflow attribution. */
export class WorkflowProgressStore {
  readonly #completed = new Set<string>();
  readonly #listeners = new Set<() => void>();
  #active: PromptId | null = null;
  #sampler: number | null = null;
  #node: string | null = null;
  #preview: Blob | null = null;

  /** Resolve immutable submitted node paths from the authoritative accepted-run owner. */
  constructor(private readonly run: (id: PromptId) => WorkflowRun | null) {}

  /** Show only the running workflow generation, including acceptance arriving after its first event. */
  read(context: WorkflowSessionContext | null): WorkflowProgressSnapshot {
    const active = this.readActive();
    const run = active ? this.run(active.id) : null;
    if (
      !context ||
      !active ||
      !run ||
      run.session.sessionId !== context.sessionId ||
      run.session.generation !== context.generation ||
      ['complete', 'cancelled', 'error'].includes(run.status)
    )
      return idle;
    return Object.freeze({
      visible: true,
      workflow: active.workflow ?? 0,
      sampler: active.sampler ?? 0,
    });
  }

  /** Publish the same progress and preview for the queue, also identifying jobs from other clients. */
  readActive(): ActiveJobProgress | null {
    const id = this.#active;
    if (!id) return null;
    const run = this.run(id);
    const paths = new Set(run?.sources.map((source) => source.executionPath));
    const completed = [...this.#completed].filter((path) => paths.has(path)).length;
    return {
      id,
      workflow: paths.size ? (completed / paths.size) * 100 : null,
      node: this.#node,
      sampler: this.#sampler,
      preview: this.#preview,
    };
  }

  /** Replace the single executing job without retaining stale progress from its predecessor. */
  started(id: PromptId): void {
    if (id === this.#active) return;
    this.#active = id;
    this.#completed.clear();
    this.#sampler = null;
    this.#node = null;
    this.#preview = null;
    this.refresh();
  }

  /** Count exact completed and cached execution paths once. */
  completed(id: PromptId, paths: readonly string[]): void {
    if (id !== this.#active) return;
    for (const path of paths) this.#completed.add(path);
    this.refresh();
  }

  /** Apply validated node progress, resetting naturally when a new sampler starts. */
  sampler(id: PromptId, node: string, value: number, maximum: number): void {
    if (id !== this.#active || !Number.isFinite(value) || !Number.isFinite(maximum) || maximum <= 0)
      return;
    this.#node = node;
    this.#sampler = Math.max(0, Math.min(100, (value / maximum) * 100));
    this.refresh();
  }

  /** Clear a finished sampler while retaining whole-workflow progress. */
  nodeFinished(id: PromptId, paths: readonly string[]): void {
    if (id !== this.#active) return;
    if (this.#node !== null && paths.includes(this.#node)) {
      this.#sampler = null;
      this.#node = null;
    }
    this.completed(id, paths);
  }

  /** Retain only a frame qualified for the execution that currently owns progress. */
  preview(id: PromptId, blob: Blob): void {
    if (id !== this.#active) return;
    this.#preview = blob;
    this.refresh();
  }

  /** Ignore a delayed terminal notification belonging to another job. */
  terminal(id: PromptId): void {
    if (id === this.#active) this.reset();
  }

  /** Retire the displayed execution on completion or connection loss. */
  reset(): void {
    this.#active = null;
    this.#completed.clear();
    this.#sampler = null;
    this.#node = null;
    this.#preview = null;
    this.refresh();
  }

  /** Publish acceptance and progress updates without graph discovery or tab relayout. */
  refresh(): void {
    for (const listener of this.#listeners) listener();
  }

  /** Release exactly one presentation subscription. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Release retained paths and observers with the execution runtime. */
  dispose(): void {
    this.#listeners.clear();
    this.reset();
  }
}
