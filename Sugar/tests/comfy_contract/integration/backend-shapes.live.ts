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
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

const handlerSources = JSON.parse(
  readFileSync(new URL('../support/registered-route-handlers.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, string>>;
const expectedHandlers = new Map<string, string>();
for (const [source, routes] of Object.entries(handlerSources))
  for (const [route, handler] of Object.entries(routes)) {
    if (expectedHandlers.has(route)) throw new Error('Multiple historical handlers for ' + route);
    expectedHandlers.set(route, source + '#' + handler);
  }

test('all contributed routes, node schemas and consumed backend members survive host startup', async ({
  request,
}) => {
  const response = await request.get('/api/sugar-test-host/facts');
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
    const response = await request.get('/api/object_info/' + encodeURIComponent(name));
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
      ...new Set([
        ...callForms.filter((form) => form.receiver === 'queue').map((form) => form.member),
        'mutex',
        'queue',
        'server',
      ]),
    ].sort(),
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
    nodes: Object.fromEntries(Object.entries(facts.nodeDefinitions).sort()),
    wireSchemas,
    members,
  };
  await observeInstalledBehavior(
    test.info(),
    { routes: facts.routes, ...snapshot },
    {
      routes: facts.routes,
      registered: Object.keys(snapshot.nodes),
      wire: Object.keys(wireSchemas),
      members,
    },
  );
  expect.soft(facts.routes).toEqual([...expectedHandlers.keys()].sort());
  expect(JSON.stringify(snapshot, null, 2)).toMatchSnapshot('backend-contract.json');
});

test('the public API resolves to each registered SugarCubes handler with intact path parameters', async ({
  request,
  loaded: page,
}, info) => {
  const response = await request.get('/api/sugar-test-host/route-resolution');
  await expect(response).toBeOK();
  const observed: unknown = await response.json();
  if (!isRecord(observed) || !isRecord(observed.registrations) || !isRecord(observed.differences))
    throw new Error('The installed router probe did not return its resolution evidence');
  const routes = Object.keys(observed.registrations).sort();
  const registrationChanges: Record<string, { expected: string | null; observed: string | null }> =
    {};
  for (const route of new Set([...expectedHandlers.keys(), ...routes])) {
    const location = observed.registrations[route];
    if (location !== undefined && typeof location !== 'string')
      throw new Error('Invalid installed handler for ' + route);
    const expected = expectedHandlers.get(route) ?? null;
    const current = location?.replace(/:(\d+) \((.+)\)$/, '#$2') ?? null;
    if (current !== expected) registrationChanges[route] = { expected, observed: current };
  }
  await info.attach('measured-host-state', {
    body: JSON.stringify({ ...observed, registrationChanges }),
    contentType: 'application/json',
  });
  await info.attach('measured-host-outcome', {
    body: JSON.stringify({
      routes,
      registrationChanges,
      examined: observed.examined,
      differences: observed.differences,
    }),
    contentType: 'application/json',
  });
  const status = await page.evaluate(async () => {
    const url = '/extensions/SugarCubes/comfyui/ui/core/CubeLibraryApi.js';
    const { CubeLibraryApi }: typeof import('../../../frontend/comfyui/ui/core/CubeLibraryApi.js') =
      await import(url);
    const { api } = await import('/scripts/api.js');
    const library = new CubeLibraryApi({
      getApi: () => ({ fetchApi: (path, options) => api.fetchApi(path, options) }),
    });
    const full = await library.getStatus();
    const headers = await library.getStatus({ method: 'HEAD' });
    return {
      get: {
        status: full.response.status,
        source: full.data.source,
        schema: full.data.schemaVersion,
      },
      head: { status: headers.response.status, data: headers.data },
    };
  });
  for (const attachment of ['measured-host-state', 'measured-host-outcome']) {
    await info.attach(attachment, {
      body: JSON.stringify(status),
      contentType: 'application/json',
    });
  }
  expect.soft(status).toEqual({
    get: { status: 200, source: 'SugarCubes', schema: 1 },
    head: { status: 200, data: {} },
  });
  expect
    .soft(registrationChanges, 'Each route retains its historical SugarCubes handler')
    .toEqual({});
  expect(
    observed.differences,
    'Each method and public URL must resolve to its registered handler and preserve decoded parameters',
  ).toEqual({});
});

test('a request to each recorded route under the API prefix is dispatched to its handler', async ({
  request,
}, info) => {
  const sampled = await request.get('/api/sugar-test-host/route-samples');
  await expect(sampled).toBeOK();
  const samples: unknown = await sampled.json();
  if (!isRecord(samples)) throw new Error('The installed host did not return its route samples');
  const differences: Record<string, unknown> = {};
  let examined = 0;
  for (const [route, expected] of [...expectedHandlers].sort()) {
    const [method = '', template = ''] = route.split(' ');
    const declared = samples[route];
    const parameters: Record<string, string> = {};
    const path = template.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = isRecord(declared) ? declared[name] : undefined;
      parameters[name] = typeof value === 'string' ? value : 'sample ' + name;
      return encodeURIComponent(parameters[name]);
    });
    // Every recorded GET handler also answers HEAD under /api.
    const prefix = '/api';
    for (const verb of method === 'GET' ? ['GET', 'HEAD'] : [method]) {
      const response = await request.fetch(prefix + path, {
        method: verb,
        headers: { 'X-Sugar-Test-Dispatch': '1' },
        failOnStatusCode: false,
        maxRedirects: 0,
      });
      examined += 1;
      const header = response.headers()['x-sugar-test-dispatched'];
      const report: unknown = header === undefined ? null : JSON.parse(header);
      const reached =
        isRecord(report) && typeof report.handler === 'string'
          ? report.handler.replace(/:(\d+) \((.+)\)$/, '#$2')
          : null;
      const observed = {
        status: response.status(),
        handler: reached,
        resource: isRecord(report) ? report.resource : null,
        parameters: isRecord(report) ? report.parameters : null,
      };
      const wanted = { status: 200, handler: expected, resource: prefix + template, parameters };
      if (JSON.stringify(observed) !== JSON.stringify(wanted))
        differences[`${route} | ${verb} ${prefix}${path}`] = { expected: wanted, observed };
    }
  }
  for (const attachment of ['measured-host-state', 'measured-host-outcome'])
    await info.attach(attachment, {
      body: JSON.stringify({ routes: expectedHandlers.size, examined, differences }),
      contentType: 'application/json',
    });
  expect(
    differences,
    'Each request must reach the handler recorded for its route with its decoded parameters',
  ).toEqual({});
});

