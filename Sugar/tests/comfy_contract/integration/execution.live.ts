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
/** Prove real Comfy validation, queue tuple consumption, output attribution and image persistence. */
import { readFile } from 'node:fs/promises';
import { test, expect } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import UPNG from 'upng-js';
import type { APIRequestContext } from '@playwright/test';
import type {
  ComfyQueueApi,
  ComfyQueueJobSource,
} from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

import type { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';

test('native job detail and both cancel actions preserve a completed workflow', async ({
  loaded: page,
  request,
}) => {
  const workflow: unknown = JSON.parse(
    await readFile(new URL('../support/solid-image-workflow.json', import.meta.url), 'utf8'),
  );
  const queued = await request.post('/api/prompt', {
    data: {
      prompt: {
        '1': {
          class_type: 'EmptyImage',
          inputs: { width: 16, height: 16, batch_size: 1, color: 0 },
        },
        '2': { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
      },
      extra_data: { extra_pnginfo: { workflow } },
    },
  });
  await expect(queued).toBeOK();
  const receipt: unknown = await queued.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Missing owned prompt ID');
  const id = receipt.prompt_id;
  await expect
    .poll(async () => {
      const response = await request.get('/api/history/' + encodeURIComponent(id));
      await expect(response).toBeOK();
      const history: unknown = await response.json();
      return isRecord(history) && Object.hasOwn(history, id);
    })
    .toBe(true);
  const result = await page.evaluate(async (id) => {
    const actionModule =
      '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
    const sourceModule =
      '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
    const clientModule = '/scripts/api.js';
    const { ComfyQueueActions: Actions }: { ComfyQueueActions: typeof ComfyQueueActions } =
      await import(actionModule);
    const { ComfyQueueJobSource: Source }: { ComfyQueueJobSource: typeof ComfyQueueJobSource } =
      await import(sourceModule);
    const { api }: { api: ComfyQueueApi } = await import(clientModule);
    let changes = 0;
    const errors: string[] = [];
    const actions = new Actions(api, null, () => {
      changes++;
    });
    const source = new Source(api, (error) => errors.push(String(error)));
    const before = await actions.workflow(id);
    await actions.cancel(id);
    await actions.cancelAll([id]);
    await actions.cancelAll([]);
    await source.refresh();
    return {
      before,
      after: await actions.workflow(id),
      status: source.snapshot.jobs.find((row) => row.id === id)?.status,
      changes,
      errors,
    };
  }, id);
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(result),
  });
  expect(result).toEqual({
    before: workflow,
    after: workflow,
    status: 'completed',
    changes: 2,
    errors: [],
  });
});

test('generation queue observes the browser client execution events and restores the job workflow name', async ({
  loaded: page,
}) => {
  const workflow: unknown = JSON.parse(
    await readFile(new URL('../support/solid-image-workflow.json', import.meta.url), 'utf8'),
  );
  const observation = await page.evaluateHandle(async (workflow) => {
    const adapter = '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
    const client = '/scripts/api.js';
    const { ComfyQueueJobSource: Source }: { ComfyQueueJobSource: typeof ComfyQueueJobSource } =
      await import(adapter);
    const { api }: { api: ComfyQueueApi & { clientId: string } } = await import(client);
    if (!api.clientId) throw new Error('ComfyUI did not assign the browser a queue client id');
    const errors: string[] = [];
    const events: { type: string; id: unknown }[] = [];
    const source = new Source(api, (e) => errors.push(String(e)));
    const listener = (event: Event) =>
      events.push({
        type: event.type,
        id: (event as CustomEvent<{ prompt_id: unknown }>).detail.prompt_id,
      });
    api.addEventListener('execution_start', listener);
    api.addEventListener('execution_success', listener);
    let latest = source.snapshot;
    const unsubscribe = source.subscribe((snapshot) => {
      latest = snapshot;
    });
    const response = await api.fetchApi('/sugarcubes/v2/executions/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schema_version: 1,
        workflow,
        proximity_connections: [],
        queue: { atomic: true, client_id: api.clientId },
        extra_data: { sugarcubes_output_saving: { workflow_name: 'Compatibility queue fixture' } },
      }),
    });
    if (!response.ok) throw new Error(await response.text());
    const receipt: { prompt_id: string } = await response.json();
    return {
      read: () => ({
        events: events.filter((event) => event.id === receipt.prompt_id).map((event) => event.type),
        job: latest.jobs.find((job) => job.id === receipt.prompt_id),
        errors,
      }),
      close: () => {
        unsubscribe();
        api.removeEventListener('execution_start', listener);
        api.removeEventListener('execution_success', listener);
      },
    };
  }, workflow);
  try {
    await expect
      .poll(() => observation.evaluate((observer) => observer.read()))
      .toMatchObject({
        events: ['execution_start', 'execution_success'],
        job: { status: 'completed', workflowName: 'Compatibility queue fixture' },
        errors: [],
      });
    const settled = await observation.evaluate((observer) => observer.read());
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        events: settled.events,
        status: settled.job?.status,
        workflowName: settled.job?.workflowName,
        errors: settled.errors,
      }),
    });
  } finally {
    await observation.evaluate((observer) => observer.close());
    await observation.dispose();
  }
});

