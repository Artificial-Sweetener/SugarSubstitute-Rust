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

/** Submit the displayed Cube through Comfy's real client and observe the native queue, observer chain and output event. */
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { test, expect } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import UPNG from 'upng-js';
import type { ComfyPromptQueueBridge } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyPromptQueueBridge.js';

interface Payload {
  workflow: Record<string, unknown>;
  output: Record<string, unknown>;
}
interface PromptClient {
  clientId: string;
  fetchApi(path: string, options?: RequestInit): Promise<Response>;
  queuePrompt(
    position: number,
    payload: unknown,
    options?: object,
  ): Promise<{
    prompt_id: string;
    accepted?: boolean;
    execution_prompt?: Record<string, { class_type: string }>;
  }>;
}
async function displayed(page: Page) {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  return page.evaluateHandle(async () => {
    const url = '/scripts/app.js';
    const { app } = (await import(url)) as {
      app: { api: PromptClient; graphToPrompt(): Promise<Payload> };
    };
    const api = app.api,
      original = api.fetchApi,
      payload = await app.graphToPrompt();
    let later: PromptClient['fetchApi'] | undefined;
    const forwarded: string[] = [];
    return {
      clientId: api.clientId,
      submit: () => api.queuePrompt(0, payload),
      clean: () => !Object.hasOwn(payload.workflow, '__sugarcubesQueueRequest'),
      async submitIndependent() {
        const temporary = api.fetchApi;
        later = function (path, options) {
          forwarded.push(path);
          return temporary.call(api, path, options);
        };
        api.fetchApi = later;
        const reply = await api.fetchApi('/prompt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: api.clientId,
            prompt: {
              A: {
                class_type: 'EmptyImage',
                inputs: { width: 16, height: 16, batch_size: 1, color: 0 },
              },
              B: { class_type: 'PreviewImage', inputs: { images: ['A', 0] } },
            },
          }),
        });
        return {
          temporaryInstalled: temporary !== original,
          status: reply.status,
          id: ((await reply.json()) as { prompt_id: string }).prompt_id,
        };
      },
      async finish() {
        const preserved = api.fetchApi === later;
        const response = await api.fetchApi('/system_stats');
        return {
          preserved,
          stats: response.status,
          forwarded,
          clean: !Object.hasOwn(payload.workflow, '__sugarcubesQueueRequest'),
        };
      },
      restore() {
        api.fetchApi = original;
      },
    };
  });
}

test('the tagged direct browser submission passes a concurrent ordinary prompt through and preserves a later transport owner', async ({
  loaded: page,
}, info) => {
  const state = await displayed(page);
  const native: string[] = [],
    direct: string[] = [];
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'POST' && path.endsWith('/prompt')) native.push(path);
    if (r.method() === 'POST' && path.endsWith('/sugarcubes/v2/executions/queue'))
      direct.push(path);
  });
  let witness: { temporaryInstalled: boolean; status: number; id: string } | undefined;
  let problem: string | undefined;
  const pattern = '**/sugarcubes/v2/executions/queue';
  await page.route(pattern, async (route) => {
    try {
      witness = await state.evaluate((s) => s.submitIndependent());
      await route.continue();
    } catch (e) {
      problem = String(e);
      await route.abort();
    }
  });
  try {
    const receipt = await state.evaluate((s) => s.submit());
    const after = await state.evaluate((s) => s.finish());
    const targeted = {
      ...after,
      forwarded: after.forwarded.filter((path) => path === '/prompt' || path === '/system_stats'),
    };
    const distinct = !!witness?.id && !!receipt.prompt_id && witness.id !== receipt.prompt_id;
    await observeInstalledBehavior(
      info,
      { native, direct, witness, receiptId: receipt.prompt_id, after, problem },
      {
        nativeCount: native.length,
        directCount: direct.length,
        distinct,
        after: targeted,
        problem,
      },
    );
    expect(
      problem,
      'S14: the unrelated native request completed while the tagged transport was installed',
    ).toBeUndefined();
    expect(
      witness,
      'S14: the original native transport enqueues the independent prompt',
    ).toMatchObject({ temporaryInstalled: true, status: 200 });
    expect(
      [receipt.accepted, direct.length, native.length, distinct],
      'S14: exactly one request reaches each native endpoint with independent job identities',
    ).toEqual([true, 1, 1, true]);
    expect(
      targeted,
      'S14: the later transport remains active for subsequent native requests and the original workflow remains untagged',
    ).toMatchObject({
      preserved: true,
      stats: 200,
      clean: true,
      forwarded: ['/prompt', '/system_stats'],
    });
  } finally {
    await page.unroute(pattern);
    await state.evaluate((s) => s.restore());
    await state.dispose();
  }
});

