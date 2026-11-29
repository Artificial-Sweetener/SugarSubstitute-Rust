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
/** Inventory every route and node the installed pack actually registered in Comfy's server. */
import { test, expect } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

test('all contributed routes, node schemas and consumed backend members survive host startup', async ({
  request,
}) => {
  const response = await request.get('/sugar-test-host/facts');
  await expect(response).toBeOK();
  const facts: unknown = await response.json();
  if (
    !isRecord(facts) ||
    !Array.isArray(facts.routes) ||
    !isRecord(facts.nodeDefinitions) ||
    !isRecord(facts.members)
  )
    throw new Error('Test host did not report its running registration tables');
  expect.soft(facts.routes).toContain('POST /sugarcubes/v2/executions/queue');
  expect.soft(facts.nodeDefinitions).toHaveProperty(['SugarCubes.CubeOutput']);
  const wireSchemas: Record<string, unknown> = {};
  for (const name of Object.keys(facts.nodeDefinitions).sort()) {
    const response = await request.get('/object_info/' + encodeURIComponent(name));
    await expect(response).toBeOK();
    const body: unknown = await response.json();
    const definition = isRecord(body) ? body[name] : null;
    if (!isRecord(definition)) throw new Error('Comfy omitted the registered schema for ' + name);
    wireSchemas[name] = {
      inputs: definition.input,
      order: definition.input_order,
      outputs: definition.output,
      names: definition.output_name,
      lists: definition.output_is_list,
      outputNode: definition.output_node,
      category: definition.category,
      display: definition.display_name,
    };
  }
  // Bind each member to the object its SugarCubes consumer actually calls.
  const inventory = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const directoryGetters = Object.values(inventory)
    .flat()
    .filter((entry) => entry.startsWith('host directory getter '))
    .map((entry) => entry.slice('host directory getter '.length));
  const membersOf = (kind: string) =>
    [
      ...new Set(
        Object.values(inventory)
          .flat()
          .filter((entry) => entry.startsWith(kind + ' '))
          .map((entry) => entry.slice(kind.length + 1)),
      ),
    ].sort();
  const consumed: Record<string, string[]> = {
    execution: ['SENSITIVE_EXTRA_DATA_KEYS', 'validate_prompt'],
    server: [
      ...new Set([
        'add_on_prompt_handler',
        'instance',
        'node_replace_manager',
        'number',
        'queue_updated',
        ...membersOf('host server startup hook'),
        ...membersOf('host server resource'),
      ]),
    ].sort(),
    userFiles: membersOf('host user file operation'),
    queue: [
      'delete_history_item',
      'delete_queue_item',
      'get_current_queue',
      'get_history',
      'mutex',
      'put',
      'queue',
      'server',
    ],
    replacements: ['apply_replacements'],
    folder_paths: [
      'annotated_filepath',
      'base_path',
      'filename_list_cache',
      'folder_names_and_paths',
      'get_filename_list',
      'get_folder_paths',
      'get_full_path',
      'get_save_image_path',
      ...new Set(directoryGetters),
      'models_dir',
    ].sort(),
  };
  const members: Record<string, Record<string, string>> = {};
  for (const [target, required] of Object.entries(consumed)) {
    const measured = facts.members[target];
    if (!isRecord(measured)) throw new Error('Invalid host member table for ' + target);
    const kinds: Record<string, string> = {};
    for (const member of required) {
      if (!Object.hasOwn(measured, member)) continue;
      const kind = measured[member];
      if (typeof kind !== 'string') throw new Error('Invalid kind for ' + target + '.' + member);
      kinds[member] = kind;
    }
    members[target] = kinds;
  }
  const snapshot = {
    routes: facts.routes,
    nodes: Object.fromEntries(Object.entries(facts.nodeDefinitions).sort()),
    wireSchemas,
    members,
  };
  expect(JSON.stringify(snapshot, null, 2)).toMatchSnapshot('backend-contract.json');
});