/** Queue the actual graph and retrieve only the history owned by its receipt. */
async function executedOutputs(
  request: APIRequestContext,
  workflow: unknown,
): Promise<Record<string, unknown>> {
  const enqueued = await request.post('/api/sugarcubes/v2/executions/queue', {
    data: { schema_version: 1, workflow, proximity_connections: [], queue: { atomic: true } },
  });
  await expect(enqueued).toBeOK();
  const receipt: unknown = await enqueued.json();
  expect(receipt).toMatchObject({ accepted: true, report: { execution_owner: 'sugarcubes' } });
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Missing queued prompt id');
  const id = receipt.prompt_id;
  const history = async (): Promise<unknown> => {
    const response = await request.get('/api/history/' + encodeURIComponent(id));
    await expect(response).toBeOK();
    const entries: unknown = await response.json();
    return isRecord(entries) ? entries[id] : undefined;
  };
  // The host moves a prompt from pending to running to history as one step, so a prompt in
  // neither queue list and without a history entry has failed; nothing else ends the wait.
  for (;;) {
    if ((await history()) !== undefined) break;
    const queue = await request.get('/api/queue');
    await expect(queue).toBeOK();
    const state: unknown = await queue.json();
    const items = isRecord(state) ? [state.queue_running, state.queue_pending].flat() : [];
    if (!items.some((item) => Array.isArray(item) && item[1] === id)) {
      if ((await history()) !== undefined) break;
      throw new Error('The prompt left the host queue without a history entry');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const entry = await history();
  expect(entry).toMatchObject({ status: { status_str: 'success', completed: true } });
  if (!isRecord(entry) || !isRecord(entry.outputs))
    throw new Error('Queue history lost the Cube output');
  return entry.outputs;
}

interface SwatchReading {
  readonly filename: string;
  readonly size: readonly [number, number];
  readonly firstPixel: readonly number[];
  readonly channels: number;
}

/**
 * Decode the actual image file for this specific output, compare every RGBA channel and report
 * what the host served.
 */
async function expectSwatch(
  request: APIRequestContext,
  node: unknown,
  rgba: readonly number[],
): Promise<SwatchReading> {
  if (!isRecord(node) || !Array.isArray(node.images))
    throw new Error('Missing native output image list');
  expect(node.images).toHaveLength(1);
  const image: unknown = node.images[0];
  if (!isRecord(image) || typeof image.filename !== 'string' || typeof image.type !== 'string')
    throw new Error('Cube output is missing its Comfy image descriptor');
  const response = await request.get('/api/view', {
    params: {
      filename: image.filename,
      type: image.type,
      subfolder: typeof image.subfolder === 'string' ? image.subfolder : '',
    },
  });
  await expect(response).toBeOK();
  const bytes = await response.body();
  const png = UPNG.decode(Uint8Array.from(bytes).buffer);
  expect([png.width, png.height]).toEqual([32, 16]);
  const pixels = new Uint8Array(UPNG.toRGBA8(png)[0]!);
  const mismatch = pixels.findIndex((value, channel) => value !== rgba[channel % 4]);
  if (mismatch >= 0) {
    const index = Math.floor(mismatch / 4);
    const location = '(' + (index % png.width) + ', ' + Math.floor(index / png.width) + ')';
    expect(
      Array.from(pixels.subarray(index * 4, index * 4 + 4)),
      'First divergent RGBA pixel at ' + location,
    ).toEqual(rgba);
  }
  expect(pixels.length).toBe(png.width * png.height * 4);
  return {
    filename: image.filename,
    size: [png.width, png.height],
    firstPixel: Array.from(pixels.subarray(0, 4)),
    channels: pixels.length,
  };
}

/** Attach the history keys and image files one run produced on the host. */
async function recordOutputs(
  measured: Record<string, unknown>,
  outputs: Record<string, unknown>,
  swatches: readonly SwatchReading[],
): Promise<void> {
  await test.info().attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ ...measured, outputs: Object.keys(outputs).sort(), swatches }),
  });
}

