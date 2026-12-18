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
/** Own the current scene run and its latest output per source independently of live job routing. */
import type { OutputSourceId } from '../domain/ExecutionIdentity.js';
import type { WorkflowRun } from '../domain/WorkflowRun.js';
import type { WorkflowSceneMember, WorkflowSceneRun } from '../domain/WorkflowScene.js';
import type { WorkflowSessionContext } from '../domain/WorkflowSession.js';
import {
  restoredWorkflowOutput,
  type RetainedWorkflowOutput,
} from './WorkflowResultRestoration.js';
import type { WorkflowSceneResults } from '../domain/WorkflowResultSession.js';
import type { WorkflowRunTimeline } from './WorkflowRunTimeline.js';

interface SceneOutputs {
  readonly run: WorkflowSceneRun;
  readonly outputs: Map<string, Map<OutputSourceId, RetainedWorkflowOutput>>;
  readonly failures: Map<string, 'failed' | 'cancelled'>;
  running: string | null;
  order: number;
}

/** Preserve accepted-scene handoff while a newer ordinary run still awaits its first final. */
export class WorkflowSceneOutputs {
  #scenes: SceneOutputs | null = null;

  /** Follow only a current accepted scene run; a pending ordinary run retains existing scene pixels. */
  follow(run: WorkflowRun, frontier: number): void {
    const member = run.scene;
    if (!member || run.order < Math.max(frontier, this.#scenes?.order ?? 0)) return;
    if (this.#scenes?.run.id !== member.run.id)
      this.#scenes = {
        run: member.run,
        outputs: new Map(),
        failures: new Map(),
        running: member.key,
        order: run.order,
      };
    else {
      this.#scenes.running = member.key;
      this.#scenes.order = run.order;
    }
  }

  /** Remember the outcome only for the displayed group, including jobs removed while queued. */
  observeStatus(run: WorkflowRun): void {
    const scenes = this.#scenes;
    if (!scenes || run.scene?.run.id !== scenes.run.id) return;
    const key = run.scene.key;
    if (run.status === 'error') scenes.failures.set(key, 'failed');
    else if (run.status === 'cancelled') scenes.failures.set(key, 'cancelled');
    else if (run.status !== 'queued') scenes.failures.delete(key);
  }

  /** Late deliveries can still fill a slot until a different group takes over. */
  owns(member: WorkflowSceneMember): boolean {
    return this.#scenes?.run.id === member.run.id;
  }

  /** Read the exact slot for duplicate detection, incremental updates and history revisions. */
  read(member: WorkflowSceneMember, source: OutputSourceId): RetainedWorkflowOutput | undefined {
    return this.owns(member) ? this.#scenes?.outputs.get(member.key)?.get(source) : undefined;
  }

  /** Retain the admitted scene output, retiring its group only on an ordinary final handoff. */
  retain(run: WorkflowRun | null, retained: RetainedWorkflowOutput, frontier: number): void {
    if (run?.scene) {
      this.follow(run, frontier);
      if (this.#scenes?.run.id === run.scene.run.id) {
        const outputs = this.#scenes.outputs.get(run.scene.key) ?? new Map();
        outputs.set(retained.output.source.id, retained);
        this.#scenes.outputs.set(run.scene.key, outputs);
      }
    } else if (run && this.#scenes && ordinaryFinalRetiresScenes(this.#scenes.order, run.order))
      this.#scenes = null;
  }

  /** Import already validated scene membership without marking any scene as executing or replaying a job. */
  restore(
    context: WorkflowSessionContext,
    snapshot: WorkflowSceneResults | null,
    frontier: number,
  ): void {
    this.#scenes = snapshot
      ? {
          run: Object.freeze({
            id: snapshot.id,
            scenes: Object.freeze(
              snapshot.scenes.map(({ key, title, order }) => Object.freeze({ key, title, order })),
            ),
          }),
          outputs: new Map(
            snapshot.scenes.map((scene) => [
              scene.key,
              new Map(
                scene.outputs.map((output) => [
                  output.source.id,
                  restoredWorkflowOutput(context, output),
                ]),
              ),
            ]),
          ),
          failures: new Map(),
          running: null,
          order: frontier,
        }
      : null;
  }

  /** Publish authored scene order while preserving reference identity for unchanged subscriptions. */
  snapshot(
    previous: WorkflowSceneResults | null,
    timeline: WorkflowRunTimeline,
  ): WorkflowSceneResults | null {
    const scenes = this.#scenes;
    if (!scenes) return null;
    const pending = timeline.pendingScenes(scenes.run.id);
    const next = scenes.run.scenes.map((scene) =>
      Object.freeze({
        ...scene,
        emptyReason: pending.has(scene.key)
          ? ('pending' as const)
          : (scenes.failures.get(scene.key) ?? ('missing' as const)),
        outputs: Object.freeze(
          [...(scenes.outputs.get(scene.key)?.values() ?? [])]
            .map(({ output }) => output)
            .sort((a, b) => a.source.order - b.source.order),
        ),
      }),
    );
    if (
      previous?.id === scenes.run.id &&
      previous.running === scenes.running &&
      previous.scenes.length === next.length &&
      previous.scenes.every((scene, index) => {
        const current = next[index];
        return (
          !!current &&
          scene.key === current.key &&
          scene.emptyReason === current.emptyReason &&
          scene.outputs.length === current.outputs.length &&
          scene.outputs.every((output, at) => output === current.outputs[at])
        );
      })
    )
      return previous;
    return Object.freeze({
      id: scenes.run.id,
      running: scenes.running,
      scenes: Object.freeze(next),
    });
  }
}

/** A newer ordinary final hands over the display; an accepted ordinary job keeps the scene group. */
export function ordinaryFinalRetiresScenes(
  sceneOrder: number,
  ordinaryFinalOrder: number,
): boolean {
  return sceneOrder < ordinaryFinalOrder;
}