test('export and spatial analysis agree on legacy and current native image node schemas', async ({
  loaded: page,
}) => {
  const [observed, objectInfo] = await page.evaluate(async () => {
    const read = async (path: string): Promise<unknown> => {
      const response = await fetch(path);
      if (!response.ok)
        return { path, status: response.status, body: (await response.text()).slice(0, 1500) };
      return response.json();
    };
    return Promise.all([
      read('/api/sugar-test-host/image-schema-consumers'),
      read('/api/object_info/ImageScale'),
    ]);
  });
  const native = isRecord(objectInfo) ? objectInfo.ImageScale : undefined;
  const keys = [
    'output_is_list',
    'output_name',
    'name',
    'display_name',
    'category',
    'python_module',
    'description',
    'output_node',
    'experimental',
    'deprecated',
    'api_node',
  ];
  const hostMetadata = isRecord(native)
    ? Object.fromEntries(
        keys.filter((key) => Object.hasOwn(native, key)).map((key) => [key, native[key]]),
      )
    : objectInfo;
  await test.info().attach('measured-host-state', {
    body: JSON.stringify({ observed, hostMetadata }, null, 2),
    contentType: 'application/json',
  });
  if (
    !isRecord(observed) ||
    !isRecord(observed.ImageScale) ||
    !isRecord(observed.ImageScale.metadata)
  ) {
    throw new Error(
      'ImageScale export metadata is missing or malformed. See measured-host-state for the two installed responses.',
    );
  }
  const { metadata, savedMetadata } = observed.ImageScale;
  expect.soft(metadata).toEqual({
    name: 'ImageScale',
    display_name: 'Upscale Image',
    category: 'image/upscaling',
    python_module: 'nodes',
    output_is_list: [false],
    output_name: ['IMAGE'],
    output_node: false,
    description: '',
  });
  expect.soft(metadata).toEqual(hostMetadata);
  expect
    .soft(savedMetadata)
    .toEqual(Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== 'description')));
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
  const response = await request.get('/api/sugar-test-host/facts');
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
}, info) => {
  const log = new ConditionLog();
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
    const response = await request.post('/api/sugar-test-host/updater-sample');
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
            lifetime: 1_800_000_000_000,
            uncheckedSources: [],
            notice: null,
          },
        ],
        released: [],
      });
    const delivered = await subscription.evaluate(({ active, released }) => ({
      revisions: active.map((payload) =>
        typeof payload === 'object' && payload && 'revision' in payload ? payload.revision : null,
      ),
      released: released.length,
    }));
    log.step('delivery', delivered);
    // A page that stays open while the backend is replaced: the restarted backend counts its
    // revisions from one, and a reply the replaced backend produced can still arrive afterwards.
    const follower = await page.evaluateHandle(async () => {
      const { api } = await import('/scripts/api.js');
      const url = '/extensions/SugarCubes/comfyui/ui/core/updates/SelfUpdateSource.js';
      const {
        SelfUpdateSource,
        comfySelfUpdateTransport,
      }: typeof import('../../../frontend/comfyui/ui/core/updates/SelfUpdateSource.js') =
        await import(url);
      const transport = comfySelfUpdateTransport(api);
      if (!transport) throw new Error('Comfy must provide the updater transport');
      const source = new SelfUpdateSource(transport, () => undefined);
      source.start();
      return { shows: () => source.read()?.currentVersion ?? null, stop: () => source.retire() };
    });
    try {
      // Later than any real start, so the running backend's own state never outranks a sample.
      const replaced = 1_900_000_000_000;
      const restarted = replaced + 45_000;
      const received = () =>
        subscription.evaluate(({ active }) =>
          active.map((payload) =>
            typeof payload === 'object' && payload && 'revision' in payload
              ? payload.revision
              : null,
          ),
        );
      const samples = [
        { as: 'held', currentVersion: '9.9.1', revision: 2718, lifetime: replaced, shows: '9.9.1' },
        {
          as: 'restarted',
          currentVersion: '9.9.2',
          revision: 1,
          lifetime: restarted,
          shows: '9.9.2',
        },
        {
          as: 'delayed',
          currentVersion: '9.9.1',
          revision: 2719,
          lifetime: replaced,
          shows: '9.9.2',
        },
        {
          as: 'repeated',
          currentVersion: '9.9.3',
          revision: 1,
          lifetime: restarted,
          shows: '9.9.2',
        },
      ];
      for (const [index, { as, shows, ...data }] of samples.entries()) {
        await expect(await request.post('/api/sugar-test-host/updater-sample', { data })).toBeOK();
        await expect
          .poll(received, { message: `The page receives the ${as} state over the websocket` })
          .toHaveLength(index + 2);
        await expect
          .poll(() => follower.evaluate((x) => x.shows()), {
            message: `After the ${as} state the installed updater source shows ${shows}`,
          })
          .toBe(shows);
        log.step('restart', {
          [as]: data.revision,
          shows: await follower.evaluate((x) => x.shows()),
        });
      }
    } finally {
      await follower.evaluate((x) => x.stop());
      await follower.dispose();
    }
    await observeInstalledBehavior(
      info,
      { delivered, conditions: log.conditions },
      { deliveries: delivered.revisions.length, released: delivered.released },
    );
  } finally {
    await subscription.evaluate(({ stop }) => stop());
    await subscription.dispose();
  }
});