test('the displayed Cube passes the real browser client and service metadata to its direct queue request', async ({
  loaded: page,
}, info) => {
  const state = await displayed(page);
  const restore = await page.evaluateHandle(async () => {
    const url = '/scripts/api.js';
    const { api } = await import(url);
    const names = ['authToken', 'apiKey'] as const;
    const old = names.map((key) => Object.getOwnPropertyDescriptor(api, key));
    names.forEach((key, i) =>
      Object.defineProperty(api, key, {
        configurable: true,
        value: ['compatibility-test-token', 'compatibility-test-key'][i],
      }),
    );
    return () => {
      names.forEach((key, i) => {
        if (old[i]) Object.defineProperty(api, key, old[i]!);
        else Reflect.deleteProperty(api, key);
      });
    };
  });
  try {
    const [posted, receipt] = await Promise.all([
      page.waitForRequest(
        (r) => r.method() === 'POST' && r.url().endsWith('/sugarcubes/v2/executions/queue'),
      ),
      state.evaluate((s) => s.submit()),
    ]);
    const body = posted.postDataJSON() as {
      queue: { client_id?: string };
      extra_data: {
        auth_token_comfy_org?: string;
        api_key_comfy_org?: string;
        extra_pnginfo?: { workflow?: unknown };
        sugarcubes_stack?: { order?: unknown[] };
      };
    };
    const expectedClient = await state.evaluate((s) => s.clientId);
    const outcome = {
      clientMatches: !!expectedClient && expectedClient === body.queue.client_id,
      tokenMatches: body.extra_data.auth_token_comfy_org === 'compatibility-test-token',
      keyMatches: body.extra_data.api_key_comfy_org === 'compatibility-test-key',
      stack: body.extra_data.sugarcubes_stack?.order?.length,
      accepted: receipt.accepted,
    };
    await observeInstalledBehavior(
      info,
      { expectedClient, sentClient: body.queue.client_id, outcome },
      outcome,
    );
    expect(
      outcome,
      'P17: the request for the single displayed Cube forwards the installed client ID and both test service metadata fields',
    ).toEqual({
      clientMatches: true,
      tokenMatches: true,
      keyMatches: true,
      stack: 1,
      accepted: true,
    });
  } finally {
    await restore.evaluate((f) => f());
    await restore.dispose();
    await state.dispose();
  }
});

test('the installed queuePrompt observer chain sees native acceptance and rejection once and preserves the later wrapper after disposal', async ({
  loaded: page,
}, info) => {
  const result = await page.evaluate(async () => {
    const url = '/scripts/api.js';
    const { api } = (await import(url)) as { api: PromptClient };
    const module =
      '/extensions/SugarCubes/comfyui/ui/execution/infrastructure/ComfyPromptQueueBridge.js';
    const { ComfyPromptQueueBridge: Bridge } = (await import(module)) as {
      ComfyPromptQueueBridge: typeof ComfyPromptQueueBridge;
    };
    const original = api.queuePrompt,
      phases: string[] = [],
      receipts: string[] = [],
      errors: string[] = [];
    const bridge = new Bridge({
      api,
      transform: async (payload) => ({ payload }),
      observer: {
        logger: { error: (...args) => errors.push(String(args[0])) },
        capture: () => {
          phases.push('captured');
          return {
            prepared: () => phases.push('prepared'),
            accepted(value) {
              phases.push('accepted');
              receipts.push(String((value as { prompt_id: string }).prompt_id));
            },
            rejected: () => phases.push('rejected'),
            cancelled: () => phases.push('cancelled'),
          };
        },
      },
    });
    bridge.install();
    const installed = api.queuePrompt;
    let calls = 0;
    const later: PromptClient['queuePrompt'] = (...args) => {
      calls++;
      return installed.call(api, ...args);
    };
    api.queuePrompt = later;
    const payload = (height: number) => ({
      workflow: { version: 0.4, nodes: [], links: [] },
      output: {
        A: { class_type: 'EmptyImage', inputs: { width: 16, height, batch_size: 1, color: 0 } },
        B: { class_type: 'PreviewImage', inputs: { images: ['A', 0] } },
      },
    });
    try {
      const accepted = await api.queuePrompt(0, payload(16));
      let rejected = false;
      try {
        await api.queuePrompt(0, payload(-8));
      } catch {
        rejected = true;
      }
      bridge.dispose();
      const retained = api.queuePrompt === later;
      const following = await api.queuePrompt(0, payload(16));
      return {
        phases,
        matched: receipts.length === 1 && receipts[0] === accepted.prompt_id,
        rejected,
        retained,
        calls,
        distinct: !!following.prompt_id && following.prompt_id !== accepted.prompt_id,
        errors,
      };
    } finally {
      bridge.dispose();
      api.queuePrompt = original;
    }
  });
  await observeInstalledBehavior(info, result, result);
  expect(
    result,
    'S15: accepted and rejected native callbacks are isolated, the retired observer stays silent and the next host wrapper still receives submissions',
  ).toEqual({
    phases: ['captured', 'prepared', 'accepted', 'captured', 'prepared', 'rejected'],
    matched: true,
    rejected: true,
    retained: true,
    calls: 3,
    distinct: true,
    errors: [],
  });
});