test('direct Cube queue produces the authored 32 by 16 red image in Comfy history', async ({
  request,
}) => {
  const workflow: unknown = JSON.parse(
    await readFile(new URL('../support/solid-image-workflow.json', import.meta.url), 'utf8'),
  );
  const outputs = await executedOutputs(request, workflow);
  expect(Object.keys(outputs)).toEqual(['__sugarcubes_cube_output__:1:0']);
  const swatch = await expectSwatch(
    request,
    outputs['__sugarcubes_cube_output__:1:0'],
    [255, 0, 0, 255],
  );
  await recordOutputs({}, outputs, [swatch]);
});

test('connected Cube outputs preserve link direction, pixel values and separate history identities', async ({
  request,
}) => {
  const source = [
    'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Left',
    'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Right',
    'connect Left.output.image to Right.input.image',
  ].join('\n');
  const response = await request.post('/api/sugarcubes/v2/sugarscript/compile', {
    data: { source },
  });
  await expect(response).toBeOK();
  const plan: unknown = await response.json();
  if (!isRecord(plan) || !isRecord(plan.workflow))
    throw new Error('No native workflow in compile result');
  expect(plan.workflow.links).toEqual([[1, 1, 0, 2, 0, '*']]);
  const outputs = await executedOutputs(request, plan.workflow);
  expect(Object.keys(outputs).sort()).toEqual([
    '__sugarcubes_cube_output__:1:0',
    '__sugarcubes_cube_output__:2:0',
  ]);
  const left = await expectSwatch(
    request,
    outputs['__sugarcubes_cube_output__:1:0'],
    [255, 0, 0, 255],
  );
  const right = await expectSwatch(
    request,
    outputs['__sugarcubes_cube_output__:2:0'],
    [0, 255, 255, 255],
  );
  await recordOutputs({ links: plan.workflow.links }, outputs, [left, right]);
});

interface QueuePlacementHost {
  graph: {
    _nodes: {
      id: string | number;
      type?: string;
      pos?: ArrayLike<number>;
      widgets?: { value?: unknown }[];
    }[];
    serialize(): { nodes: { id: string | number; widgets_values?: unknown[] }[] };
  };
  canvas?: { visible_area?: ArrayLike<number> };
}

