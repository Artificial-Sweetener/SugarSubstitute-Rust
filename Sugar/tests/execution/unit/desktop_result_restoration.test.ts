/** @jest-environment node */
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
/** Exercise immutable final import through the actual result and scene owners with no live job resurrection. */
import { jest } from '@jest/globals';
import { desktopSessionFixture } from '../../workflow/support/desktop_session.js';
import { restoreDesktopResults } from '../../../frontend/comfyui/ui/execution/application/WorkflowDesktopResultImport.js';
import { WorkflowDesktopOutputs } from '../../../frontend/comfyui/ui/execution/application/WorkflowDesktopOutputs.js';
import { WorkflowOutputIdentities } from '../../../frontend/comfyui/ui/execution/application/WorkflowOutputIdentities.js';
import { WorkflowSubmissionSnapshots } from '../../../frontend/comfyui/ui/execution/application/WorkflowSubmissionSnapshots.js';
import { WorkflowResultStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js';
import { WorkflowRunRegistry } from '../../../frontend/comfyui/ui/execution/application/WorkflowRunRegistry.js';
import { DesktopSessionCancellation } from '../../../frontend/comfyui/ui/workflow/domain/DesktopSession.js';
import {
  outputSourceId,
  promptId,
  workflowSessionId,
} from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import type {
  DesktopArtifactResult,
  DesktopOutputArtifacts,
} from '../../../frontend/comfyui/ui/execution/domain/DesktopOutputArtifacts.js';
import type { SessionEntry } from '../../../integrations/contracts/SessionProtocol.generated.js';
import type { WorkflowSessionContext } from '../../../frontend/comfyui/ui/execution/domain/WorkflowSession.js';
import { decodeComfyMedia } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyMediaDecoder.js';

/** Admit one portable receipt while allowing actual byte availability to vary per test. */
function fixture(available = true, animated = false) {
  const { checkpoint } = desktopSessionFixture();
  const entry = checkpoint.entries[0];
  if (!entry || !entry.outputs[0]) throw new Error('Missing contract output.');
  let counter = 300;
  const identities = new WorkflowOutputIdentities(
    () => `00000000-0000-4000-8000-${(++counter).toString(16).padStart(12, '0')}`,
  );
  identities.restoreSources(entry.id, entry.sources);
  identities.restoreResults(entry.id, entry.submissions, entry.outputs);
  const submissions = new WorkflowSubmissionSnapshots();
  submissions.restore(entry.id, 0, entry.submissions);
  const artifact = entry.outputs[0];
  const resolved: DesktopArtifactResult = available
    ? {
        available: true,
        receipt: {
          file: artifact.file,
          digest: artifact.digest,
          bytes: artifact.bytes,
          width: artifact.width,
          height: artifact.height,
          media: artifact.media,
          mime: artifact.mime,
          metadataEmbedded: artifact.metadataEmbedded,
          animated,
        },
        url: 'https://host.invalid/retained',
      }
    : { available: false, code: 'changed', message: 'The recorded output changed.' };
  let requests = 0;
  const artifacts: DesktopOutputArtifacts = {
    receipt: async () => {
      requests++;
      return resolved;
    },
    resolve: async () => {
      requests++;
      return resolved;
    },
  };
  const outputs = new WorkflowDesktopOutputs(identities, submissions, artifacts);
  const context: WorkflowSessionContext = {
    sessionId: workflowSessionId('fresh'),
    generation: 4,
    title: 'Restored',
    path: '',
  };
  const binding = {
    entryId: entry.id,
    runtimeSession: context.sessionId,
    generation: context.generation,
    graphRevision: entry.document.graphRevision,
    sourceRevision: entry.sourceRevision,
    navigationRevision: entry.navigationRevision,
  };
  return {
    artifacts,
    checkpoint,
    entry,
    identities,
    submissions,
    outputs,
    context,
    binding,
    requests: () => requests,
  };
}

test('imports exact UUID finals and sparse batch positions with a restore-only publication and no live run', async () => {
  const f = fixture();
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  const events: string[] = [];
  store.subscribe((_id, reason) => events.push(reason));
  const imported = await restoreDesktopResults(
    f.artifacts,
    f.entry,
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  expect(store.restoreSession(f.context, imported)).toBe(true);
  const result = store.read(f.context.sessionId);
  expect(result?.outputs[0]?.items[0]).toMatchObject({
    id: f.entry.outputs[0]?.id,
    batchIndex: 1,
    provenance: { kind: 'desktop-session', sessionId: f.context.sessionId, generation: 4 },
    presentationUrl: 'https://host.invalid/retained',
  });
  expect(result?.outputs[0]?.batchCount).toBe(2);
  expect(result?.runStatus).toBe('idle');
  expect(result?.preview).toBeNull();
  expect(result?.scenes?.running).toBeNull();
  expect(events).toEqual(['restore']);
  const runs = new WorkflowRunRegistry();
  runs.restoreOrder(f.context.sessionId, imported.submittedOrder, imported.presentedRunOrder);
  expect(runs.outstanding()).toEqual([]);
  expect(runs.reserve({ session: f.context, sources: [] }).order).toBe(imported.submittedOrder + 1);
  const captured = await f.outputs.prepare(
    f.binding,
    f.checkpoint.scope.backend,
    result!,
    [],
  )(new DesktopSessionCancellation());
  expect(captured).toEqual(f.entry.outputs);
  expect(f.requests()).toBe(1);
});

test('unavailable and changed artifacts retain exact membership and survive recapture without a fabricated replacement receipt', async () => {
  const f = fixture(false);
  const imported = await restoreDesktopResults(
    f.artifacts,
    f.entry,
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  const item = imported.outputs[0]?.items[0];
  expect(item).toMatchObject({
    id: f.entry.outputs[0]?.id,
    mediaKind: 'unsupported',
    unavailable: { code: 'changed' },
  });
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  store.restoreSession(f.context, imported);
  expect(
    await f.outputs.prepare(
      f.binding,
      f.checkpoint.scope.backend,
      store.read(f.context.sessionId)!,
      [],
    )(new DesktopSessionCancellation()),
  ).toEqual(f.entry.outputs);
  expect(f.requests()).toBe(1);
});

test('animation classification follows verified probe facts and does not enter the persisted closed output schema', async () => {
  const f = fixture(true, true);
  const entry: SessionEntry = {
    ...f.entry,
    outputs: f.entry.outputs.map((output) => ({
      ...output,
      mime: 'image/webp',
      file: { ...output.file, filename: 'misleading.png' },
    })),
  };
  const imported = await restoreDesktopResults(
    f.artifacts,
    entry,
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  expect(imported.outputs[0]?.items[0]?.mediaKind).toBe('animated');
  expect(imported.outputs[0]?.items[0]?.artifact?.output).not.toHaveProperty('animated');
});

test('a restored scene follows its own submission order even if inventory and file order differ', async () => {
  const f = fixture();
  const finished = f.entry.submissions[0]!;
  const output = f.entry.outputs[0]!;
  const upscale = f.entry.sources.find((source) => source.id === output.sourceId)!;
  const base = {
    ...upscale,
    id: '00000000-0000-4000-8000-000000000967',
    nodeId: 'base',
    executionPath: 'base',
  };
  const imported = await restoreDesktopResults(
    f.artifacts,
    {
      ...f.entry,
      sources: [upscale, base],
      submissions: [{ ...finished, sources: [base, upscale] }],
      outputs: [
        output,
        { ...output, id: '00000000-0000-4000-8000-000000000968', sourceId: base.id },
      ],
    },
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  const restored = imported.scenes?.scenes[0]?.outputs;
  expect(restored?.map((item) => item.source.executionPath)).toEqual([
    base.executionPath,
    upscale.executionPath,
  ]);
  expect(restored?.map((item) => item.items[0]?.provenance.sourceOrder)).toEqual([0, 1]);
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  expect(store.restoreSession(f.context, imported)).toBe(true);
  const job = imported.jobs[0]!;
  // The compiled graph has more execution paths than the checkpoint's compact source list.
  const sources = job.submission.sources.map((source, order) => ({
    ...source,
    order: order * 4 + 7,
    cubeImage: true as const,
  }));
  const runs = new WorkflowRunRegistry();
  runs.accept(job.submission, job.promptId);
  runs.attribute(job.promptId, [
    sources[1]!,
    { ...sources[0]!, executionPath: 'base:sample', transientOnly: true },
    sources[0]!,
  ]);
  const resumed = runs.setStatus(job.promptId, 'running')!;
  store.updateRun(resumed);
  const media = decodeComfyMedia({ images: [{ filename: 'revised-base.png' }] })!;
  const source = resumed.sources.find((value) => value.executionPath === 'base')!;
  expect(store.retain({ run: resumed, source, ...media, merge: false, delivery: 'history' })).toBe(
    true,
  );
  store.updateRun(runs.setStatus(job.promptId, 'complete')!);
  const delivered = store.read(f.context.sessionId)?.scenes?.scenes[0]?.outputs;
  expect(delivered?.map((result) => result.items[0]?.file.filename)).toEqual([
    'revised-base.png',
    output.file.filename,
  ]);
  expect(resumed.sources.map((value) => value.order)).toEqual([1, 0, 0]);
  expect(store.read(f.context.sessionId)?.scenes?.scenes[0]?.emptyReason).toBe('missing');
  expect(store.read(f.context.sessionId)?.scenes?.scenes[0]?.outputs).toHaveLength(2);
});

/** Restore a two-stage submission, keeping only the base and one more queued scene. */
async function restoreBase(edited: boolean) {
  const f = fixture();
  const submitted = f.entry.submissions[0]!;
  const base = f.entry.sources.find((source) => source.id === f.entry.outputs[0]!.sourceId)!;
  const upscale = {
    ...base,
    id: '00000000-0000-4000-8000-000000000965',
    nodeId: 'upscale',
    executionPath: 'upscale',
  };
  const inventory = [base, upscale].map((source, order) => ({
    id: outputSourceId(source.nodeId),
    executionPath: source.executionPath,
    label: source.label,
    breadcrumb: [],
    cubeImage: true as const,
    order,
  }));
  const job = { ...submitted, sources: [base, upscale] };
  const later = {
    ...job,
    promptId: 'next-scene',
    runId: '00000000-0000-4000-8000-000000000962',
    runOrder: 2,
    scene: {
      ...submitted.scene!,
      sceneId: '00000000-0000-4000-8000-000000000963',
      order: 1,
      title: 'Next',
    },
  };
  const imported = await restoreDesktopResults(
    f.artifacts,
    {
      ...f.entry,
      document: { ...f.entry.document, graphRevision: submitted.graphRevision + Number(edited) },
      sources: [upscale, base],
      submissions: [job, later],
    },
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    inventory,
  );
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  expect(store.restoreSession(f.context, imported)).toBe(true);
  const group = () => store.read(f.context.sessionId)?.scenes;
  return { store, group, jobs: imported.jobs };
}

test('an edited workflow cannot add an image requirement to an older checkpoint', async () => {
  const { group, jobs } = await restoreBase(true);
  expect(group()?.scenes[0]?.emptyReason).toBe('missing');
  expect(jobs[0]?.submission.sources.some((source) => source.cubeImage)).toBe(false);
});

test('a saved base without the expected upscale stays incomplete until that exact image arrives', async () => {
  const { store, group, jobs } = await restoreBase(false);
  const scene = () => group()?.scenes[0];
  expect(scene()?.emptyReason).toBe('incomplete');
  expect(scene()?.outputs).toHaveLength(1);
  const job = jobs[0]!;
  const run = { ...job.submission, promptId: job.promptId, status: 'running' as const };
  store.updateRun(run);
  expect(scene()?.emptyReason).toBe('pending');
  store.updateRun({ ...run, status: 'complete' });
  expect(scene()?.emptyReason).toBe('incomplete');
  const next = jobs[1]!;
  store.updateRun({ ...next.submission, promptId: next.promptId, status: 'running' });
  expect(group()?.running).toBe(next.submission.scene?.key);
  expect(scene()?.emptyReason).toBe('incomplete');
  const source = run.sources[1]!;
  const media = decodeComfyMedia({ images: [{ filename: 'upscaled.png' }] })!;
  expect(store.retain({ run, source, ...media, merge: false, delivery: 'history' })).toBe(true);
  expect(scene()?.emptyReason).toBe('missing');
  expect(scene()?.outputs[1]?.items[0]?.file.filename).toBe('upscaled.png');
  expect(group()?.running).toBe(next.submission.scene?.key);
});

test('a scene batch that made no image yet leaves the display to the finals before it', async () => {
  const f = fixture();
  const finished = f.entry.submissions[0];
  if (!finished?.scene) throw new Error('Missing accepted scene.');
  const scene = finished.scene;
  const waiting = [0, 1].map((order) => ({
    ...finished,
    promptId: `waiting-${order}`,
    runId: `00000000-0000-4000-8000-0000000009${order}0`,
    runOrder: order + 2,
    scene: { ...scene, groupId: 'next', sceneId: `next-${order}`, order, title: `Next ${order}` },
  }));
  const imported = await restoreDesktopResults(
    f.artifacts,
    { ...f.entry, submissions: [finished, ...waiting] },
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  expect(imported.scenes?.id).toBe(scene.groupId);
  expect(imported.scenes?.scenes[0]?.outputs[0]?.items[0]?.file.filename).toBe('final.png');
  expect([imported.presentedRunOrder, imported.submittedOrder]).toEqual([1, 3]);
  expect(imported.jobs.map((job) => [job.promptId, job.delivered])).toEqual([
    [promptId(finished.promptId), true],
    [promptId('waiting-0'), false],
    [promptId('waiting-1'), false],
  ]);
  expect(imported.jobs[2]?.submission).toMatchObject({
    order: 3,
    session: f.context,
    sources: [{ id: outputSourceId('7'), executionPath: 'cube/7' }],
    scene: {
      key: 'next-1',
      run: { id: 'next', scenes: [{ key: 'next-0' }, { key: 'next-1' }] },
    },
  });
});

test('only the newest job with a final is asked about again among those that delivered', async () => {
  const f = fixture();
  const [submission, output] = [f.entry.submissions[0]!, f.entry.outputs[0]!];
  const later = { ...submission, promptId: 'later', runOrder: 2 };
  const imported = await restoreDesktopResults(
    f.artifacts,
    {
      ...f.entry,
      submissions: [submission, later],
      outputs: [
        output,
        { ...output, id: '00000000-0000-4000-8000-000000000999', promptId: 'later', runOrder: 2 },
      ],
    },
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  expect(imported.jobs.map((job) => [job.promptId, job.delivered])).toEqual([
    [promptId('later'), true],
  ]);
});

test('a newer real run keeps its finals and blocks a delayed restored import', async () => {
  const f = fixture();
  const imported = await restoreDesktopResults(
    f.artifacts,
    f.entry,
    f.binding,
    f.context,
    f.checkpoint.id,
    new DesktopSessionCancellation(),
    [],
  );
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  const source = {
    id: outputSourceId('7'),
    executionPath: '7',
    label: 'Genuine',
    breadcrumb: [],
    order: 0,
  };
  const run = {
    session: f.context,
    promptId: promptId('live'),
    order: 9,
    status: 'running' as const,
    sources: [source],
  };
  store.updateRun(run);
  const media = decodeComfyMedia({ images: [{ filename: 'live.png' }] });
  if (!media) throw new Error('Missing media.');
  store.retain({ run, source, ...media, merge: false, delivery: 'live' });
  expect(store.restoreSession(f.context, imported)).toBe(false);
  expect(store.read(f.context.sessionId)?.outputs[0]?.items[0]?.file.filename).toBe('live.png');
});

/** Deliver one live final of the accepted prompt, as a run does. */
function liveFinal(f: ReturnType<typeof fixture>): WorkflowResultStore {
  const accepted = f.entry.submissions[0];
  const recorded = accepted?.sources[0];
  if (!accepted || !recorded) throw new Error('The fixture needs a frozen prompt source.');
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  const source = {
    id: outputSourceId(recorded.nodeId),
    executionPath: recorded.executionPath,
    label: 'Final',
    breadcrumb: [],
    order: 0,
  };
  const run = {
    session: f.context,
    promptId: promptId(accepted.promptId),
    order: accepted.runOrder,
    status: 'running' as const,
    sources: [source],
  };
  const media = decodeComfyMedia({ images: [{ filename: 'final.png' }] });
  if (!media) throw new Error('Missing media.');
  store.retain({ run, source, ...media, merge: false, delivery: 'live' });
  return store;
}

test.each([
  ['refused', async () => ({ available: false, code: 'missing', message: 'Gone.' }) as const],
  [
    'unanswered',
    async () => {
      throw new TypeError('Failed to fetch');
    },
  ],
])(
  'a final whose receipt is %s is left out of this capture and taken into a later one',
  async (_, answer) => {
    const f = fixture();
    const store = liveFinal(f);
    const receipt = f.artifacts.receipt;
    f.artifacts.receipt = answer;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const capture = () =>
      f.outputs.prepare(
        f.binding,
        f.checkpoint.scope.backend,
        store.read(f.context.sessionId)!,
        [],
      )(new DesktopSessionCancellation());
    expect(await capture()).toEqual([]);
    expect(await capture()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(store.read(f.context.sessionId)?.outputs[0]?.items[0]?.file.filename).toBe('final.png');
    f.artifacts.receipt = receipt;
    expect(await capture()).toHaveLength(1);
  },
);

test('a final in the last durable checkpoint stays recorded without asking ComfyUI again', async () => {
  const f = fixture();
  const store = liveFinal(f);
  const result = store.read(f.context.sessionId)!;
  const durable = await f.outputs.prepare(
    f.binding,
    f.checkpoint.scope.backend,
    result,
    [],
  )(new DesktopSessionCancellation());
  expect(durable).toHaveLength(1);
  expect(f.requests()).toBe(1);
  f.artifacts.receipt = async () => {
    throw new Error('A recorded final was asked for again.');
  };
  expect(
    await f.outputs.prepare(
      f.binding,
      f.checkpoint.scope.backend,
      result,
      durable,
    )(new DesktopSessionCancellation()),
  ).toEqual(durable);
});

test('a capture cancelled while a receipt is awaited ends as cancelled, not without its final', async () => {
  const f = fixture();
  const cancellation = new DesktopSessionCancellation();
  f.artifacts.receipt = async () => {
    cancellation.cancel();
    throw new DOMException('Aborted', 'AbortError');
  };
  await expect(
    f.outputs.prepare(
      f.binding,
      f.checkpoint.scope.backend,
      liveFinal(f).read(f.context.sessionId)!,
      [],
    )(cancellation),
  ).rejects.toMatchObject({ code: 'cancelled' });
});

test('a failed replacement group keeps the prior visible final tied to its accepted scene', async () => {
  const f = fixture();
  const accepted = f.entry.submissions[0];
  if (!accepted?.scene || !accepted.sources[0]) throw new Error('Missing accepted scene.');
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  const source = {
    id: outputSourceId(accepted.sources[0].nodeId),
    executionPath: accepted.sources[0].executionPath,
    label: 'Final',
    breadcrumb: [],
    order: 0,
  };
  const scenes = [
    { key: 'first', order: 0, title: accepted.scene.title },
    { key: 'second', order: 1, title: 'Second' },
  ];
  const run = {
    session: f.context,
    promptId: promptId(accepted.promptId),
    order: accepted.runOrder,
    status: 'running' as const,
    sources: [source],
    scene: { key: 'first', run: { id: 'original', scenes } },
  };
  store.updateRun(run);
  const media = decodeComfyMedia({ images: [{ filename: 'final.png' }] });
  if (!media) throw new Error('Missing media.');
  store.retain({ run, source, ...media, merge: false, delivery: 'live' });
  store.updateRun({ ...run, status: 'complete' });
  const replacement = {
    ...run,
    promptId: promptId('replacement'),
    order: run.order + 1,
    scene: { key: 'first', run: { id: 'replacement', scenes } },
  };
  store.updateRun(replacement);
  store.updateRun({ ...replacement, status: 'error' });
  const result = store.read(f.context.sessionId)!;
  expect(result.scenes?.id).toBe('replacement');
  f.outputs.retain(f.binding, result, new Set());
  const outputs = await f.outputs.prepare(
    f.binding,
    f.checkpoint.scope.backend,
    result,
    [],
  )(new DesktopSessionCancellation());
  expect(outputs).toMatchObject([{ promptId: accepted.promptId, scene: accepted.scene }]);
});

test('a long batch keeps its accepted source and run throughout delayed receipt delivery', async () => {
  const f = fixture();
  const frozen = f.entry.submissions[0];
  if (!frozen?.sources[0]) throw new Error('The fixture needs a frozen prompt source.');
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  const source = {
    id: outputSourceId(frozen.sources[0].nodeId),
    executionPath: frozen.sources[0].executionPath,
    label: 'Long batch',
    breadcrumb: [],
    order: 0,
  };
  const run = {
    session: f.context,
    promptId: promptId(frozen.promptId),
    order: frozen.runOrder,
    status: 'running' as const,
    sources: [source],
  };
  const images = Array.from({ length: 100 }, (_, index) => ({
    filename: `final-${String(index)}.png`,
  }));
  const media = decodeComfyMedia({ images });
  if (!media) throw new Error('Missing media.');
  store.retain({ run, source, ...media, merge: false, delivery: 'live' });
  const outputs = new WorkflowDesktopOutputs(f.identities, f.submissions, {
    ...f.artifacts,
    receipt: async (file, cancellation) => {
      const receipt = await f.artifacts.receipt(file, cancellation);
      if (f.requests() === 50) {
        // A later run retires the live association before this byte transfer is complete.
        f.submissions.retain(f.binding.entryId, new Set());
        f.identities.retainMembership(
          f.binding.entryId,
          new Set(),
          new Set(),
          new Set(),
          new Set(),
        );
      }
      return receipt.available
        ? {
            ...receipt,
            receipt: {
              ...receipt.receipt,
              file: { ...receipt.receipt.file, filename: file.filename },
            },
          }
        : receipt;
    },
  });
  const captured = await outputs.prepare(
    f.binding,
    f.checkpoint.scope.backend,
    store.read(f.context.sessionId)!,
    [],
  )(new DesktopSessionCancellation());
  expect(captured.map((item) => item.file.filename)).toEqual(images.map((item) => item.filename));
  expect(new Set(captured.map((item) => item.id)).size).toBe(images.length);
  expect(new Set(captured.map((item) => item.sourceId))).toEqual(new Set([frozen.sources[0].id]));
  expect(new Set(captured.map((item) => item.runId))).toEqual(new Set([frozen.runId]));
});

test('workflow snapshot source identity retains its observed graph revision and literal label after a reused node changes', async () => {
  const f = fixture();
  const store = new WorkflowResultStore();
  store.synchronize([f.context]);
  const source = {
    id: outputSourceId('7'),
    executionPath: 'cube/7',
    label: 'Original snapshot label',
    breadcrumb: [],
    order: 0,
  };
  const media = decodeComfyMedia({ images: [{ filename: 'snapshot.png' }] });
  if (!media) throw new Error('Missing snapshot media.');
  store.restore(f.context, source, media.payload, 'host-snapshot');
  const result = store.read(f.context.sessionId);
  if (!result) throw new Error('Missing snapshot result.');
  const original = { ...f.binding, graphRevision: 7 };
  f.outputs.retain(original, result, new Set());
  const expected = f.identities
    .inventory(original.entryId)
    .find((source) => source.graphRevision === 7);
  const edited = { ...original, graphRevision: 8 };
  f.identities.sources(edited, [{ ...source, label: 'Reused node title' }]);
  f.outputs.retain(edited, result, new Set());
  const captured = await f.outputs.prepare(
    edited,
    f.checkpoint.scope.backend,
    result,
    [],
  )(new DesktopSessionCancellation());
  expect(captured[0]?.sourceId).toBe(expected?.id);
  expect(
    f.identities.inventory(edited.entryId).find((source) => source.id === captured[0]?.sourceId),
  ).toMatchObject({ graphRevision: 7, label: 'Original snapshot label' });
});

test.each([false, true])(
  'live and restored retention agree after reordered finals (reverse records: %s)',
  async (reverse) => {
    const f = fixture();
    const artifact = f.entry.outputs[0]!;
    const recordedSource = f.entry.sources.find((source) => source.id === artifact.sourceId)!;
    const source = {
      id: outputSourceId(recordedSource.nodeId),
      executionPath: recordedSource.executionPath,
      label: recordedSource.label,
      breadcrumb: [],
      order: 0,
    };
    const scene = { groupId: 'scenes', sceneId: 'dawn', order: 0, count: 1, title: 'Dawn' };
    const live = new WorkflowResultStore();
    live.synchronize([f.context]);
    const old = {
      session: f.context,
      promptId: promptId('scene-old'),
      order: 1,
      status: 'running' as const,
      sources: [source],
      scene: {
        key: scene.sceneId,
        run: { id: scene.groupId, scenes: [{ key: scene.sceneId, order: 0, title: scene.title }] },
      },
    };
    const newer = {
      session: f.context,
      promptId: promptId('ordinary-new'),
      order: 2,
      status: 'running' as const,
      sources: [source],
    };
    const image = (run: typeof newer, filename: string) => ({
      run,
      source,
      ...decodeComfyMedia({ images: [{ filename, type: 'output' }] })!,
      merge: false,
      delivery: filename,
    });
    live.updateRun(old);
    expect(live.retain(image(old, 'scene.png'))).toBe(true);
    live.updateRun(newer);
    expect(live.read(f.context.sessionId)?.scenes?.id).toBe(scene.groupId);
    expect(live.retain(image(newer, 'ordinary.png'))).toBe(true);
    expect(live.retain(image(old, 'older-late.png'))).toBe(false);

    const outputs = [
      {
        ...artifact,
        batchIndex: 0,
        promptId: old.promptId,
        runOrder: old.order,
        scene,
        file: { ...artifact.file, filename: 'scene.png' },
      },
      {
        ...artifact,
        batchIndex: 0,
        id: '00000000-0000-4000-8000-000000000123',
        runId: '00000000-0000-4000-8000-000000000124',
        promptId: newer.promptId,
        runOrder: newer.order,
        scene: null,
        file: { ...artifact.file, filename: 'ordinary.png' },
      },
    ];
    if (reverse) outputs.reverse();
    const imported = await restoreDesktopResults(
      {
        ...f.artifacts,
        async resolve(output, binding, cancellation) {
          const result = await f.artifacts.resolve(output, binding, cancellation);
          return result.available
            ? { ...result, receipt: { ...result.receipt, file: output.file } }
            : result;
        },
      },
      { ...f.entry, outputs, submissions: [] },
      f.binding,
      f.context,
      f.checkpoint.id,
      new DesktopSessionCancellation(),
      [],
    );
    const restored = new WorkflowResultStore();
    restored.synchronize([f.context]);
    expect(restored.restoreSession(f.context, imported)).toBe(true);
    const presented = (store: WorkflowResultStore) => {
      const result = store.read(f.context.sessionId)!;
      return {
        files: result.outputs.flatMap((output) =>
          output.items.map((item) => [item.batchIndex, item.file.filename]),
        ),
        scenes: result.scenes,
      };
    };
    expect(presented(live)).toEqual({ files: [[0, 'ordinary.png']], scenes: null });
    expect(presented(restored)).toEqual(presented(live));
  },
);