interface OutputEvent {
  prompt_id: string | null;
  node_id: string | null;
  list_index: number | null;
  cube_id: string;
  instance_alias: string;
  artifacts: { filename: string; width: number; height: number }[];
}
test('the real Cube output event identifies its queued prompt, executed node, list index and exact saved image', async ({
  loaded: page,
}, info) => {
  const state = await displayed(page),
    // The host answers when it has registered the observer, which a busy host does late.
    response = await page.request.post('/api/sugar-test-host/output-events', {
      timeout: OPERATION_HANG_GUARD_MS,
    });
  await expect(response).toBeOK();
  const { token, outside } = (await response.json()) as { token: string; outside: OutputEvent },
    url = '/api/sugar-test-host/output-events/' + token;
  try {
    const receipt = await state.evaluate((s) => s.submit());
    const node = Object.entries(receipt.execution_prompt ?? {}).find(
      ([, v]) => v.class_type === 'SugarCubes.CubeOutput',
    )?.[0];
    expect(
      node,
      'P25: the real queue receipt identifies the native output node actually scheduled',
    ).toBeTruthy();
    const read = async () =>
      ((await (await page.request.get(url)).json()) as OutputEvent[]).filter(
        (e) => e.instance_alias === 'Swatch',
      );
    await expect
      .poll(async () => (await read()).length, {
        message:
          'P25: the installed output observer receives one new event for the displayed Swatch',
      })
      .toBe(1);
    const [event] = await read();
    if (!event)
      throw new Error(
        'P25: the current Cube output event disappeared before its identifiers were read',
      );
    const history = async () =>
      (await (await page.request.get('/api/history/' + receipt.prompt_id)).json())[
        receipt.prompt_id
      ]?.outputs?.[node!]?.images ?? [];
    await expect.poll(async () => (await history()).length).toBe(1);
    const [file] = await history();
    const image = await page.request.get('/api/view', {
      params: { filename: file.filename, type: file.type, subfolder: file.subfolder ?? '' },
    });
    await expect(image).toBeOK();
    const saved = UPNG.decode(Uint8Array.from(await image.body()).buffer);
    const outcome = {
      matchesPrompt: event.prompt_id === receipt.prompt_id,
      matchesNode: event.node_id === node,
      listIndex: event.list_index,
      sameFile: !!file.filename && file.filename === event.artifacts[0]?.filename,
      dimensions: event.artifacts.map((a) => [a.width, a.height]),
      outside: [outside.prompt_id, outside.node_id, outside.list_index],
    };
    await observeInstalledBehavior(
      info,
      { receipt: receipt.prompt_id, node, file, event, outside },
      outcome,
    );
    expect(
      outcome,
      'P25: the callback matches the real history output and preserves null execution identifiers outside a native run',
    ).toEqual({
      matchesPrompt: true,
      matchesNode: true,
      listIndex: 0,
      sameFile: true,
      dimensions: [[saved.width, saved.height]],
      outside: [null, null, null],
    });
  } finally {
    await page.request.delete(url);
    await state.dispose();
  }
});