test('adding a queue output places a native image loader and saves its output filename', async ({
  loaded: page,
  request,
}) => {
  const file = 'sugar-queue-output.png';
  const subfolder = 'compatibility';
  const upload = await request.post('/api/upload/image', {
    multipart: {
      image: {
        name: file,
        mimeType: 'image/png',
        buffer: await readFile(new URL('../support/opaque-source.png', import.meta.url)),
      },
      type: 'output',
      subfolder,
      overwrite: 'true',
    },
  });
  await expect(upload).toBeOK();
  expect(await upload.json()).toMatchObject({ name: file, subfolder, type: 'output' });
  const observed = await page.evaluate(
    async ({ file, subfolder }) => {
      const appUrl = '/scripts/app.js';
      const { app }: { app: QueuePlacementHost } = await import(appUrl);
      const client = '/scripts/api.js';
      const { api }: { api: ComfyQueueApi } = await import(client);
      const url = '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
      const {
        ComfyQueueActions,
      }: typeof import('../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js') =
        await import(url);
      const graph = app.graph;
      const before = new Set(graph._nodes);
      const area = app.canvas?.visible_area;
      const visible = area && Array.from(area);
      const result = new ComfyQueueActions(api, app, () => {}).addToWorkflow(
        'image',
        file,
        subfolder,
      );
      const added = graph._nodes.filter((node) => !before.has(node));
      const saved = graph.serialize();
      return {
        result,
        visible,
        added: added.map((node) => ({
          type: node.type,
          position: node.pos && Array.from(node.pos),
          selected: node.widgets?.find((widget) => typeof widget.value === 'string')?.value,
          persisted: saved.nodes.find((entry) => String(entry.id) === String(node.id))
            ?.widgets_values,
        })),
      };
    },
    { file, subfolder },
  );
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  const selected = `${subfolder}/${file} [output]`;
  expect(observed.result).toBe(true);
  expect(observed.added).toHaveLength(1);
  expect(observed.added[0]).toMatchObject({
    type: 'LoadImage',
    selected,
    persisted: expect.arrayContaining([selected]),
  });
  if (observed.visible?.length === 4 && observed.visible.every(Number.isFinite)) {
    const [x, y, width, height] = observed.visible;
    expect(observed.added[0]?.position).toEqual([x! + width! / 2, y! + height! / 2]);
  }
});

