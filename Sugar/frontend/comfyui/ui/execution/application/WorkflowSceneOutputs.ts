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
import type { OutputSourceId, PromptId } from '../domain/ExecutionIdentity.js';
import type { WorkflowPreview } from '../domain/WorkflowPreview.js';
import type { WorkflowRun } from '../domain/WorkflowRun.js';
import type { WorkflowSceneMember, WorkflowSceneRun } from '../domain/WorkflowScene.js';
import type { WorkflowSessionContext } from '../domain/WorkflowSession.js';
import type { WorkflowSubmissionRefusal } from '../domain/WorkflowSubmission.js';
import {
  restoredWorkflowOutput,
  type RetainedWorkflowOutput,
  type RestoredWorkflowResults,
} from './WorkflowResultRestoration.js';
import type { WorkflowSceneResult, WorkflowSceneResults } from '../domain/WorkflowResultSession.js';
import type { WorkflowRunTimeline } from './WorkflowRunTimeline.js';

/** Numeric positions refer to the submitted sources, never to arrival times or the edited graph. */
interface SceneProgress {
  readonly prompt: PromptId;
  readonly order: number;
  readonly expected: OutputSourceId | null;
  preview: number;
  final: number;
  complete: boolean;
}

interface SceneOutputs {
  readonly run: WorkflowSceneRun;
  readonly outputs: Map<string, Map<OutputSourceId, RetainedWorkflowOutput>>;
  readonly progress: Map<string, SceneProgress>;
  running: string | null;
  order: number;
}

/** What became of a scene that was submitted: on its way, a job, or ended without an image. */
type SceneSubmission = 'sending' | 'accepted' | WorkflowSubmissionRefusal;

/** A recovered job may already own its exact image under the checkpoint's source ordinal. */
function hasSceneImage(retained: RetainedWorkflowOutput | undefined, prompt: PromptId): boolean {
  return !!retained?.output.items.some(
    (item) => item.file.type !== 'input' && item.provenance.promptId === prompt,
  );
}

/** Preserve accepted-scene handoff while a newer ordinary run still awaits its first final. */
export class WorkflowSceneOutputs {
  #scenes: SceneOutputs | null = null;
  /** The scenes each scene run submitted, oldest run first; a run can submit fewer than it names. */
  readonly #submitted = new Map<string, Map<string, SceneSubmission>>();

  /** Count a scene as on its way from the press that submitted it. */
  submitted(member: WorkflowSceneMember): void {
    const scenes = this.#submitted.get(member.run.id) ?? new Map<string, SceneSubmission>();
    scenes.set(member.key, 'sending');
    this.#submitted.set(member.run.id, scenes);
  }

  /** Remember why a submitted scene became no job. */
  refused(member: WorkflowSceneMember, reason: WorkflowSubmissionRefusal): void {
    this.#submitted.get(member.run.id)?.set(member.key, reason);
  }

  /** Follow only a current accepted scene run; a pending ordinary run retains existing scene pixels. */
  follow(run: WorkflowRun, frontier: number): void {
    const member = run.scene;
    if (!member) return;
    if (run.order < Math.max(frontier, this.#scenes?.order ?? 0)) {
      if (this.owns(member)) this.#track(run, member.key);
      return;
    }
    if (this.#scenes?.run.id !== member.run.id) {
      this.#forgetBefore(member.run.id);
      this.#scenes = {
        run: member.run,
        outputs: new Map(),
        progress: new Map(),
        running: member.key,
        order: run.order,
      };
    } else {
      this.#scenes.running = member.key;
      this.#scenes.order = run.order;
    }
    this.#track(run, member.key);
  }

