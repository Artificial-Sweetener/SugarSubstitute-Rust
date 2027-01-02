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
/** Prove a queued run's prompt texts are resolved for both ways a run is sent. */
import { recordExactIntegers } from '../../../frontend/comfyui/ui/workflow/ExactIntegerRelations.js';
import { TextEncoder } from 'node:util';
import { ComfyQueuePresses } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyQueuePresses.js';
import { ComfyWorkflowScenePrompts } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowScenePrompts.js';
import { WorkflowSubmissionContexts } from '../../../frontend/comfyui/ui/execution/application/WorkflowSubmissionContexts.js';
import { wildcardTextAssets } from '../../../frontend/comfyui/ui/wildcards/application/WildcardTextAssets.js';
import { jest } from '@jest/globals';
import { WildcardLibrary } from '../../../frontend/comfyui/ui/wildcards/application/WildcardLibrary.js';
import {
  ComfyWildcardFiles,
  type WildcardApiResponse,
} from '../../../frontend/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
import {
  ComfyWildcardPrompts,
  queuedPromptSeed,
} from '../../../frontend/comfyui/ui/wildcards/infrastructure/ComfyWildcardPrompts.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';

Object.assign(globalThis, { TextEncoder });

/** Answer Comfy's per-user file routes from an in-memory wildcard folder. */
function userdata(files: Record<string, string>) {
  const requests: string[] = [];
  const response = (status: number, body: unknown): WildcardApiResponse => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => String(body),
  });
  const fetchApi = jest.fn(async (path: string, options?: RequestInit) => {
    requests.push(`${options?.method ?? 'GET'} ${path}`);
    if (path.startsWith('/userdata?')) {
      const query = new URLSearchParams(path.slice('/userdata?'.length));
      expect(Object.fromEntries(query)).toEqual({
        dir: 'sugar/wildcards',
        recurse: 'true',
        full_info: 'true',
      });
      return Object.keys(files).length
        ? response(
            200,
            Object.entries(files).map(([name, text]) => ({
              path: name,
              size: text.length,
              modified: 1,
            })),
          )
        : response(404, 'Directory not found');
    }
    const [location, action, destination] = path
      .split('?')[0]!
      .slice('/userdata/'.length)
      .split('/');
    const name = decodeURIComponent(location ?? '').replace(/^sugar\/wildcards\//u, '');
    if (options?.method === 'DELETE') {
      Reflect.deleteProperty(files, name);
      return response(204, null);
    }
    if (action === 'move') {
      const target = decodeURIComponent(destination ?? '').replace(/^sugar\/wildcards\//u, '');
      if (!(name in files)) return response(404, '');
      if (target in files) return response(409, '');
      files[target] = files[name] ?? '';
      Reflect.deleteProperty(files, name);
      return response(200, 'sugar/wildcards/' + target);
    }
    if (options?.method === 'POST') {
      if (name in files && !path.endsWith('?overwrite=true')) return response(409, '');
      files[name] = String(options.body);
      return response(200, 'sugar/wildcards/' + name);
    }
    return name in files ? response(200, files[name]) : response(404, '');
  });
  return { fetchApi, requests, files };
}

/** A field outside the graph whose choices ComfyUI draws; it takes the first of each. */
const drawing = { draw: jest.fn(async (text: string) => comfyDraws(text)) };

/** What ComfyUI makes of its own prompt field's text: notes go, and one choice stays. */
function comfyDraws(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*/gu, '')
    .replace(/\{([^{}|]*)(?:\|[^{}]*)?\}/gu, '$1');
}

/** A live graph with one top-level prompt node and one Cube holding a sampler and a prompt. */
function graph(): ComfyGraph {
  const text = (name: string) => ({ name, type: 'customtext', value: '' });
  return {
    nodes: [
      { id: 9, widgets: [text('value')] },
      {
        id: 4,
        subgraph: {
          nodes: [
            { id: 2, widgets: [] },
            { id: 3, widgets: [text('text')] },
          ],
        },
      },
    ],
  } as unknown as ComfyGraph;
}

/** The prompt Comfy built from that graph. */
function output() {
  return {
    '9': { class_type: 'PrimitiveStringMultiline', inputs: { value: 'a {colors} sky' } },
    '4:2': { class_type: 'KSampler', inputs: { noise_seed: 7, seed: 42, positive: ['4:3', 0] } },
    '4:3': { class_type: 'CLIPTextEncode', inputs: { text: '{colors} and {missing}' } },
  };
}

