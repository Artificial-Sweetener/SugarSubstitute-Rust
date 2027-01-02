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
/** Resolve portable finals and unfinished jobs into fresh runtime references, without submitting anything. */
import type {
  SessionBinding,
  SessionEntry,
  SessionScene,
  SessionSource,
} from '../../../../../integrations/contracts/SessionProtocol.generated.js';
import type { DesktopOutputArtifacts } from '../domain/DesktopOutputArtifacts.js';
import type { WorkflowSceneResults } from '../domain/WorkflowResultSession.js';
import { admitsWorkflowSourceFinal } from '../domain/WorkflowOutput.js';
import { ordinaryFinalRetiresScenes } from './WorkflowSceneOutputs.js';
import type {
  WorkflowOutputItem,
  WorkflowOutputSet,
  WorkflowOutputSource,
  OutputProvenance,
} from '../domain/WorkflowOutput.js';
import type { WorkflowSessionContext } from '../domain/WorkflowSession.js';
import { desktopOutputResultId, outputSourceId, promptId } from '../domain/ExecutionIdentity.js';
import {
  DesktopSessionRefusal,
  type DesktopSessionCancellation,
} from '../../workflow/domain/DesktopSession.js';
import type { WorkflowSceneRun } from '../domain/WorkflowScene.js';
import type {
  RestoredSceneStage,
  RestoredWorkflowJob,
  RestoredWorkflowResults,
} from './WorkflowResultRestoration.js';