  /** Index the expected last image once per prompt, including cached runs without previews. */
  #track(run: WorkflowRun, key: string): void {
    const group = this.#scenes;
    if (!group) return;
    let progress = group.progress.get(key);
    if (!progress || run.order > progress.order) {
      const saved = group.outputs.get(key);
      let expected = null;
      let final = -1;
      for (const source of run.sources) {
        if (source.cubeImage && (!expected || source.order > expected.order)) expected = source;
        if (saved && hasSceneImage(saved.get(source.id), run.promptId))
          final = Math.max(final, source.order);
      }
      progress = {
        prompt: run.promptId,
        order: run.order,
        expected: expected?.id ?? null,
        preview: -1,
        final,
        complete: false,
      };
      group.progress.set(key, progress);
    }
    if (progress.prompt === run.promptId && run.status === 'complete') progress.complete = true;
  }

  /** A newer packet from an earlier Cube cannot reopen a stage, even after preview eviction. */
  admitPreview(preview: WorkflowPreview): boolean {
    const scene = preview.scene;
    if (!scene) return true;
    const group = this.#scenes;
    if (group?.run.id !== scene.runId || group.running !== scene.key) return false;
    const stage = group.progress.get(scene.key);
    if (
      !stage ||
      stage.prompt !== preview.promptId ||
      stage.order !== preview.runOrder ||
      scene.sourceOrder < stage.preview ||
      scene.sourceOrder <= stage.final
    )
      return false;
    stage.preview = scene.sourceOrder;
    return true;
  }

  /**
   * Remember how a scene's job stands, also for a group still waiting for its turn on the display.
   *
   * A group submitted before this page was loaded is first heard of here: each of its scenes had
   * a job.
   */
  observeStatus({ scene, status }: WorkflowRun): void {
    if (!scene) return;
    const scenes =
      this.#submitted.get(scene.run.id) ??
      new Map<string, SceneSubmission>(scene.run.scenes.map(({ key }) => [key, 'accepted']));
    scenes.set(
      scene.key,
      status === 'error' ? 'failed' : status === 'cancelled' ? 'cancelled' : 'accepted',
    );
    this.#submitted.set(scene.run.id, scenes);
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
        const stage = this.#scenes.progress.get(run.scene.key);
        if (stage?.prompt === run.promptId && hasSceneImage(retained, run.promptId))
          stage.final = Math.max(stage.final, retained.output.provenance.sourceOrder);
      }
    } else if (run && this.#scenes && ordinaryFinalRetiresScenes(this.#scenes.order, run.order))
      this.#scenes = null;
  }

  /** Import already validated scene membership without marking any scene as executing or replaying a job. */
  restore(context: WorkflowSessionContext, imported: RestoredWorkflowResults): void {
    const snapshot = imported.scenes;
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
          running: null,
          progress: new Map(
            [...imported.partialScenes].map(([key, stage]) => [
              key,
              { ...stage, preview: -1, complete: true },
            ]),
          ),
          order: imported.presentedRunOrder,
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
          : this.#withoutImage(scenes.run.id, scene.key),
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

  /** Explain a scene no job is working on. Restored runs name only scenes that had one. */
  #withoutImage(run: string, scene: string): WorkflowSceneResult['emptyReason'] {
    const submitted = this.#submitted.get(run);
    const submission = submitted ? submitted.get(scene) : 'accepted';
    if (!submission) return 'unqueued';
    if (submission === 'sending') return 'pending';
    if (submission !== 'accepted') return submission;
    const stage = this.#scenes?.progress.get(scene);
    if (stage?.complete) {
      if (stage.final < stage.preview) return 'incomplete';
      if (
        stage.expected &&
        !hasSceneImage(this.#scenes?.outputs.get(scene)?.get(stage.expected), stage.prompt)
      )
        return 'incomplete';
    }
    return 'missing';
  }

  /** Release the runs submitted before the one that takes the display over. */
  #forgetBefore(run: string): void {
    if (!this.#submitted.has(run)) return;
    for (const id of this.#submitted.keys()) {
      if (id === run) return;
      this.#submitted.delete(id);
    }
  }
}

/** A newer ordinary final hands over the display; an accepted ordinary job keeps the scene group. */
export function ordinaryFinalRetiresScenes(
  sceneOrder: number,
  ordinaryFinalOrder: number,
): boolean {
  return sceneOrder < ordinaryFinalOrder;
}