test('the wildcard folder is listed, read, created in and renamed through Comfy user files', async () => {
  const api = userdata({ 'colors.txt': 'red\n' });
  const files = new ComfyWildcardFiles(api.fetchApi);
  expect((await files.list()).map((file) => [file.path, file.identifier, file.kind])).toEqual([
    ['colors.txt', 'colors', 'text'],
  ]);
  expect(await files.read('colors.txt')).toBe('red\n');
  expect(await files.read('absent.txt')).toBeNull();
  expect(await files.create('Sets/moods.txt', 'calm\n')).toBe('created');
  expect(await files.create('Sets/moods.txt', 'other')).toBe('exists');
  expect(await files.rename('Sets/moods.txt', 'Sets/feelings.txt')).toBe('renamed');
  expect(await files.rename('Sets/moods.txt', 'x.txt')).toBe('missing');
  expect(await files.rename('colors.txt', 'Sets/feelings.txt')).toBe('exists');
  expect(api.files).toEqual({ 'colors.txt': 'red\n', 'Sets/feelings.txt': 'calm\n' });
  expect(api.requests).toContainEqual(
    expect.stringContaining('.pending/move/sugar%2Fwildcards%2FSets%2Fmoods.txt?overwrite=false'),
  );
  expect(api.requests).toContain(
    'POST /userdata/sugar%2Fwildcards%2FSets%2Fmoods.txt/move/sugar%2Fwildcards%2FSets%2Ffeelings.txt?overwrite=false',
  );
  // A folder nobody created yet is simply empty.
  expect(await new ComfyWildcardFiles(userdata({}).fetchApi).list()).toEqual([]);
});

test('the run seed is the first seed input in workflow stack order', () => {
  expect(queuedPromptSeed(graph(), output())).toBe('42');
  const distinct = { ...output(), '9': { inputs: { seed: 99 } } };
  expect(queuedPromptSeed(graph(), distinct, ['4', '9'])).toBe('42');
  expect(queuedPromptSeed(graph(), distinct, ['9', '4'])).toBe('99');
  expect(queuedPromptSeed(graph(), { '9': { inputs: { value: 'text' } } })).toBeNull();
  expect(queuedPromptSeed(graph(), { '4:2': { inputs: { seed: [1, 0], noise_seed: 5 } } })).toBe(
    '5',
  );
});

test('a queued prompt and a directly run workflow both carry the resolved texts', async () => {
  const api = userdata({ 'colors.txt': 'red\ngreen\nblue\n' });
  const library = new WildcardLibrary(new ComfyWildcardFiles(api.fetchApi), jest.fn());
  const live = graph();
  const wildcards = new ComfyWildcardPrompts(
    () => ({ graph: live }),
    library,
    drawing,
    () => true,
    () => '1',
  );
  const payload = { output: output(), workflow: { nodes: [] }, client_id: 'c' };
  const queued = (await wildcards.prompt(payload)) as typeof payload;
  expect(queued.output['9'].inputs.value).toBe('a blue sky');
  expect(queued.output['4:3'].inputs.text).toBe('blue and {missing}');
  expect(queued.output['4:2']).toBe(payload.output['4:2']);
  expect(queued.client_id).toBe('c');
  // The prompt Comfy built, and so the workflow the person authored, keep their wildcards.
  expect(payload.output['9'].inputs.value).toBe('a {colors} sky');

  const serialized = {
    nodes: [{ id: 9, widgets_values: ['a {colors} sky'] }],
    definitions: {
      subgraphs: [
        {
          nodes: [
            {
              id: 3,
              widgets_values: ['{colors} and {missing}'],
              sugarcubes_widget_values: { text: '{colors} and {missing}' },
            },
          ],
        },
      ],
    },
  };
  const run = await wildcards.cubeRun(payload, serialized);
  expect(run.payload).toEqual(await wildcards.prompt(payload));
  expect(run.workflow).toEqual({
    nodes: [{ id: 9, widgets_values: ['a blue sky'] }],
    definitions: {
      subgraphs: [
        {
          nodes: [
            {
              id: 3,
              widgets_values: ['blue and {missing}'],
              sugarcubes_widget_values: { text: 'blue and {missing}' },
            },
          ],
        },
      ],
    },
  });
  expect(serialized.nodes[0]?.widgets_values).toEqual(['a {colors} sky']);

  // A run without wildcards is returned as it came and reads nothing.
  const before = api.fetchApi.mock.calls.length;
  const plain = { output: { '9': { inputs: { value: 'plain' } } } };
  expect(await wildcards.prompt(plain)).toBe(plain);
  expect((await wildcards.cubeRun(plain, serialized)).workflow).toBe(serialized);
  expect(api.fetchApi).toHaveBeenCalledTimes(before);
});