test('export and spatial analysis agree on legacy and current native image node schemas', async ({
  request,
}) => {
  const response = await request.get('/sugar-test-host/image-schema-consumers');
  await expect(response).toBeOK();
  const observed: unknown = await response.json();
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed, null, 2),
    contentType: 'application/json',
  });
  for (const [name, minimum] of [
    ['ImageScale', 0],
    ['ImageCrop', 1],
  ] as const) {
    expect.soft(observed).toMatchObject({
      [name]: {
        export: {
          name,
          outputs: ['IMAGE'],
          image: 'IMAGE',
          width: ['INT', { default: 512, min: minimum, max: 16384, step: 1 }],
        },
        spatial: {
          image: 'IMAGE',
          width: 'INT',
          outputs: ['IMAGE'],
          bounds: [1, 16384, 1],
          fixedFrame: name === 'ImageScale',
          outputNode: false,
        },
      },
    });
  }
});

test('SugarCubes observes completed native server startup before a page confirms an update', async ({
  request,
}) => {
  const response = await request.get('/sugar-test-host/facts');
  await expect(response).toBeOK();
  const facts = await response.json();
  await test.info().attach('measured-host-state', {
    body: JSON.stringify({ hook: facts.startupHook, events: facts.startupEvents }),
    contentType: 'application/json',
  });
  expect(
    facts.startupHook,
    'The native listening coroutine must retain the callable shape wrapped by SugarCubes on this running server',
  ).toMatchObject({
    nativeCoroutine: true,
    nativeParameters: ['self', 'addresses', 'call_on_start', 'verbose'],
    installedCoroutine: true,
  });
  expect(
    facts.startupEvents,
    'The updater must receive a successful registration report only after the native listening call returns',
  ).toEqual([
    { event: 'native listening returned' },
    { event: 'backend acknowledgement', nodesRegistered: true },
  ]);
});

test('updater notifications cross the native websocket from a worker and released listeners stay silent', async ({
  loaded: page,
  request,
}) => {
  const subscription = await page.evaluateHandle(async () => {
    const { api } = await import('/scripts/api.js');
    const url = '/extensions/SugarCubes/comfyui/ui/core/updates/SelfUpdateSource.js';
    const {
      comfySelfUpdateTransport,
    }: typeof import('../../../frontend/comfyui/ui/core/updates/SelfUpdateSource.js') =
      await import(url);
    const transport = comfySelfUpdateTransport(api);
    if (!transport) throw new Error('Comfy must provide the updater transport');
    const active: unknown[] = [],
      released: unknown[] = [];
    const stop = transport.subscribe((payload) => active.push(payload));
    const detach = transport.subscribe((payload) => released.push(payload));
    detach();
    return { active, released, stop };
  });
  try {
    const response = await request.post('/sugar-test-host/updater-sample');
    await expect(response).toBeOK();
    await expect
      .poll(() => subscription.evaluate(({ active, released }) => ({ active, released })), {
        message:
          'The installed updater receiver must get the event detail once after the backend sends it from a worker',
      })
      .toEqual({
        active: [
          {
            schema: 1,
            currentVersion: '0.0.0',
            state: 'idle',
            availableVersion: null,
            failure: null,
            notManaged: null,
            lastCheckedAt: null,
            revision: 2718,
            uncheckedSources: [],
            notice: null,
          },
        ],
        released: [],
      });
  } finally {
    await subscription.evaluate(({ stop }) => stop());
    await subscription.dispose();
  }
});

const callForms = JSON.parse(
  readFileSync(new URL('../support/backend-call-forms.json', import.meta.url), 'utf8'),
) as { case: string; declarations: string[] }[];

for (const form of callForms) {
  test(`${form.case} installed Python providers accept the argument forms declared by SugarCubes`, async ({
    request,
  }) => {
    const response = await request.get('/sugar-test-host/protocol-calls', {
      params: { case: form.case },
    });
    await expect(response).toBeOK();
    const measured: unknown = await response.json();
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(measured, null, 2),
      contentType: 'application/json',
    });
    // Source locations and signatures diagnose a rejection. Acceptance of the pack's actual call is the contract.
    await test.info().attach('measured-host-outcome', {
      body: JSON.stringify({
        call: form.case,
        accepted: measured && typeof measured === 'object' && Reflect.get(measured, 'accepted'),
      }),
      contentType: 'application/json',
    });
    expect(measured).toMatchObject(form);
    expect(
      measured,
      `Installed Comfy must accept ${form.case} as declared in ${form.declarations.join(', ')}`,
    ).toMatchObject({ accepted: true });
  });
}

