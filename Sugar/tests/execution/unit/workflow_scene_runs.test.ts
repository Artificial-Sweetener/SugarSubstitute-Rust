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
/** Prove one queued prompt per prompt scene and per-scene results, as Substitute's scene runs. */

import { WorkflowResultStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js';
import { WorkflowSubmissionContexts } from '../../../frontend/comfyui/ui/execution/application/WorkflowSubmissionContexts.js';
import { WorkflowRunRegistry } from '../../../frontend/comfyui/ui/execution/application/WorkflowRunRegistry.js';
import {
  planWorkflowScenes,
  type WorkflowScenePromptField,
} from '../../../frontend/comfyui/ui/execution/application/WorkflowScenePlan.js';
import {
  workflowWithPromptTexts,
  type WorkflowPromptTextIndex,
} from '../../../frontend/comfyui/ui/execution/application/WorkflowPromptTexts.js';
import {
  outputSourceId,
  promptId,
  workflowSessionId,
} from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import type { WorkflowSessionContext } from '../../../frontend/comfyui/ui/execution/domain/WorkflowSession.js';
import type { WorkflowRun } from '../../../frontend/comfyui/ui/execution/domain/WorkflowRun.js';
import type { WorkflowOutputSource } from '../../../frontend/comfyui/ui/execution/domain/WorkflowOutput.js';
import type { WorkflowSceneMember } from '../../../frontend/comfyui/ui/execution/domain/WorkflowScene.js';
import { decodeComfyMedia } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyMediaDecoder.js';

const POSITIVE = 'castle, oil painting\n\n**Morning\nsunrise light\n\n**Night\nmoonlit, stars';
const NEGATIVE = 'blurry\n\n**Night\noverexposed';

/** Describe the positive and negative prompt fields of one Cube as the queued prompt holds them. */
function fields(positive: string | null = POSITIVE): WorkflowScenePromptField[] {
  return [
    { node: '4:6', stack: '4', role: 'positive', source: positive },
    { node: '4:7', stack: '4', role: 'negative', source: NEGATIVE },
  ].map((field) => ({ ...field, input: 'text', undrawn: null }) as WorkflowScenePromptField);
}

/** Build the queued node map for those fields. */
function nodes(positive: unknown = POSITIVE): Record<string, unknown> {
  return {
    '4:6': { class_type: 'CLIPTextEncode', inputs: { text: positive, clip: ['4:1', 1] } },
    '4:7': { class_type: 'CLIPTextEncode', inputs: { text: NEGATIVE, clip: ['4:1', 1] } },
    '4:9': { class_type: 'KSampler', inputs: { seed: 7 } },
  };
}

/** Read one queued node's prompt text. */
function text(prompt: { nodes: Readonly<Record<string, unknown>> }, node: string): unknown {
  return (prompt.nodes[node] as { inputs: { text: unknown } }).inputs.text;
}

test('a prompt with several scenes queues one prompt per scene with its universal text', () => {
  const prompts = planWorkflowScenes(fields(), ['2', '4'], nodes(), 'run-1');
  expect(prompts?.map((prompt) => prompt.member.key)).toEqual(['morning', 'night']);
  expect(prompts?.[0]?.member.run).toEqual({
    id: 'run-1',
    scenes: [
      { key: 'morning', title: 'Morning', order: 0 },
      { key: 'night', title: 'Night', order: 1 },
    ],
  });
  expect(prompts?.map((prompt) => text(prompt, '4:6'))).toEqual([
    'castle, oil painting\n\nsunrise light',
    'castle, oil painting\n\nmoonlit, stars',
  ]);
  expect(prompts?.map((prompt) => text(prompt, '4:7'))).toEqual([
    'blurry',
    'blurry\n\noverexposed',
  ]);
  expect(prompts?.[1]?.nodes['4:9']).toEqual({ class_type: 'KSampler', inputs: { seed: 7 } });
  expect(
    planWorkflowScenes(fields(), ['4'], nodes(), 'run-2', 'night')?.map((p) => p.member.key),
  ).toEqual(['night']);
});

test('one scene or none queues unchanged; linked fields keep their link', () => {
  expect(planWorkflowScenes(fields('castle\n\n**Only\nalone'), ['4'], nodes(), 'r')).toBeNull();
  expect(planWorkflowScenes(fields('castle'), ['4'], nodes(), 'r')).toBeNull();
  const linked = planWorkflowScenes(
    [fields()[0]!, { ...fields()[1]!, source: null }],
    ['4'],
    { ...nodes(), '4:7': { class_type: 'CLIPTextEncode', inputs: { text: ['3', 0] } } },
    'r',
  );
  expect(linked?.map((prompt) => text(prompt, '4:7'))).toEqual([
    ['3', 0],
    ['3', 0],
  ]);
});

test('unmatched blocks are reported and never replace valid universal or negative text', () => {
  const orphan = [fields()[0]!, { ...fields()[1]!, source: 'blurry\n\n**Dusk\nhaze' }];
  const issues: string[] = [];
  const scenes = planWorkflowScenes(orphan, ['4'], nodes(), 'r', null, (message) =>
    issues.push(message),
  );
  expect(issues).toEqual([expect.stringMatching(/dusk/i)]);
  expect(scenes?.map((p) => text(p, '4:7'))).toEqual(['blurry', 'blurry']);
  expect(() => planWorkflowScenes(orphan, ['4'], nodes(), 'r', 'dusk')).toThrow(/scene/);
});

test('the first Cube with one eligible positive prompt orders scenes for otherwise ambiguous Cubes', () => {
  const reversed = 'shared\n**Night\nlate\n**Morning\nearly';
  const peers = ['2:6', '2:8'].map((node) => ({ ...fields(reversed)[0]!, node, stack: '2' }));
  const source = { ...nodes(), '2:6': nodes(reversed)['4:6'], '2:8': nodes(reversed)['4:6'] };
  const planned = planWorkflowScenes([...peers, ...fields()], ['2', '4'], source, 'group');
  expect(planned?.map((job) => job.member.key)).toEqual(['morning', 'night']);
  for (const { node } of peers)
    expect(planned?.map((job) => text(job, node))).toEqual(['shared\n\nearly', 'shared\n\nlate']);
  expect(planWorkflowScenes(peers, ['2'], source, 'single')).toBeNull();
});

test('100 scenes use the authoring Cube order, share every universal line and tolerate sparse peers', () => {
  const keys = Array.from({ length: 100 }, (_, index) => 'Light ' + String(index + 1));
  const blocks = (list: string[], tag: string) =>
    ['always', 'also shared', ...list.map((key) => '**' + key + '\n' + tag + ' ' + key)].join('\n');
  const first = blocks(keys, 'first');
  const second =
    blocks(keys.filter((_, index) => index % 2 === 0).reverse(), 'second') +
    '\n**Light 1\nignored\n**extra\nignored';
  const negative = blocks(['Light 2'], 'negative');
  const inputs: WorkflowScenePromptField[] = [
    { ...fields(second)[0]!, node: '2:6', stack: '2' },
    { ...fields(first)[0]! },
    { ...fields()[1]!, source: negative },
  ];
  const original: Record<string, unknown> = { ...nodes(first), '2:6': nodes(second)['4:6'] };
  const warnings: string[] = [];
  const planned = planWorkflowScenes(inputs, ['4', '2'], original, 'shared', null, (issue) =>
    warnings.push(issue),
  )!;
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toMatch(/light 1/i);
  expect(warnings[0]).toMatch(/extra/i);
  expect(planned.map((p) => p.member.key)).toEqual(keys.map((k) => k.toLowerCase()));
  for (const [index, job] of planned.entries()) {
    const common = 'always\nalso shared';
    expect(text(job, '4:6')).toBe(common + '\n\nfirst ' + keys[index]);
    expect(text(job, '2:6')).toBe(index % 2 === 0 ? common + '\n\nsecond ' + keys[index] : common);
    expect(text(job, '4:7')).toBe(index === 1 ? common + '\n\nnegative Light 2' : common);
    expect(job.member.run).toBe(planned[0]!.member.run);
  }
  expect(original['4:6']).toEqual(nodes(first)['4:6']);
});

const session: WorkflowSessionContext = {
  sessionId: workflowSessionId('scenes'),
  title: 'Scenes',
  path: 'scenes.json',
  generation: 0,
};
const source: WorkflowOutputSource = {
  id: outputSourceId('9'),
  executionPath: '9',
  label: 'Save Image',
  breadcrumb: [],
  order: 0,
};

test('100 scenes share one detached source inventory throughout a press and cannot leak it to another', () => {
  const contexts = new WorkflowSubmissionContexts();
  const runs = new WorkflowRunRegistry();
  const cube = { title: 'T2I', name: 'Base', outputName: 'Image', outputCount: 1 };
  const path = ['Before'];
  const mutable = { ...source, cube, breadcrumb: path };
  const inputs = Object.freeze([mutable]);
  const pressed = {};
  contexts.associate(pressed, session, inputs);
  const run = planWorkflowScenes(
    fields(Array.from({ length: 100 }, (_, i) => '**Scene ' + String(i) + '\nfog').join('\n')),
    ['4'],
    nodes(),
    'press',
  )!;
  expect(run).toHaveLength(100);
  const shared = contexts.read(pressed)!.sources;
  path[0] = 'After';
  cube.title = 'Edited';
  mutable.order = 44;
  const receipts = run.map(({ member }, index) => {
    const payload = {};
    contexts.associateScene(payload, pressed, member);
    return runs.accept(runs.reserve(contexts.read(payload)!), promptId('job-' + index));
  });
  expect(new Set(receipts.map((receipt) => receipt.scene?.key)).size).toBe(100);
  expect(receipts.every((receipt) => receipt.sources === shared)).toBe(true);
  expect(shared[0]).toMatchObject({ cube: { title: 'T2I' }, breadcrumb: ['Before'], order: 0 });
  expect(Object.isFrozen(shared[0]?.cube)).toBe(true);
  const next = {};
  contexts.associate(next, session, inputs);
  expect(contexts.read(next)?.sources[0]).toMatchObject({
    cube: { title: 'Edited' },
    breadcrumb: ['After'],
    order: 44,
  });
});

/** Accept one queued prompt of a scene run. */
function accept(runs: WorkflowRunRegistry, id: string, scene?: WorkflowSceneMember): WorkflowRun {
  return runs.accept(
    runs.reserve({ session, sources: [source], ...(scene ? { scene } : {}) }),
    promptId(id),
  );
}

/** Retain one final image for a run. */
function retain(store: WorkflowResultStore, run: WorkflowRun, file: string): void {
  const decoded = decodeComfyMedia({ images: [{ filename: file }] });
  if (!decoded) throw new Error('Invalid test event');
  store.retain({ run, source, ...decoded, merge: false, delivery: file });
}

test('each scene of a scene run keeps its own outputs until a newer run replaces the set', () => {
  const store = new WorkflowResultStore();
  const runs = new WorkflowRunRegistry();
  store.synchronize([session]);
  const run = {
    id: 'scene-run',
    scenes: [
      { key: 'morning', title: 'Morning', order: 0 },
      { key: 'night', title: 'Night', order: 1 },
    ],
  };
  const morning = accept(runs, 'p1', { run, key: 'morning' });
  const night = accept(runs, 'p2', { run, key: 'night' });
  store.updateRun({ ...morning, status: 'running' });
  retain(store, morning, 'morning.png');
  expect(store.read(session.sessionId)?.scenes?.running).toBe('morning');
  store.updateRun({ ...night, status: 'running' });
  retain(store, night, 'night.png');
  const scenes = store.read(session.sessionId)?.scenes;
  expect(scenes?.id).toBe('scene-run');
  expect(scenes?.running).toBe('night');
  expect(
    scenes?.scenes.map((scene) => [scene.title, scene.outputs[0]?.items[0]?.file.filename]),
  ).toEqual([
    ['Morning', 'morning.png'],
    ['Night', 'night.png'],
  ]);
  expect(store.read(session.sessionId)?.outputs[0]?.items[0]?.file.filename).toBe('night.png');
  const single = accept(runs, 'p3');
  store.updateRun({ ...single, status: 'running' });
  expect(store.read(session.sessionId)?.scenes?.id).toBe('scene-run');
  retain(store, single, 'single.png');
  expect(store.read(session.sessionId)?.scenes).toBeNull();
});

test('failure and cancellation belong to the current group and survive later successes', () => {
  const store = new WorkflowResultStore();
  const runs = new WorkflowRunRegistry();
  store.synchronize([session]);
  const run = {
    id: 'original',
    scenes: ['first', 'second', 'third'].map((key, order) => ({ key, title: key, order })),
  };
  const prompts = run.scenes.map(({ key }) => accept(runs, key, { run, key }));
  for (const prompt of prompts) store.updateRun(prompt);
  for (const [index, status] of (['error', 'cancelled', 'complete'] as const).entries()) {
    const prompt = prompts[index]!;
    store.updateRun(runs.setStatus(prompt.promptId, 'running')!);
    if (status === 'complete') retain(store, prompt, 'third.png');
    store.updateRun(runs.setStatus(prompt.promptId, status)!);
  }
  const scenes = () => store.read(session.sessionId)?.scenes?.scenes;
  expect(scenes()?.[0]?.emptyReason).toBe('failed');
  expect(scenes()?.[1]?.emptyReason).toBe('cancelled');
  const next = accept(runs, 'replacement', { run: { ...run, id: 'new' }, key: 'first' });
  store.updateRun(runs.setStatus(next.promptId, 'running')!);
  expect(scenes()?.map((scene) => scene.emptyReason)).toEqual(['pending', 'missing', 'missing']);
});

test.each(['error', 'cancelled'] as const)(
  'an earlier scene recovered as %s keeps its reason after a sibling result arrived first',
  (status) => {
    const store = new WorkflowResultStore();
    const runs = new WorkflowRunRegistry();
    store.synchronize([session]);
    const run = {
      id: 'offline',
      scenes: ['dusk', 'night'].map((key, order) => ({ key, title: key, order })),
    };
    const dusk = accept(runs, 'dusk', { run, key: 'dusk' });
    const night = accept(runs, 'night', { run, key: 'night' });
    store.updateRun(dusk);
    store.updateRun(night);
    store.updateRun(runs.setStatus(dusk.promptId, 'running')!);
    // The two exact history requests may finish in either order.
    store.updateRun(runs.setStatus(night.promptId, 'running')!);
    retain(store, night, 'night.png');
    store.updateRun(runs.setStatus(night.promptId, 'complete')!);
    const latest = store.read(session.sessionId)!;
    store.updateRun(runs.setStatus(dusk.promptId, status)!);
    const recovered = store.read(session.sessionId)!;
    expect(recovered.scenes?.scenes[0]?.emptyReason).toBe(
      status === 'error' ? 'failed' : 'cancelled',
    );
    expect(recovered.scenes?.running).toBe('night');
    expect(recovered.runStatus).toBe('complete');
    expect(recovered.runOrder).toBe(latest.runOrder);
    expect(recovered.outputs).toBe(latest.outputs);
    expect(recovered.scenes?.scenes[1]?.outputs[0]?.items[0]?.file.filename).toBe('night.png');
    const next = accept(runs, 'new-dusk', { run: { ...run, id: 'other' }, key: 'dusk' });
    store.updateRun(runs.setStatus(next.promptId, 'running')!);
    const replacement = store.read(session.sessionId);
    store.updateRun({ ...dusk, status });
    expect(store.read(session.sessionId)).toBe(replacement);
  },
);

test('a scene taken out of the queue before its batch had its turn says it was cancelled', () => {
  const store = new WorkflowResultStore();
  const runs = new WorkflowRunRegistry();
  store.synchronize([session]);
  const run = {
    id: 'behind',
    scenes: ['first', 'second'].map((key, order) => ({ key, title: key, order })),
  };
  const [first, second] = run.scenes.map(({ key }) => {
    const submission = runs.reserve({ session, sources: [source], scene: { run, key } });
    store.submitted(submission);
    const accepted = runs.accept(submission, promptId(key));
    store.updateRun(accepted);
    return accepted;
  });
  store.updateRun(runs.setStatus(second!.promptId, 'cancelled')!);
  expect(store.read(session.sessionId)?.scenes).toBeNull();
  store.updateRun(runs.setStatus(first!.promptId, 'running')!);
  expect(store.read(session.sessionId)?.scenes?.scenes.map((scene) => scene.emptyReason)).toEqual([
    'pending',
    'cancelled',
  ]);
});

test('every submitted scene waits from the press on, and one that became no job says why', () => {
  const store = new WorkflowResultStore();
  const runs = new WorkflowRunRegistry();
  store.synchronize([session]);
  const run = {
    id: 'pressed',
    scenes: ['first', 'second', 'third', 'fourth'].map((key, order) => ({
      key,
      title: key,
      order,
    })),
  };
  const submissions = ['first', 'second', 'third'].map((key) =>
    runs.reserve({ session, sources: [source], scene: { run, key } }),
  );
  for (const submission of submissions) store.submitted(submission);
  const first = runs.accept(submissions[0]!, promptId('p1'));
  store.updateRun(first);
  store.updateRun(runs.setStatus(first.promptId, 'running')!);
  const reasons = () =>
    store.read(session.sessionId)?.scenes?.scenes.map((scene) => scene.emptyReason);
  // The fourth scene is in the workflow and was not part of this press.
  expect(reasons()).toEqual(['pending', 'pending', 'pending', 'unqueued']);
  store.refused(submissions[1]!, 'failed');
  store.refused(submissions[2]!, 'cancelled');
  expect(reasons()).toEqual(['pending', 'failed', 'cancelled', 'unqueued']);
});

test('26 reordered scenes retain distinct finals and expose only outstanding positions as pending', () => {
  const store = new WorkflowResultStore();
  const runs = new WorkflowRunRegistry();
  store.synchronize([session]);
  const run = {
    id: '26-scenes',
    scenes: Array.from({ length: 26 }, (_, order) => ({
      key: `scene-${order}`,
      title: `Scene ${order + 1}`,
      order,
    })),
  };
  const prompts = run.scenes.map((scene) => accept(runs, scene.key, { run, key: scene.key }));
  for (const prompt of prompts) store.updateRun(prompt);
  const sceneAt = (index: number) => store.read(session.sessionId)?.scenes?.scenes[index];
  for (const [index, prompt] of prompts.entries()) {
    if (index === 13 || index === 14) continue;
    const started = runs.setStatus(prompt.promptId, 'running')!;
    store.updateRun(started);
    retain(store, started, `${index}.png`);
    store.updateRun(runs.setStatus(prompt.promptId, 'complete')!);
  }
  const failed = prompts[14]!;
  store.updateRun(runs.setStatus(failed.promptId, 'error')!);
  expect(store.read(session.sessionId)?.runStatus).toBe('queued');
  expect(sceneAt(13)).toMatchObject({ emptyReason: 'pending', outputs: [] });
  expect(sceneAt(14)).toMatchObject({ emptyReason: 'failed', outputs: [] });
  const late = prompts[13]!;
  const started = runs.setStatus(late.promptId, 'running')!;
  store.updateRun(started);
  retain(store, started, '13.png');
  store.updateRun(runs.setStatus(late.promptId, 'complete')!);
  const final = store.read(session.sessionId)?.scenes?.scenes;
  expect(final?.map((scene) => scene.outputs[0]?.items[0]?.file.filename)).toEqual(
    run.scenes.map((scene) => (scene.order === 14 ? undefined : `${scene.order}.png`)),
  );
  expect(final?.some((scene) => scene.emptyReason === 'pending')).toBe(false);
});

test('a directly executed Cube workflow takes the scene text on its face and in its definition', () => {
  const night = planWorkflowScenes(fields(), ['4'], nodes(), 'r')?.[1];
  const workflow = {
    nodes: [
      {
        id: 4,
        type: 'cube',
        widgets_values: [POSITIVE, NEGATIVE, 7],
        sugarcubes_widget_values: { text: POSITIVE, seed: 7 },
      },
    ],
    definitions: {
      subgraphs: [{ id: 'cube', nodes: [{ id: 6, widgets_values: [POSITIVE] }] }],
    },
    extra: { note: POSITIVE },
  };
  const texts = new Map(night!.texts.map(({ typed, node }) => [typed, String(text(night!, node))]));
  const scene = workflowWithPromptTexts(workflow, texts) as typeof workflow;
  expect(scene.nodes[0]?.widgets_values).toEqual([
    'castle, oil painting\n\nmoonlit, stars',
    'blurry\n\noverexposed',
    7,
  ]);
  expect(scene.definitions.subgraphs[0]?.nodes[0]?.widgets_values).toEqual([
    'castle, oil painting\n\nmoonlit, stars',
  ]);
  expect(scene.nodes[0]?.sugarcubes_widget_values).toEqual({
    text: 'castle, oil painting\n\nmoonlit, stars',
    seed: 7,
  });
  expect(scene.extra.note).toBe(POSITIVE);
  expect(workflow.nodes[0]?.widgets_values[0]).toBe(POSITIVE);
});

test('a later scene can change different widgets without rewriting a sibling or chaining replacements', () => {
  const index: WorkflowPromptTextIndex = new WeakMap();
  const captured = {
    nodes: [
      { widgets_values: ['first', 'second', 42], title: 'first' },
      { widgets_values_named: { prompt: 'third' } },
    ],
    extra: { note: 'first' },
  };
  const first = workflowWithPromptTexts(
    captured,
    new Map([
      ['first', 'second'],
      ['second', 'third'],
    ]),
    index,
  ) as typeof captured;
  const next = workflowWithPromptTexts(
    captured,
    new Map([['third', 'last']]),
    index,
  ) as typeof captured;
  expect(first.nodes[0]).toEqual({ widgets_values: ['second', 'third', 42], title: 'first' });
  expect(first.nodes[1]).toBe(captured.nodes[1]);
  expect(next.nodes[0]).toBe(captured.nodes[0]);
  expect(next.nodes[1]?.widgets_values_named?.prompt).toBe('last');
  expect(first.nodes[1]?.widgets_values_named?.prompt).toBe('third');
  expect(next.extra).toBe(captured.extra);
  expect(workflowWithPromptTexts(captured, new Map([['absent', 'no match']]), index)).toBe(
    captured,
  );
});

test('26 completed jobs can deliver their images in reverse without displacing another scene or the latest image', () => {
  const store = new WorkflowResultStore();
  const runs = new WorkflowRunRegistry();
  store.synchronize([session]);
  const run = {
    id: 'reverse',
    scenes: Array.from({ length: 26 }, (_, order) => ({
      key: String(order),
      title: String(order + 1),
      order,
    })),
  };
  const jobs = run.scenes.map(({ key }) => accept(runs, key, { run, key }));
  for (const job of jobs) {
    store.updateRun(job);
    store.updateRun(runs.setStatus(job.promptId, 'running')!);
    store.updateRun(runs.setStatus(job.promptId, 'complete')!);
  }
  for (const job of [...jobs].reverse()) retain(store, job, job.scene!.key + '.png');
  const result = store.read(session.sessionId)!;
  expect(result.scenes?.scenes.map((scene) => scene.outputs[0]?.items[0]?.file.filename)).toEqual(
    run.scenes.map((scene) => scene.key + '.png'),
  );
  expect(result.scenes?.running).toBe('25');
  expect(result.outputs[0]?.items[0]?.file.filename).toBe('25.png');
  const newer = accept(runs, 'next', { run: { ...run, id: 'next' }, key: '0' });
  store.updateRun(runs.setStatus(newer.promptId, 'running')!);
  retain(store, jobs[1]!, 'obsolete.png');
  expect(store.read(session.sessionId)?.scenes?.scenes[1]?.outputs).toEqual([]);
});