test('spatial scale discovery measures native image sizes and removes only its own queue history', async ({
  request,
}) => {
  const prefix = '/api/sugarcubes/v2/executions/spatial';
  const image = {
    class_type: 'EmptyImage',
    inputs: { width: 256, height: 192, batch_size: 1, color: 0 },
  };
  const queued = await request.post('/api/prompt', {
    data: {
      prompt: {
        '1': image,
        '2': { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
      },
    },
  });
  await expect(queued).toBeOK();
  const receipt: unknown = await queued.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Missing unrelated prompt receipt');
  const unrelatedId = receipt.prompt_id;
  const history = async () => {
    const response = await request.get('/api/history');
    await expect(response).toBeOK();
    const result: unknown = await response.json();
    if (!isRecord(result)) throw new Error('Expected native history keyed by prompt ID');
    return Object.keys(result).sort();
  };
  await expect.poll(history).toContain(unrelatedId);
  const before = await history();
  const prepared = await request.post(prefix + '/prepare', {
    data: {
      prompt: {
        '1': image,
        '2': {
          class_type: 'SaveImage',
          inputs: { images: ['1', 0], filename_prefix: 'unused' },
          _meta: { title: 'Measured output' },
        },
      },
      width_targets: [{ nodeId: '1', inputName: 'width' }],
      height_targets: [{ nodeId: '1', inputName: 'height' }],
    },
  });
  await expect(prepared).toBeOK();
  const plan: unknown = await prepared.json();
  if (!isRecord(plan) || typeof plan.token !== 'string')
    throw new Error('Missing spatial probe capture');
  const capture = prefix + '/' + encodeURIComponent(plan.token);
  try {
    expect(plan.outputs).toEqual([{ id: '2/images', label: 'Measured output · 2' }]);
    const run = await request.post(capture + '/measure', { data: { output: '2/images' } });
    await expect(run).toBeOK();
    const result: unknown = await run.json();
    const after = await history();
    await test.info().attach('native-queue-history', {
      body: JSON.stringify({ before, after }),
      contentType: 'application/json',
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({
        result,
        unrelatedRetained: after.includes(unrelatedId),
        removed: before.filter((id) => !after.includes(id)),
        added: after.filter((id) => !before.includes(id)),
      }),
      contentType: 'application/json',
    });
    expect(result).toEqual({
      scale: 1,
      inputs: [
        [128, 64],
        [192, 128],
      ],
      outputs: [
        [128, 64],
        [192, 128],
      ],
    });
    await expect.poll(history).toEqual(before);
  } finally {
    expect((await request.delete(capture)).status()).toBe(204);
  }
  expect(
    (await request.post(capture + '/measure', { data: { output: '2/images' } })).status(),
  ).toBe(422);
});

test('saved composition carries export metadata and applies color overrides only for schema one', async ({
  loaded: page,
  request,
}, info) => {
  const { workflow, source } = await page.evaluate(async () => {
    interface Saved {
      extra: {
        sugarcubes_composition: {
          schema_version: number;
          script_state?: unknown;
          field_annotations: unknown[];
          value_relations?: unknown[];
        };
      };
      nodes: { properties: { sugarcubes_cube: { instance_id: string } } }[];
    }
    const annotation = '# global_override_selection {"key":"width","selected":true}';
    const compile = await fetch('/api/sugarcubes/v2/sugarscript/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: [
          'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
          annotation,
          'set Swatch.color.Width = 32',
        ].join('\n'),
      }),
    });
    if (!compile.ok) throw new Error(await compile.text());
    const { workflow }: { workflow: Saved } = await compile.json();
    const render = await fetch('/api/sugarcubes/v2/sugarscript/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflow }),
    });
    if (!render.ok) throw new Error(await render.text());
    const { source }: { source: string } = await render.json();
    return { workflow, source };
  });
  const composition = workflow.extra.sugarcubes_composition;
  await info.attach('measured-host-state', {
    body: JSON.stringify({ composition, source }),
    contentType: 'application/json',
  });
  expect(composition).toMatchObject({
    schema_version: 1,
    field_annotations: [],
    script_state: {
      override_selections: [{ key: 'width', selected: true }],
    },
  });
  expect(source).toContain('# global_override_selection {"key":"width","selected":true}');
  const instance = workflow.nodes[0]!.properties.sugarcubes_cube.instance_id;
  const historical = structuredClone(workflow);
  const historicalComposition = historical.extra.sugarcubes_composition;
  Reflect.deleteProperty(historicalComposition, 'schema_version');
  const digest = 'ab'.repeat(32);
  historicalComposition.field_annotations = [
    {
      namespace: 'substitute.model_asset',
      endpoint: { instance_id: instance, node_symbol: 'color', input_name: 'width' },
      payload: { sha256: digest },
    },
  ];
  const rendered = await request.post('/api/sugarcubes/v2/sugarscript/render', {
    data: { workflow: historical },
  });
  await expect(rendered).toBeOK();
  const legacy: { source: string } = await rendered.json();
  await info.attach('unversioned-script', { body: legacy.source, contentType: 'text/plain' });
  expect(legacy.source).toContain('# global_override_selection {"key":"width","selected":true}');
  expect(legacy.source).toContain('set Swatch.color.Width = 32\n# sha256 ' + digest.toUpperCase());
  composition.value_relations = [
    {
      kind: 'global_override',
      key: 'color',
      value: 65280,
      targets: [{ instance_id: instance, node_symbol: 'color', input_name: 'color' }],
    },
  ];
  for (const [schema, rgba] of [
    [1, [0, 255, 0, 255]],
    [2, [255, 0, 0, 255]],
  ] as const) {
    await test.step('queue saved composition schema ' + schema, async () => {
      composition.schema_version = schema;
      const outputs = await executedOutputs(request, workflow);
      await expectSwatch(request, outputs['__sugarcubes_cube_output__:1:0'], rgba);
    });
  }
});