test('the Comfy console replays kept lines and streams new lines only to its current listener', async ({
  loaded: page,
  request,
}) => {
  async function writeSample(): Promise<string[]> {
    const response = await request.post('/sugar-test-host/console-sample');
    await expect(response).toBeOK();
    const sample: unknown = await response.json();
    if (
      !Array.isArray(sample) ||
      sample.length !== 2 ||
      !sample.every((line): line is string => typeof line === 'string')
    )
      throw new Error('Expected two console sample lines');
    return sample;
  }
  const kept = await writeSample();
  const feed = await page.evaluateHandle(async () => {
    const { api } = await import('/scripts/api.js');
    const url = '/extensions/SugarCubes/comfyui/ui/console/ComfyLogFeed.js';
    const { ComfyLogFeed }: typeof import('../../../frontend/comfyui/ui/console/ComfyLogFeed.js') =
      await import(url);
    const reader = new ComfyLogFeed(api);
    const live: string[] = [];
    const history = await reader.open((lines) => live.push(...lines));
    return { reader, live, history };
  });
  try {
    const replay = await feed.evaluate(
      ({ history }, kept) => history.filter((line) => kept.includes(line)),
      kept,
    );
    expect(replay, 'The raw Comfy history must retain both lines in order').toEqual(kept);
    const first = await writeSample();
    await expect
      .poll(
        () =>
          feed.evaluate(({ live }, sample) => live.filter((line) => sample.includes(line)), first),
        { message: 'Comfy must stream both log lines in order' },
      )
      .toEqual(first);
    await feed.evaluate(({ reader }) => reader.close());
    const witness = await page.evaluateHandle(async () => {
      const { api } = await import('/scripts/api.js');
      const url = '/extensions/SugarCubes/comfyui/ui/console/ComfyLogFeed.js';
      const {
        ComfyLogFeed,
      }: typeof import('../../../frontend/comfyui/ui/console/ComfyLogFeed.js') = await import(url);
      const reader = new ComfyLogFeed(api);
      const lines: string[] = [];
      await reader.open((delivery) => lines.push(...delivery));
      return { reader, lines };
    });
    try {
      const afterClose = await writeSample();
      await expect
        .poll(() =>
          witness.evaluate(
            ({ lines }, sample) => lines.filter((line) => sample.includes(line)),
            afterClose,
          ),
        )
        .toEqual(afterClose);
      const released = await feed.evaluate(
        ({ live }, sample) => live.filter((line) => sample.includes(line)),
        afterClose,
      );
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({
          historyLines: replay.length,
          streamedLines: first.length,
          afterClose: released,
        }),
        contentType: 'application/json',
      });
      expect(released, 'A closed console must receive no further lines').toEqual([]);
    } finally {
      await witness.evaluate(({ reader }) => reader.close());
      await witness.dispose();
    }
  } finally {
    await feed.evaluate(({ reader }) => reader.close());
    await feed.dispose();
  }
});

test('installed queue observers retain running saves, retire exact prompt IDs and release native methods', async ({
  request,
}) => {
  const response = await request.post('/sugar-test-host/queue-observers');
  await expect(response).toBeOK();
  const observed: unknown = await response.json();
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toEqual({
    accepted: [['running'], ['cancel'], ['clear']],
    retired: ['cancel', 'clear', 'running'],
    running: 'running',
    beforeCancel: ['cancel', 'clear', 'running'],
    cancelResult: true,
    afterCancel: ['clear', 'running'],
    afterClear: ['running'],
    afterCompletion: [],
    history: ['running'],
    laterExtensionRetained: true,
    completionRestored: true,
    afterRelease: ['after-release'],
  });
});