test('with resolution turned off a run is sent as written and reads no wildcard', async () => {
  const api = userdata({ 'colors.txt': 'red\ngreen\nblue\n' });
  const library = new WildcardLibrary(new ComfyWildcardFiles(api.fetchApi), jest.fn());
  const live = graph();
  let resolving = false;
  const wildcards = new ComfyWildcardPrompts(
    () => ({ graph: live }),
    library,
    drawing,
    () => resolving,
    () => '1',
  );
  const payload = { output: output(), workflow: { nodes: [] }, client_id: 'c' };
  const serialized = { nodes: [{ id: 9, widgets_values: ['a {colors} sky'] }] };
  expect(await wildcards.prompt(payload)).toBe(payload);
  expect((await wildcards.cubeRun(payload, serialized)).workflow).toBe(serialized);
  expect(api.fetchApi).not.toHaveBeenCalled();
  // The switch is read for each run, so turning it back on resolves the next one.
  resolving = true;
  const queued = (await wildcards.prompt(payload)) as typeof payload;
  expect(queued.output['9'].inputs.value).toBe('a blue sky');
});

test('uses primary seed aliases in canonical order, independently of variation and custom seeds', () => {
  const graph: ComfyGraph = { _nodes: [{ id: 7 }] };
  const seed = (inputs: Record<string, number>) => queuedPromptSeed(graph, { '7': { inputs } });
  expect(seed({ variation_seed: 3, custom_seed: 4 })).toBeNull();
  expect(seed({ variation_seed: 3, noiseSeed: 7 })).toBe('7');
  expect(seed({ noiseSeed: 7, noise_seed: 6, seed: 5 })).toBe('5');
});

test('locked scenes share tagged picks across field order, spelling and both submission paths', async () => {
  const api = userdata({ 'haircolor.txt': 'red\nblack\nblonde', 'animal.txt': 'cat\ndog\nfox' });
  const library = new WildcardLibrary(new ComfyWildcardFiles(api.fetchApi), jest.fn());
  const app = { graph: graph() };
  const scenes = new ComfyWorkflowScenePrompts(
    () => app,
    new WorkflowSubmissionContexts(),
    { pushToast: jest.fn() },
    new ComfyQueuePresses(),
    () => 'run',
  );
  const wildcards = new ComfyWildcardPrompts(
    () => app,
    library,
    drawing,
    () => true,
  );
  const nodes = output();
  nodes['4:2'].inputs.seed = 1;
  nodes['4:3'].inputs.text = 'plain';
  const authored =
    '**First\n{haircolor|1} {haircolor|2} {animal}\n\n**Second\n{animal} {HairColor|2} {haircolor|1}';
  nodes['9'].inputs.value = authored;
  const expanded = scenes.expand({ output: nodes })!;
  expect(expanded).toHaveLength(2);
  const first = (await wildcards.prompt({ ...expanded[0] })) as { output: typeof nodes };
  const [one, two, animal] = first.output['9'].inputs.value.split(' ');
  expect([one, two]).toEqual(['black', 'red']);
  const workflow = { nodes: [{ id: 9, widgets_values: [authored] }] };
  const second = { ...expanded[1] };
  const direct = async () => (await wildcards.cubeRun(second, workflow)).workflow;
  const expected = { nodes: [{ id: 9, widgets_values: [[animal, two, one].join(' ')] }] };
  expect(await direct()).toEqual(expected);
  api.files['haircolor.txt'] = 'teal';
  expect(await direct()).toEqual(expected);
  expect(api.requests.filter((path) => path.endsWith('haircolor.txt'))).toHaveLength(1);
  const next = (await wildcards.prompt(scenes.expand({ output: nodes })![0])) as {
    output: typeof nodes;
  };
  expect(next.output['9'].inputs.value).toBe('teal teal ' + animal);
});