/** Resolve exact artifacts into a fresh generation without following a job or publishing generation events. */
export async function restoreDesktopResults(
  artifacts: DesktopOutputArtifacts,
  entry: SessionEntry,
  binding: SessionBinding,
  context: WorkflowSessionContext,
  checkpointId: string,
  cancellation: DesktopSessionCancellation,
  inventory: readonly WorkflowOutputSource[],
): Promise<RestoredWorkflowResults> {
  const sources = new Map(entry.sources.map((source) => [source.id, source]));
  const images = new Set(inventory.filter((source) => source.cubeImage).map((source) => source.id));
  const publishedImage = (source: SessionSource) =>
    source.graphRevision === entry.document.graphRevision &&
    images.has(outputSourceId(source.nodeId));
  // The inventory can span graph revisions. Each job owns its original ordered sources.
  const submitted = new Map(entry.submissions.map((job) => [job.runId, job.sources]));
  const groups = new Map<
    string,
    { scene: SessionScene | null; source: SessionSource; items: WorkflowOutputItem[] }
  >();
  for (const output of entry.outputs) {
    assertCurrent(cancellation);
    const source = sources.get(output.sourceId);
    if (!source)
      throw new DesktopSessionRefusal('identity-mismatch', 'Recorded final source is unavailable.');
    const resolved = await artifacts.resolve(output, binding, cancellation);
    assertCurrent(cancellation);
    const index = submitted.get(output.runId)?.findIndex((value) => value.id === source.id) ?? -1;
    const provenance: OutputProvenance = Object.freeze({
      kind: 'desktop-session',
      sessionId: context.sessionId,
      generation: context.generation,
      entryId: entry.id,
      snapshotId: checkpointId,
      runId: output.runId,
      promptId: output.promptId === null ? null : promptId(output.promptId),
      sourceId: outputSourceId(source.nodeId),
      executionPath: source.executionPath,
      runOrder: output.runOrder,
      sourceOrder: index >= 0 ? index : entry.sources.indexOf(source),
      revision: 1,
    });
    const item: WorkflowOutputItem = Object.freeze({
      id: desktopOutputResultId(output.id),
      provenance,
      batchIndex: output.batchIndex,
      file: Object.freeze({
        filename: resolved.available ? resolved.receipt.file.filename : output.file.filename,
        subfolder: resolved.available ? resolved.receipt.file.subfolder : output.file.subfolder,
        type: resolved.available ? resolved.receipt.file.storage : output.file.storage,
      }),
      dimensions: Object.freeze({ width: output.width, height: output.height }),
      mediaKind: resolved.available
        ? output.media === 'video'
          ? 'video'
          : resolved.receipt.animated
            ? 'animated'
            : 'image'
        : 'unsupported',
      encodedMime: output.mime,
      artifact: Object.freeze({ output, binding }),
      ...(resolved.available && resolved.url ? { presentationUrl: resolved.url } : {}),
      ...(!resolved.available
        ? { unavailable: Object.freeze({ code: resolved.code, message: resolved.message }) }
        : {}),
    });
    const key = JSON.stringify([
      output.scene?.groupId,
      output.scene?.sceneId,
      output.sourceId,
      output.runId,
    ]);
    const group = groups.get(key) ?? { source, scene: output.scene, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const latest = new Map<string, WorkflowOutputSet>();
  let ordinaryFinalOrder = 0;
  const sceneGroups = new Map<
    string,
    {
      order: number;
      scenes: Map<string, { scene: SessionScene; outputs: Map<string, WorkflowOutputSet> }>;
    }
  >();
  for (const group of groups.values()) {
    const items = Object.freeze(group.items.sort((a, b) => a.batchIndex - b.batchIndex));
    const first = items[0];
    if (!first) continue;
    const output: WorkflowOutputSet = Object.freeze({
      source: Object.freeze({
        id: outputSourceId(group.source.nodeId),
        executionPath: group.source.executionPath,
        label: group.source.label,
        breadcrumb: Object.freeze([]),
        order: first.provenance.sourceOrder,
      }),
      provenance: first.provenance,
      items,
      text: Object.freeze([]),
      batchCount: Math.max(...items.map((item) => item.batchIndex)) + 1,
    });
    keepLatest(latest, output);
    if (group.scene) {
      const scenes = sceneGroups.get(group.scene.groupId) ?? { order: 0, scenes: new Map() };
      scenes.order = Math.max(scenes.order, output.provenance.runOrder);
      const scene = scenes.scenes.get(group.scene.sceneId) ?? {
        scene: group.scene,
        outputs: new Map(),
      };
      keepLatest(scene.outputs, output);
      scenes.scenes.set(group.scene.sceneId, scene);
      sceneGroups.set(group.scene.groupId, scenes);
    } else ordinaryFinalOrder = Math.max(ordinaryFinalOrder, output.provenance.runOrder);
  }
  // Accepted scenes without finals remain authored navigation members.
  for (const { scene } of entry.submissions)
    if (scene) {
      const scenes = sceneGroups.get(scene.groupId) ?? { order: 0, scenes: new Map() };
      if (!scenes.scenes.has(scene.sceneId))
        scenes.scenes.set(scene.sceneId, { scene, outputs: new Map() });
      sceneGroups.set(scene.groupId, scenes);
    }
  // A group takes the display when ComfyUI starts it, which only a final of it proves here.
  const current = [...sceneGroups]
    .filter(([, group]) => group.order > 0)
    .sort((a, b) => b[1].order - a[1].order)[0];
  const scenes: WorkflowSceneResults | null =
    current && !ordinaryFinalRetiresScenes(current[1].order, ordinaryFinalOrder)
      ? Object.freeze({
          id: current[0],
          running: null,
          scenes: Object.freeze(
            [...current[1].scenes]
              .sort((a, b) => a[1].scene.order - b[1].scene.order)
              .map(([key, value]) =>
                Object.freeze({
                  key,
                  title: value.scene.title,
                  order: value.scene.order,
                  emptyReason: 'missing' as const,
                  outputs: Object.freeze(
                    [...value.outputs.values()].sort((a, b) => a.source.order - b.source.order),
                  ),
                }),
              ),
          ),
        })
      : null;
  const presentedRunOrder = Math.max(0, ...entry.outputs.map((output) => output.runOrder));
  return Object.freeze({
    outputs: Object.freeze([...latest.values()].sort((a, b) => a.source.order - b.source.order)),
    scenes,
    partialScenes: partialScenes(entry, scenes, publishedImage),
    submittedOrder: Math.max(
      presentedRunOrder,
      ...entry.submissions.map((submission) => submission.runOrder),
    ),
    presentedRunOrder,
    jobs: unsettledJobs(
      entry,
      context,
      publishedImage,
      new Map(
        [...sceneGroups].map(([id, { scenes }]) => [
          id,
          Object.freeze({
            id,
            scenes: Object.freeze(
              [...scenes]
                .map(([key, { scene }]) =>
                  Object.freeze({ key, title: scene.title, order: scene.order }),
                )
                .sort((a, b) => a.order - b.order),
            ),
          }),
        ]),
      ),
    ),
  });
}

/** A saved intermediate image stays identifiable even after the host has retired its job. */
function partialScenes(
  entry: SessionEntry,
  scenes: WorkflowSceneResults | null,
  publishedImage: (source: SessionSource) => boolean,
): ReadonlyMap<string, RestoredSceneStage> {
  const partial = new Map<string, RestoredSceneStage>();
  if (!scenes) return partial;
  const members = new Map(scenes.scenes.map((scene) => [scene.key, scene]));
  for (const job of entry.submissions) {
    if (job.scene?.groupId !== scenes.id) continue;
    const scene = members.get(job.scene.sceneId);
    if (!scene?.outputs.length) continue;
    const last = job.sources.findLast(publishedImage);
    if (!last) continue;
    const expected = outputSourceId(last.nodeId);
    const prompt = promptId(job.promptId);
    const outputs = scene.outputs.filter((output) => output.provenance.promptId === prompt);
    if (!outputs.length || outputs.some((output) => output.source.id === expected)) continue;
    const final = Math.max(...outputs.map((output) => output.provenance.sourceOrder));
    partial.set(scene.key, { prompt, order: job.runOrder, expected, final });
  }
  return partial;
}

/**
 * Name the jobs a checkpoint does not tell the end of: every one without a final, and the newest
 * one with a final, which may have had more to deliver. ComfyUI runs one job at a time, so every
 * job that delivered before that one is over.
 */
function unsettledJobs(
  entry: SessionEntry,
  session: WorkflowSessionContext,
  publishedImage: (source: SessionSource) => boolean,
  groups: ReadonlyMap<string, WorkflowSceneRun>,
): readonly RestoredWorkflowJob[] {
  const delivered = new Set(entry.outputs.map((output) => output.promptId));
  const newest = entry.submissions
    .filter((submission) => delivered.has(submission.promptId))
    .reduce((order, submission) => Math.max(order, submission.runOrder), 0);
  return Object.freeze(
    entry.submissions
      .filter((submission) => !delivered.has(submission.promptId) || submission.runOrder === newest)
      .sort((a, b) => a.runOrder - b.runOrder)
      .map((submission) => {
        const group = submission.scene ? groups.get(submission.scene.groupId) : undefined;
        return Object.freeze({
          promptId: promptId(submission.promptId),
          delivered: delivered.has(submission.promptId),
          submission: Object.freeze({
            session,
            order: submission.runOrder,
            graphRevision: submission.graphRevision,
            sources: Object.freeze(
              submission.sources.map((source, order) =>
                Object.freeze({
                  id: outputSourceId(source.nodeId),
                  executionPath: source.executionPath,
                  label: source.label,
                  ...(publishedImage(source) ? { cubeImage: true as const } : {}),
                  breadcrumb: Object.freeze([]),
                  order,
                }),
              ),
            ),
            ...(submission.scene && group
              ? { scene: Object.freeze({ run: group, key: submission.scene.sceneId }) }
              : {}),
          }),
        });
      }),
  );
}

/** Retain only the newest final for a source, matching the result owner's live policy. */
function keepLatest(outputs: Map<string, WorkflowOutputSet>, output: WorkflowOutputSet): void {
  const previous = outputs.get(output.source.id);
  if (admitsWorkflowSourceFinal(previous?.provenance.runOrder, output.provenance.runOrder))
    outputs.set(output.source.id, output);
}

/** Retire external work before any new checkpoint or runtime mutation. */
function assertCurrent(cancellation: DesktopSessionCancellation): void {
  if (cancellation.cancelled())
    throw new DesktopSessionRefusal('cancelled', 'Desktop artifact operation was cancelled.');
}
