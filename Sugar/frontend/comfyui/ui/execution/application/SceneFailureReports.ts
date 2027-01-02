//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Keep diagnostics with the run that failed, independently of the tab showing its results. */
import type {
  WorkflowScene,
  WorkflowSceneMember,
  WorkflowSceneRun,
} from '../domain/WorkflowScene.js';

/** Only diagnostic text travels to the view. Inputs and workflow payloads stay with the host. */
export interface SceneProblem {
  readonly message: string;
  readonly kind: string;
  readonly node: string;
  readonly trace: string;
}

export interface SceneFailureEntry {
  readonly title: string;
  readonly order: number;
  readonly job: string;
  readonly trace: string;
}

export interface SceneFailureCause {
  readonly problem: SceneProblem;
  readonly entries: readonly SceneFailureEntry[];
}

export interface SceneFailureReport {
  readonly id: string;
  readonly total: number;
  readonly failed: number;
  readonly causes: ReadonlyMap<string, SceneFailureCause>;
  readonly submission:
    | (SceneProblem & { readonly confirmed: number; readonly title: string })
    | null;
}

/** Keep the hot path constant per failure, including when every scene has a different cause. */
class RunFailures implements SceneFailureReport {
  readonly id: string;
  readonly scenes: ReadonlyMap<string, WorkflowScene>;
  readonly causes = new Map<string, { problem: SceneProblem; entries: SceneFailureEntry[] }>();
  readonly seen = new Set<string>();
  submission: SceneFailureReport['submission'] = null;
  needsDisplay = false;

  /** Index scene titles and authored positions once, on the first failure. */
  constructor(
    run: WorkflowSceneRun,
    readonly total: number,
  ) {
    this.id = run.id;
    this.scenes = new Map(run.scenes.map((scene) => [scene.key, scene]));
  }

  /** Count failed executions separately from unconfirmed submissions. */
  get failed(): number {
    return this.seen.size;
  }
}

/** Publish changes to one report per Generate press, never one notification per node or job. */
export class SceneFailureReports {
  readonly #open = new Map<string, RunFailures>();
  readonly #choices = new Map<string, number | 'dismissed'>();

  /** Let the view update the same control without recreating it or stealing focus. */
  constructor(private readonly publish: (report: SceneFailureReport) => void) {}

  /** A selected scene still belongs to a script containing all its siblings. */
  planned(run: WorkflowSceneRun, total: number): void {
    if (total !== run.scenes.length) this.#remember(run.id, total);
  }

  /** A refusal can follow successful submissions whose execution may still fail. */
  stopped(
    member: { readonly run: WorkflowSceneRun; readonly key?: string },
    confirmed: number,
    total: number,
    problem: SceneProblem,
  ): void {
    const report = this.#report(member.run, total);
    if (!report) return;
    if (report.submission) {
      if (report.needsDisplay) this.#show(report);
      return;
    }
    report.submission = {
      ...problem,
      confirmed,
      title: member.key ? (report.scenes.get(member.key)?.title ?? '') : '',
    };
    this.#show(report);
  }

  /** Group matching diagnostics without discarding the exact job, title or traceback. */
  failed({ run, key }: WorkflowSceneMember, job: string, problem: SceneProblem): void {
    const report = this.#report(run, run.scenes.length);
    if (!report) return;
    if (report.seen.has(key)) {
      if (report.needsDisplay) this.#show(report);
      return;
    }
    report.seen.add(key);
    const identity = JSON.stringify([problem.node, problem.kind, problem.message]);
    const cause = report.causes.get(identity) ?? { problem, entries: [] };
    const scene = report.scenes.get(key);
    cause.entries.push({
      title: scene?.title ?? key,
      order: scene?.order ?? Number.MAX_SAFE_INTEGER,
      job,
      trace: problem.trace,
    });
    report.causes.set(identity, cause);
    this.#show(report);
  }

  /** A replay must still reach the host fallback if the previous display attempt threw. */
  #show(report: RunFailures): void {
    report.needsDisplay = true;
    this.publish(report);
    report.needsDisplay = false;
  }

  /** Release details immediately while remembering the person's choice for this run. */
  dismiss(report: SceneFailureReport): void {
    const current = this.#open.get(report.id);
    if (!current || current !== report) return;
    this.#open.delete(report.id);
    this.#remember(current.id, 'dismissed');
  }

  /** Release all remaining records with their execution runtime. */
  dispose(): void {
    this.#open.clear();
    this.#choices.clear();
  }

  /** Only retain recent decisions, without keeping the run's scenes or diagnostics alive. */
  #remember(id: string, choice: number | 'dismissed'): void {
    this.#choices.delete(id);
    this.#choices.set(id, choice);
    if (this.#choices.size > 512) {
      const oldest = this.#choices.keys().next().value;
      if (oldest !== undefined) this.#choices.delete(oldest);
    }
  }

  /** Join restored copies by run ID, never by title or by the active workflow. */
  #report(run: WorkflowSceneRun, total: number): RunFailures | null {
    const choice = this.#choices.get(run.id);
    if (choice === 'dismissed') return null;
    let report = this.#open.get(run.id);
    if (!report) {
      report = new RunFailures(run, choice ?? total);
      this.#open.set(run.id, report);
    }
    return report;
  }
}
