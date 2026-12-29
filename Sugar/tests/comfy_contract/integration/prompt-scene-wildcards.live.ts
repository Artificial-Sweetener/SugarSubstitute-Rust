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
/** Queue one multi-scene prompt with wildcards and read the picks each scene was sent with. */
import { writeFileSync } from 'node:fs';
import type { Page, Response, TestInfo } from '@playwright/test';
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expect, test } from '../support/LiveComfy.js';
import { command, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { ComfyWildcardFiles } from '../../../frontend/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';

const QUEUE_PATH = '/sugarcubes/v2/executions/queue';
const HAIR = ['auburn', 'platinum', 'raven', 'copper', 'silver', 'teal', 'lilac', 'crimson'];
const HAIR_EXTRA = ['honey', 'cobalt', 'mint', 'charcoal'];
const EYES = ['amber', 'emerald', 'violet', 'golden', 'hazel', 'scarlet', 'azure', 'jade'];
const EYES_EXTRA = ['opal', 'onyx', 'topaz', 'garnet'];
const FRUIT = ['apple', 'pear', 'plum', 'mango', 'peach', 'cherry', 'lychee', 'kiwi'];
const FRUIT_EXTRA = ['papaya', 'guava', 'quince', 'apricot'];
const LISTS = {
  hair: [...HAIR, ...HAIR_EXTRA],
  eyes: [...EYES, ...EYES_EXTRA],
  fruit: [...FRUIT, ...FRUIT_EXTRA],
} as const;
const SCENES = { field: 'in a field', tavern: 'at a tavern table', beach: 'on a beach' } as const;

interface QueuedScene {
  scene: string;
  seed: unknown;
  text: string;
  hair: string[];
  eyes: string[];
  fruit: string[];
}

/** Name the list words a resolved text contains, so each wildcard's pick can be compared. */
function picks(text: string, words: readonly string[]): string[] {
  return words.filter((word) => new RegExp(`\\b${word}\\b`, 'u').test(text));
}

type PromptNodes = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

/** Read one queued scene prompt back from the prompt node map the host was sent. */
function queuedScene(prompt: PromptNodes): QueuedScene {
  const nodes = Object.values(prompt);
  const text = String(nodes.find((n) => n.class_type === 'PrimitiveStringMultiline')?.inputs.value);
  const scene =
    Object.entries(SCENES).find(([, marker]) => text.includes(marker))?.[0] ?? 'unknown';
  return {
    scene,
    seed: nodes.find((n) => n.class_type === 'RandomNoise')?.inputs.noise_seed ?? null,
    text,
    hair: picks(text, LISTS.hair),
    eyes: picks(text, LISTS.eyes),
    fruit: picks(text, LISTS.fruit),
  };
}

/**
 * Write the wildcard files, build a native graph whose prompt names three scenes, and return
 * the folder the files live in. The graph runs no model: its only output is a tiny empty image.
 */
async function sceneWorkflow(page: Page, seeded: boolean): Promise<string> {
  await waitForWorkflowRestore(page);
  return page.evaluate(
    async ({ seeded, lists, scenes }) => {
      const path =
        '/extensions/SugarCubes/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
      const module: { ComfyWildcardFiles: typeof ComfyWildcardFiles } = await import(path);
      const { api } = await import('/scripts/api.js');
      const { app } = await import('/scripts/app.js');
      const files = new module.ComfyWildcardFiles((url, init) => api.fetchApi(url, init));
      const folder = 'sceneseed' + String(Date.now());
      for (const [name, words] of Object.entries(lists))
        await files.create(`${folder}/${name}.txt`, words.join('\n') + '\n');
      const host = app as unknown as {
        graph: { add(node: unknown): void };
        loadGraphData(data: unknown): Promise<void>;
      };
      await host.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
      interface Widget {
        name: string;
        value: unknown;
      }
      interface NativeNode {
        pos: number[];
        widgets: Widget[];
        connect(slot: number, target: NativeNode, targetSlot: number): void;
      }
      const add = (type: string, x: number, y: number): NativeNode => {
        const node = window.LiteGraph!.createNode(type) as unknown as NativeNode;
        node.pos = [x, y];
        host.graph.add(node);
        return node;
      };
      const prompt = add('PrimitiveStringMultiline', 100, 100);
      const value = prompt.widgets.find((w) => w.name === 'value');
      if (!value) throw new Error('PrimitiveStringMultiline has no value widget');
      value.value = [
        `a {${folder}/hair} haired girl with {${folder}/eyes} eyes`,
        '',
        '**Field',
        `holding a {${folder}/fruit}, she stands ${scenes.field}`,
        '',
        '**Tavern',
        `eating a {${folder}/fruit}, sitting ${scenes.tavern}`,
        '',
        '**Beach',
        `slicing a {${folder}/fruit} ${scenes.beach}`,
      ].join('\n');
      if (seeded) add('RandomNoise', 100, 420);
      const image = add('EmptyImage', 600, 100);
      for (const w of image.widgets) if (['width', 'height'].includes(w.name)) w.value = 16;
      image.connect(0, add('PreviewImage', 1000, 100), 0);
      return folder;
    },
    { seeded, lists: LISTS, scenes: SCENES },
  );
}

/** Press Queue and read back every scene prompt that one press sent to the host. */
async function queueOnce(page: Page): Promise<QueuedScene[]> {
  // A plain graph queues through Comfy's /prompt; a run SugarCubes executes goes to its own route.
  const bodies: Promise<PromptNodes>[] = [];
  const listener = (response: Response) => {
    const request = response.request();
    if (request.method() !== 'POST') return;
    const url = new URL(response.url()).pathname;
    if (url.endsWith(QUEUE_PATH))
      bodies.push(
        response.json().then((body: { execution_prompt: PromptNodes }) => body.execution_prompt),
      );
    else if (url === '/prompt' || url === '/api/prompt')
      bodies.push(Promise.resolve((request.postDataJSON() as { prompt: PromptNodes }).prompt));
  };
  page.on('response', listener);
  try {
    await command(page, 'Comfy.QueuePrompt');
    await expect
      .poll(() => bodies.length, { message: 'one queue press sends one prompt per scene' })
      .toBe(Object.keys(SCENES).length);
    return (await Promise.all(bodies)).map(queuedScene);
  } finally {
    page.off('response', listener);
  }
}

/** Remove the wildcard folder the scenario wrote. */
async function removeWildcards(page: Page, folder: string): Promise<void> {
  await page.evaluate(
    async ({ folder, names }) => {
      const path =
        '/extensions/SugarCubes/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
      const module: { ComfyWildcardFiles: typeof ComfyWildcardFiles } = await import(path);
      const { api } = await import('/scripts/api.js');
      const files = new module.ComfyWildcardFiles((url, init) => api.fetchApi(url, init));
      for (const name of names) await files.delete(`${folder}/${name}.txt`);
    },
    { folder, names: Object.keys(LISTS) },
  );
}

/** Every scene of one press carries one seed and one pick per wildcard; a press may differ from the next. */
function expectOneDrawPerPress(presses: readonly QueuedScene[][]): void {
  for (const scenes of presses) {
    expect(scenes.map((s) => s.scene).sort()).toEqual(['beach', 'field', 'tavern']);
    for (const scene of scenes) {
      expect(scene.text, 'every wildcard is resolved').not.toContain('{');
      expect([scene.hair.length, scene.eyes.length, scene.fruit.length]).toEqual([1, 1, 1]);
    }
    const [first] = scenes;
    expect(
      scenes.map(({ seed, hair, eyes, fruit }) => ({ seed, hair, eyes, fruit })),
      'one press: one seed and one pick per wildcard in every scene',
    ).toEqual(
      scenes.map(() => ({
        seed: first?.seed,
        hair: first?.hair,
        eyes: first?.eyes,
        fruit: first?.fruit,
      })),
    );
  }
}

/** Count the different values among those given. */
function distinct(values: readonly unknown[]): number {
  return new Set(values.map((value) => JSON.stringify(value))).size;
}

/** What one press must do on every host; the picks and seeds themselves are random. */
function pressBehavior(presses: readonly QueuedScene[][]) {
  return {
    presses: presses.map((scenes) => ({
      scenes: scenes.map((scene) => scene.scene).sort(),
      resolved: scenes.every((scene) => !scene.text.includes('{')),
      oneSeed: distinct(scenes.map((scene) => scene.seed)) === 1,
      onePickPerWildcard: (['hair', 'eyes', 'fruit'] as const).every(
        (wildcard) => distinct(scenes.map((scene) => scene[wildcard])) === 1,
      ),
    })),
    seeded: presses.flat().some((scene) => scene.seed !== null),
    pressSeeds: distinct(presses.map(([first]) => first?.seed ?? null)),
  };
}

/** Queue three presses of the scene workflow and record what each scene was sent with. */
async function threePresses(page: Page, seeded: boolean, info: TestInfo): Promise<QueuedScene[][]> {
  const folder = await sceneWorkflow(page, seeded);
  try {
    const presses: QueuedScene[][] = [];
    for (let press = 0; press < 3; press++) presses.push(await queueOnce(page));
    const behavior = pressBehavior(presses);
    const log = new ConditionLog();
    behavior.presses.forEach((press, index) =>
      log.step('presses', {
        press: index + 1,
        ...press,
        seeded: presses[index]!.some((scene) => scene.seed !== null),
        seedsSoFar: distinct(presses.slice(0, index + 1).map(([first]) => first?.seed ?? null)),
      }),
    );
    await observeInstalledBehavior(info, { presses, conditions: log.conditions }, behavior);
    writeFileSync(info.outputPath('presses.json'), JSON.stringify(presses, null, 2));
    return presses;
  } finally {
    await removeWildcards(page, folder);
  }
}

test('every scene of one queued prompt shares the seed and therefore every wildcard pick', async ({
  loaded: page,
}, info) => {
  const presses = await threePresses(page, true, info);
  expectOneDrawPerPress(presses);
  expect(
    new Set(presses.map(([first]) => first?.seed)).size,
    'control after generate gives each press its own seed',
  ).toBe(3);
});

test('every scene of one queued prompt without a seed shares one wildcard draw', async ({
  loaded: page,
}, info) => {
  const presses = await threePresses(page, false, info);
  const seeds = presses.flat().map((scene) => scene.seed);
  expect(seeds).toEqual(seeds.map(() => null));
  expectOneDrawPerPress(presses);
});

/**
 * Type one prompt into ComfyUI's own text-encode node, press Queue and read the text each request
 * runs it with. Beside a Cube the press goes to SugarCubes' route, which runs the workflow itself.
 */
async function promptNodeRuns(page: Page, folder: string, cube: boolean): Promise<string[]> {
  const typed = [
    `a {${folder}/hair} haired girl, {standing|seated} // a note`,
    '**Field',
    'in a field',
    '**Tavern',
    'at a tavern table',
  ].join('\n');
  await page.evaluate(
    async ({ typed, cube }) => {
      const { app } = await import('/scripts/app.js');
      interface NativeNode {
        pos: number[];
        subgraph?: unknown;
        widgets: { name: string; value: unknown }[];
        connect(slot: number, target: NativeNode, targetSlot: number): void;
      }
      const host = app as unknown as {
        graph: { _nodes: NativeNode[]; add(node: unknown): void };
        loadGraphData(data: unknown): Promise<void>;
      };
      await host.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
      if (cube)
        await window.SugarCubes.importSugarScript(
          'use "Artificial-Sweetener/Base-Cubes/NestedSwatch.cube"',
        );
      const add = (type: string, x: number): NativeNode => {
        const node = window.LiteGraph!.createNode(type) as unknown as NativeNode;
        node.pos = [x, 600];
        host.graph.add(node);
        return node;
      };
      const image = host.graph._nodes.find((node) => node.subgraph) ?? add('EmptyImage', 0);
      image.connect(0, add('PreviewImage', 500), 0);
      add('CLIPTextEncode', 1000).widgets.find((widget) => widget.name === 'text')!.value = typed;
    },
    { typed, cube },
  );
  const texts: string[] = [];
  const listener = (response: Response) => {
    const request = response.request();
    const url = new URL(response.url()).pathname;
    if (request.method() !== 'POST' || !response.ok()) return;
    if (url.endsWith(QUEUE_PATH)) {
      const { workflow } = request.postDataJSON() as {
        workflow: { nodes: { type: string; widgets_values: unknown[] }[] };
      };
      const node = workflow.nodes.find(({ type }) => type === 'CLIPTextEncode');
      if (cube) texts.push(String(node?.widgets_values[0]));
    } else if (url === '/prompt' || url === '/api/prompt') {
      const { prompt } = request.postDataJSON() as { prompt: PromptNodes };
      const node = Object.values(prompt).find((entry) => entry.class_type === 'CLIPTextEncode');
      if (!cube) texts.push(String(node?.inputs.text));
    }
  };
  page.on('response', listener);
  try {
    await command(page, 'Comfy.QueuePrompt');
    await expect.poll(() => texts.length, { message: 'one request per scene' }).toBe(2);
  } finally {
    page.off('response', listener);
  }
  return texts;
}

test("ComfyUI's own prompt node runs one scene, its drawn choice and its wildcard on both routes", async ({
  loaded: page,
}, info) => {
  const folder = await sceneWorkflow(page, false);
  try {
    const observed: Record<string, { texts: string[]; oneDraw: boolean }> = {};
    for (const route of ['native', 'cube']) {
      const texts = await promptNodeRuns(page, folder, route === 'cube');
      const draws = texts.map((text) => [
        ...picks(text, LISTS.hair),
        ...picks(text, ['standing', 'seated']),
      ]);
      observed[route] = {
        // The draws are random, so the texts are compared with each draw's place marked.
        texts: texts.map((text) =>
          text
            .replace(new RegExp(LISTS.hair.join('|'), 'u'), '<hair>')
            .replace(/standing|seated/u, '<pose>'),
        ),
        oneDraw: distinct(draws.map(String)) === 1,
      };
    }
    await observeInstalledBehavior(info, observed, observed);
    const scenes = {
      texts: ['in a field', 'at a tavern table'].map(
        (scene) => `a <hair> haired girl, <pose>\n\n${scene}`,
      ),
      oneDraw: true,
    };
    expect(observed).toEqual({ native: scenes, cube: scenes });
  } finally {
    await removeWildcards(page, folder);
  }
});