interface LooseNode {
  id: string | number;
  widgets?: { name: string; value: unknown }[];
  connect(slot: number, target: LooseNode, targetSlot: number): unknown;
}
test('a loose node beside the displayed Cube runs with the widget values the page shows and saves an image of exactly that size and colour', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const state = await page.evaluateHandle(async () => {
    const url = '/scripts/app.js';
    const { app } = (await import(url)) as {
      app: {
        api: PromptClient;
        graph: { add(node: LooseNode): unknown };
        graphToPrompt(): Promise<Payload>;
      };
    };
    const factory = Reflect.get(window, 'LiteGraph') as {
      createNode(type: string): LooseNode | null;
    };
    const image = factory.createNode('EmptyImage');
    const save = factory.createNode('SaveImage');
    if (!image || !save)
      throw new Error('ComfyUI did not create the loose EmptyImage and SaveImage');
    app.graph.add(image);
    app.graph.add(save);
    const set = (node: LooseNode, name: string, value: unknown) => {
      const widget = node.widgets?.find((w) => w.name === name);
      if (!widget) throw new Error('The loose node has no ' + name + ' widget');
      widget.value = value;
    };
    set(image, 'width', 48);
    set(image, 'height', 24);
    set(image, 'batch_size', 1);
    set(image, 'color', 255);
    set(save, 'filename_prefix', 'sugarcubes-loose-widget');
    image.connect(0, save, 0);
    const payload = await app.graphToPrompt();
    return {
      image: String(image.id),
      save: String(save.id),
      submit: () => app.api.queuePrompt(0, payload),
    };
  });
  try {
    const [posted, receipt] = await Promise.all([
      page.waitForRequest(
        (r) => r.method() === 'POST' && r.url().endsWith('/sugarcubes/v2/executions/queue'),
      ),
      state.evaluate((s) => s.submit()),
    ]);
    const ids = await state.evaluate((s) => ({ image: s.image, save: s.save }));
    const body = posted.postDataJSON() as {
      workflow: { nodes: { id: string | number; sugarcubes_widget_values?: unknown }[] };
    };
    const sent = body.workflow.nodes.find((n) => String(n.id) === ids.image);
    const saver = Object.entries(receipt.execution_prompt ?? {}).find(
      ([, v]) => v.class_type === 'SaveImage',
    )?.[0];
    const record = async () =>
      (
        (await (await page.request.get('/api/history/' + receipt.prompt_id)).json()) as Record<
          string,
          {
            status?: { status_str?: string };
            outputs?: Record<
              string,
              { images?: { filename: string; type: string; subfolder?: string }[] }
            >;
          }
        >
      )[receipt.prompt_id];
    await expect
      .poll(async () => (await record())?.status?.status_str, {
        message: 'the run with the loose node finishes in the native history',
      })
      .toBe('success');
    const files = (saver && (await record())?.outputs?.[saver]?.images) || [];
    const file = files[0];
    if (!file) throw new Error('The loose SaveImage left no image in the native history');
    const view = await page.request.get('/api/view', {
      params: { filename: file.filename, type: file.type, subfolder: file.subfolder ?? '' },
    });
    await expect(view).toBeOK();
    const png = UPNG.decode(Uint8Array.from(await view.body()).buffer);
    const pixels = new Uint8Array(UPNG.toRGBA8(png)[0]!);
    const blue = [0, 0, 255, 255];
    const outcome = {
      accepted: receipt.accepted,
      sent: sent?.sugarcubes_widget_values,
      images: files.length,
      named: file.filename.startsWith('sugarcubes-loose-widget'),
      size: [png.width, png.height],
      pixels: pixels.length,
      offColour: pixels.findIndex((value, channel) => value !== blue[channel % 4]),
    };
    await observeInstalledBehavior(info, { receipt: receipt.prompt_id, saver, file }, outcome);
    expect(
      outcome,
      'the widget values the page shows on the loose node reach its run by name and the saved file is 48 by 24 opaque blue',
    ).toEqual({
      accepted: true,
      sent: { width: 48, height: 24, batch_size: 1, color: 255 },
      images: 1,
      named: true,
      size: [48, 24],
      pixels: 48 * 24 * 4,
      offColour: -1,
    });
  } finally {
    await state.dispose();
  }
});

test('a direct run whose reply is lost is accepted from the native queue under the id the page named and is sent once', async ({
  loaded: page,
}, info) => {
  const state = await displayed(page);
  const route = '**/sugarcubes/v2/executions/queue';
  const sent: { id: string | undefined; status: number }[] = [];
  await page.route(route, async (routed) => {
    // The server receives and queues the run; only its reply is kept from the page.
    const reply = await routed.fetch();
    const body = routed.request().postDataJSON() as { queue?: { prompt_id?: string } };
    sent.push({ id: body.queue?.prompt_id, status: reply.status() });
    await routed.abort('failed');
  });
  try {
    const receipt = await state.evaluate((s) => s.submit());
    const named = sent[0]?.id ?? '';
    const record = async () =>
      (
        (await (await page.request.get('/api/history/' + named)).json()) as Record<
          string,
          {
            status?: { status_str?: string };
            outputs?: Record<string, { images?: unknown[] }>;
          }
        >
      )[named];
    await expect
      .poll(async () => (await record())?.status?.status_str, {
        message: 'the run the page named finishes in the native history',
      })
      .toBe('success');
    const outcome = {
      posts: sent.length,
      serverStatus: sent[0]?.status,
      namedUuid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(named),
      receiptMatches: receipt.prompt_id === named,
      accepted: receipt.accepted,
      images: Object.values((await record())?.outputs ?? {}).flatMap(
        (output) => output.images ?? [],
      ).length,
    };
    await observeInstalledBehavior(info, { sent, receipt: receipt.prompt_id }, outcome);
    expect(
      outcome,
      'the server queued the one request it received, and the page accepted that run by its id without sending another',
    ).toEqual({
      posts: 1,
      serverStatus: 200,
      namedUuid: true,
      receiptMatches: true,
      accepted: true,
      images: 1,
    });
  } finally {
    await page.unroute(route);
    await state.dispose();
  }
});