const callForms = JSON.parse(
  readFileSync(new URL('../support/backend-call-forms.json', import.meta.url), 'utf8'),
) as { case: string; receiver: string; member: string; declarations: string[] }[];

for (const form of callForms) {
  test(`${form.case} installed Python providers accept the argument forms declared by SugarCubes`, async ({
    request,
  }) => {
    const response = await request.get('/api/sugar-test-host/protocol-calls', {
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
    const response = await request.post('/api/sugar-test-host/console-sample');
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
    const refused: string[] = [];
    const reader = new ComfyLogFeed(api, (error) => refused.push(String(error)));
    const live: string[] = [];
    reader.open((lines) => live.push(...lines));
    return { reader, live, refused };
  });
  try {
    const shown = (sample: string[]) =>
      feed.evaluate(({ live }, sample) => live.filter((line) => sample.includes(line)), sample);
    await expect
      .poll(() => shown(kept), {
        message: 'The raw Comfy history must retain both lines in order',
      })
      .toEqual(kept);
    const replay = await shown(kept);
    expect(
      await feed.evaluate(({ refused }) => refused),
      'Comfy must accept the page as a reader of its output',
    ).toEqual([]);
    const first = await writeSample();
    await expect
      .poll(() => shown(first), { message: 'Comfy must stream both log lines in order' })
      .toEqual(first);
    await feed.evaluate(({ reader }) => reader.close());
    const witness = await page.evaluateHandle(async () => {
      const { api } = await import('/scripts/api.js');
      const url = '/extensions/SugarCubes/comfyui/ui/console/ComfyLogFeed.js';
      const {
        ComfyLogFeed,
      }: typeof import('../../../frontend/comfyui/ui/console/ComfyLogFeed.js') = await import(url);
      const reader = new ComfyLogFeed(api, () => undefined);
      const lines: string[] = [];
      reader.open((delivery) => lines.push(...delivery));
      return { reader, lines };
    });
    try {
      await expect
        .poll(() => witness.evaluate(({ lines }) => lines.length), {
          message: 'The second reader must receive the kept output before anything new is written',
        })
        .toBeGreaterThan(0);
      const afterClose = await writeSample();
      await expect
        .poll(() =>
          witness.evaluate(
            ({ lines }, sample) => lines.filter((line) => sample.includes(line)),
            afterClose,
          ),
        )
        .toEqual(afterClose);
      const released = await shown(afterClose);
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
  const response = await request.post('/api/sugar-test-host/queue-observers');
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
    legacySnapshot: ['cancel', 'clear', 'running'],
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

test('the Comfy client previews output naming without changing the saved policy and honors library method overrides', async ({
  loaded: page,
}, info) => {
  const requests: { method: string; path: string; status: number }[] = [];
  page.on('response', (response) => {
    const request = response.request();
    if (request.headers()['x-sugarcubes-contract'] !== 'output-policy') return;
    const path = new URL(response.url()).pathname;
    requests.push({ method: request.method(), path, status: response.status() });
  });
  const outcome = await page.evaluate(async () => {
    const { api } = await import('/scripts/api.js');
    const root = '/extensions/SugarCubes/comfyui/ui/';
    const { CubeLibraryApi }: typeof import('../../../frontend/comfyui/ui/core/CubeLibraryApi.js') =
      await import(root + 'core/CubeLibraryApi.js');
    const {
      OutputSavingClient,
    }: typeof import('../../../frontend/comfyui/ui/output_saving/OutputSavingClient.js') =
      await import(root + 'output_saving/OutputSavingClient.js');
    const library = new CubeLibraryApi({
      getApi: () => ({
        fetchApi: (path, options) => {
          const headers = new Headers(options?.headers);
          headers.set('X-SugarCubes-Contract', 'output-policy');
          return api.fetchApi(path, { ...options, headers });
        },
      }),
    });
    const saving = new OutputSavingClient(library);
    const initial = await saving.load();
    const pattern = 'compatibility-preview/{workflow}/{source}';
    const proposed = {
      ...initial.preferences,
      organization: { ...initial.preferences.organization, path_pattern: pattern },
    };
    const preview = await saving.preview(proposed, new AbortController().signal);
    const saved = await saving.load();
    const current = await library.getIdentityPolicy();
    const override = await library.updateIdentityPolicy(null, { method: 'GET' });
    return {
      rendered: preview.examplePath.replaceAll('\\', '/').includes('compatibility-preview/'),
      retained: JSON.stringify(initial.preferences) === JSON.stringify(saved.preferences),
      overrideRead:
        current.response.status === 200 &&
        typeof current.data.has_claimed_github_owner === 'boolean' &&
        override.response.status === 200 &&
        JSON.stringify(current.data) === JSON.stringify(override.data),
    };
  });
  const measured = { requests, ...outcome };
  await info.attach('measured-host-state', {
    body: JSON.stringify(measured, null, 2),
    contentType: 'application/json',
  });
  const addressed = requests.map((request) => ({
    ...request,
    path: request.path.replace(/^\/api(?=\/sugarcubes\/)/, ''),
  }));
  expect({ ...outcome, requests: addressed }).toEqual({
    requests: [
      { method: 'GET', path: '/sugarcubes/output-saving/settings', status: 200 },
      { method: 'POST', path: '/sugarcubes/output-saving/preview', status: 200 },
      { method: 'GET', path: '/sugarcubes/output-saving/settings', status: 200 },
      { method: 'GET', path: '/sugarcubes/identity_policy', status: 200 },
      { method: 'GET', path: '/sugarcubes/identity_policy', status: 200 },
    ],
    rendered: true,
    retained: true,
    overrideRead: true,
  });
});