test('every scene of one queued prompt without a seed shares one draw, and the next queue draws again', async () => {
  const words = Array.from({ length: 40 }, (_, index) => `word${index}`);
  const api = userdata({ 'colors.txt': words.join('\n') });
  const library = new WildcardLibrary(new ComfyWildcardFiles(api.fetchApi), jest.fn());
  const app = { graph: graph() };
  let runs = 0;
  const scenes = new ComfyWorkflowScenePrompts(
    () => app,
    new WorkflowSubmissionContexts(),
    { pushToast: jest.fn() },
    new ComfyQueuePresses(),
    () => `run-${++runs}`,
  );
  const draws = ['11', '29'];
  const entropy = jest.fn(() => draws.shift() ?? '0');
  const wildcards = new ComfyWildcardPrompts(
    () => app,
    library,
    drawing,
    () => true,
    entropy,
  );
  const nodes = output();
  Reflect.deleteProperty(nodes['4:2'].inputs, 'noise_seed');
  Reflect.deleteProperty(nodes['4:2'].inputs, 'seed');
  nodes['4:3'].inputs.text = 'plain';
  nodes['9'].inputs.value =
    'a {colors} girl\n\n**Field\nholding {colors}\n\n**Tavern\neating {colors}\n\n**Beach\nby {colors}';
  const press = async () => {
    const picks: string[] = [];
    for (const scene of scenes.expand({ output: nodes })!) {
      const sent = (await wildcards.prompt(scene)) as { output: typeof nodes };
      picks.push(...(sent.output['9'].inputs.value.match(/word\d+/gu) ?? []));
    }
    return picks;
  };
  const first = await press();
  expect(first).toHaveLength(6);
  expect(new Set(first).size).toBe(1);
  const second = await press();
  expect(new Set(second).size).toBe(1);
  expect(second[0]).not.toBe(first[0]);
  expect(entropy).toHaveBeenCalledTimes(2);
});

test('the next queue sees disk and editor saves even with identical size and modification time', async () => {
  const api = userdata({ 'colors.txt': 'pear', 'person.csv': 'name\nLiam' });
  const files = new ComfyWildcardFiles(api.fetchApi);
  const library = new WildcardLibrary(files, jest.fn());
  const editor = wildcardTextAssets(files, () => library.refresh());
  const wildcards = new ComfyWildcardPrompts(
    () => ({ graph: graph() }),
    library,
    drawing,
    () => true,
  );
  const nodes = output();
  nodes['9'].inputs.value = '{colors} {csv:person:name}';
  const queue = async () =>
    ((await wildcards.prompt({ output: nodes })) as { output: typeof nodes }).output['9'].inputs
      .value;
  expect(await queue()).toBe('pear Liam');
  api.files['colors.txt'] = 'lime';
  api.files['person.csv'] = 'name\nNoah';
  expect(await queue()).toBe('lime Noah');
  await editor.write('colors.txt', 'kiwi');
  expect(await queue()).toBe('kiwi Noah');
});

test('a locked seed retains its exact digits and can come from a linked Comfy Int', () => {
  const digits = '18446744073709551615';
  const live: ComfyGraph = {
    _nodes: [
      {
        id: 4,
        properties: { sugarcubes_cube: { instance_id: 'cube' } },
        subgraph: { _nodes: [{ id: 2, properties: { sugarcubes_symbol: 'sampler' } }] },
      },
    ],
  };
  recordExactIntegers(live, [
    { instanceId: 'cube', nodeSymbol: 'sampler', inputName: 'seed', digits },
  ]);
  expect(queuedPromptSeed(live, { '4:2': { inputs: { seed: Number(digits) } } })).toBe(digits);
  expect(queuedPromptSeed(live, { '4:2': { inputs: { seed: '0042' } } })).toBe('42');
  expect(
    queuedPromptSeed(live, {
      '4:2': { inputs: { seed: ['1', 0] } },
      '1': { class_type: 'PrimitiveInt', inputs: { value: 42 } },
    }),
  ).toBe('42');
});

/** One of ComfyUI's own prompt nodes in a workflow, typed as `text`, and what ComfyUI queues. */
function promptNode(text: string, linked = false) {
  const live = {
    _nodes: [
      {
        id: 9,
        type: 'CLIPTextEncode',
        widgets: [{ name: 'text', type: 'customtext', value: text, dynamicPrompts: true }],
        inputs: [{ name: 'text', widget: { name: 'text' }, link: linked ? 4 : null }],
      },
    ],
  } as unknown as ComfyGraph;
  const sent = linked ? 'a {colors} sky' : comfyDraws(text);
  const payload = {
    output: { '9': { class_type: 'CLIPTextEncode', inputs: { text: sent } } },
  };
  const app = { graph: live };
  const api = userdata({ 'colors.txt': 'teal' });
  const wildcards = new ComfyWildcardPrompts(
    () => app,
    new WildcardLibrary(new ComfyWildcardFiles(api.fetchApi), jest.fn()),
    drawing,
    () => true,
    () => '1',
  );
  const scenes = new ComfyWorkflowScenePrompts(
    () => app,
    new WorkflowSubmissionContexts(),
    { pushToast: jest.fn() },
    new ComfyQueuePresses(),
    () => 'run',
  );
  const workflow = { nodes: [{ id: 9, widgets_values: [text] }] };
  /** The text each queued prompt runs: through ComfyUI's queue, and as a workflow run directly. */
  const runs = async (prompt: unknown) => {
    const queued = (await wildcards.prompt(prompt)) as typeof payload;
    const run = await wildcards.cubeRun(prompt, workflow);
    expect(run.payload).toEqual(queued);
    const direct = run.workflow as typeof workflow;
    return [queued.output['9'].inputs.text, direct.nodes[0]?.widgets_values[0]];
  };
  return { payload, scenes, runs, api, wildcards };
}

test('one Cube capture indexes its widgets once and isolates all 100 scene texts', async () => {
  const sections = Array.from({ length: 100 }, (_, i) => `**Scene ${i}\nitem ${i}`);
  const text = ['{colors} sky', ...sections].join('\n');
  const f = promptNode(text);
  const prompts = f.scenes.expand(f.payload)!;
  expect(prompts).toHaveLength(100);
  const reads = jest.fn(() => text);
  const extra = Object.freeze({
    get note() {
      return reads();
    },
  });
  const widget = Object.freeze({
    widgets_values: Object.freeze([text]),
    widgets_values_named: Object.freeze({ text }),
    sugarcubes_widget_values: Object.freeze({ text }),
  });
  const workflow = Object.freeze({ nodes: Object.freeze([widget]), extra });
  const runs = await Promise.all(prompts.map((prompt) => f.wildcards.cubeRun(prompt, workflow)));
  expect(reads).toHaveBeenCalledTimes(1);
  for (const [i, run] of runs.entries()) {
    const copy = run.workflow as typeof workflow;
    const expected = `teal sky\n\nitem ${i}`;
    expect(copy.extra).toBe(extra);
    expect(copy.nodes[0]).toEqual({
      widgets_values: [expected],
      widgets_values_named: { text: expected },
      sugarcubes_widget_values: { text: expected },
    });
  }
  expect(new Set(runs.map((run) => (run.workflow as typeof workflow).nodes[0]))).toHaveProperty(
    'size',
    100,
  );
  expect(widget.widgets_values[0]).toBe(text);
  const next = { nodes: [{ widgets_values: [7, text] }] };
  const repeated = await f.wildcards.cubeRun(prompts[0], next);
  expect(repeated.workflow).toEqual({ nodes: [{ widgets_values: [7, 'teal sky\n\nitem 0'] }] });
});

test("a prompt node's scenes split on both routes when ComfyUI drew its choices", async () => {
  const f = promptNode('a {small|large} hat // note\n**One\nred\n**Two\nblue');
  const prompts = f.scenes.expand(f.payload)!;
  expect(prompts).toHaveLength(2);
  expect(await f.runs(prompts[0])).toEqual(['a small hat\n\nred', 'a small hat\n\nred']);
  expect(await f.runs(prompts[1])).toEqual(['a small hat\n\nblue', 'a small hat\n\nblue']);
});

test('a workflow run directly gets the choices ComfyUI drew', async () => {
  const f = promptNode('a {small|large} hat // note');
  expect(await f.runs(f.payload)).toEqual(['a small hat ', 'a small hat ']);
  expect(f.api.fetchApi).not.toHaveBeenCalledWith(expect.stringContaining('colors.txt'));
});

test('a wildcard in a prompt node is resolved beside the choices ComfyUI draws', async () => {
  const f = promptNode('a {colors} {small|large} hat, {missing}');
  expect(await f.runs(f.payload)).toEqual([
    'a teal small hat, missing',
    'a teal small hat, missing',
  ]);
});

test('scenes of one press share what ComfyUI draws beside a wildcard', async () => {
  const f = promptNode(
    'a {colors} {small|large} hat /*\n**Not\none*/\n**One\nred\n**Two\n{colors}',
  );
  const prompts = f.scenes.expand(f.payload)!;
  drawing.draw.mockClear();
  expect(await f.runs(prompts[0])).toEqual(['a teal small hat\n\nred', 'a teal small hat\n\nred']);
  expect(await f.runs(prompts[1])).toEqual([
    'a teal small hat\n\nteal',
    'a teal small hat\n\nteal',
  ]);
  expect(drawing.draw).toHaveBeenCalledTimes(1);
});

test('a prompt node that takes its text from a link runs the text of its source', async () => {
  const f = promptNode('left from before', true);
  const queued = (await f.runs(f.payload))[0];
  expect(queued).toBe('a teal sky');
});
