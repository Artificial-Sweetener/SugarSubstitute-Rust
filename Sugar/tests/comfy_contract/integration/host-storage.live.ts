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
/** Verify project storage and the Comfy readiness response consumed by the editor companion. */
import {
  LINKED_IMAGES_WORKFLOW,
  command,
  loadWorkflow,
  setting,
} from '../support/NativeWorkflow.js';
import { test, expect } from '../support/LiveComfy.js';
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyProjectFiles } from '../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { createConnection } from 'node:net';
import { runCompanionReadinessTests } from '../../../scripts/compatibility/gimp-readiness.js';
import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ComfyWildcardFiles } from '../../../frontend/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';

test('project files preserve Unicode, bytes and move conflicts in native per-user storage', async ({
  loaded: page,
}, info) => {
  const outcome = await page.evaluate(
    async (browser) => {
      const path = '/extensions/SugarCubes/comfyui/ui/projects/infrastructure/ComfyProjects.js';
      const mod: { ComfyProjectFiles: typeof ComfyProjectFiles } = await import(path);
      const { api } = await import('/scripts/api.js');
      const files = new mod.ComfyProjectFiles(
        (url, options) => api.fetchApi(url, options),
        () => undefined,
      );
      const first = browser + '/原稿.sugar';
      const second = browser + '/renamed.sugar';
      const binary = browser + '/mask.bin';
      const sample = 'use "fixture/🍬"\n';
      await files.create(first, sample);
      await files.writeBytes(binary, new Blob([new Uint8Array([0, 128, 255])]));
      const listed = (await files.list()).map((file) => file.path);
      const moved = await files.move(first, second);
      await files.create(first, 'another script');
      const conflict = await files.move(first, second);
      const blob = await files.readBytes(binary);
      return {
        listed: listed.includes(first),
        moved,
        conflict,
        restored: await files.read(second),
        source: await files.read(first),
        bytes: blob ? Array.from(new Uint8Array(await blob.arrayBuffer())) : null,
      };
    },
    info.project.name + '-' + info.retry.toString(),
  );
  await observeInstalledBehavior(info, outcome, {
    moved: outcome.moved,
    conflict: outcome.conflict,
  });
  expect(outcome).toEqual({
    listed: true,
    source: 'another script',
    moved: 'moved',
    conflict: 'exists',
    restored: 'use "fixture/🍬"\n',
    bytes: [0, 128, 255],
  });
});

test('wildcard files preserve line breaks and distinguish create, rename conflict and deletion', async ({
  loaded: page,
}, info) => {
  const { names, ...operations } = await page.evaluate(async () => {
    const path = '/extensions/SugarCubes/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
    const module: { ComfyWildcardFiles: typeof ComfyWildcardFiles } = await import(path);
    const { api } = await import('/scripts/api.js');
    const files = new module.ComfyWildcardFiles((url, init) => api.fetchApi(url, init));
    const id = crypto.randomUUID();
    const first = id + '/flowers.txt',
      second = id + '/moved.txt';
    // After each operation, the names the host lists in this run's own folder.
    const names: Record<string, unknown>[] = [];
    const listed = async (operation: string, asked: string, result: unknown) => {
      const held = (await files.list())
        .map((file) => file.path)
        .filter((name) => name.startsWith(id + '/'))
        .map((name) => name.slice(id.length + 1))
        .sort();
      names.push({ operation, asked: asked.slice(id.length + 1), result, listed: held });
    };
    const created = await files.create(first, 'rose\n紫苑\n');
    await listed('create', first, created);
    const duplicate = await files.create(first, 'replacement');
    await listed('create', first, duplicate);
    const moved = await files.rename(first, second);
    await listed('rename', second, moved);
    const saved = await files.read(second);
    await listed('read', second, saved);
    await listed('create', first, await files.create(first, 'spare'));
    const conflict = await files.rename(first, second);
    await listed('rename', second, conflict);
    await files.delete(second);
    await listed('delete', second, await files.read(second));
    await files.delete(first);
    await listed('delete', first, await files.read(first));
    const deleted = await files.read(second);
    return { created, duplicate, moved, saved, conflict, deleted, names };
  });
  const log = new ConditionLog();
  for (const step of names) log.step('names', step);
  await observeInstalledBehavior(info, { conditions: log.conditions }, operations);
  expect(operations).toEqual({
    created: 'created',
    duplicate: 'exists',
    moved: 'renamed',
    saved: 'rose\n紫苑\n',
    conflict: 'exists',
    deleted: null,
  });
});

test('GIMP companion accepts the real loopback readiness response within its byte and time limits', async ({
  baseURL,
}) => {
  if (!baseURL) throw new Error('Comfy origin missing');
  const endpoint = new URL(baseURL);
  const wire = await new Promise<Buffer>((resolve, reject) => {
    const socket = createConnection(Number(endpoint.port), endpoint.hostname);
    const chunks: Buffer[] = [];
    let size = 0;
    const deadline = setTimeout(
      () => socket.destroy(new Error('Readiness exceeded three seconds')),
      3000,
    );
    socket.on('connect', () =>
      socket.write(
        'GET /api/system_stats HTTP/1.0\r\nHost: ' +
          endpoint.host +
          '\r\nConnection: close\r\n\r\n',
      ),
    );
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 65536)
        socket.destroy(new Error(`Comfy readiness exceeded 65536 wire bytes at ${size}`));
      else chunks.push(chunk);
    });
    socket.once('end', () => resolve(Buffer.concat(chunks)));
    socket.once('error', reject);
    socket.once('close', () => clearTimeout(deadline));
  });
  expect(wire.length).toBeLessThanOrEqual(65536);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(wire);
  const headerEnd = text.indexOf('\r\n\r\n');
  expect(headerEnd, 'Comfy readiness response must include a complete HTTP header').toBeGreaterThan(
    0,
  );
  expect(text.slice(0, headerEnd).split('\r\n')[0], 'Comfy readiness HTTP status').toMatch(
    /^HTTP\/1\.[01] 200 /,
  );
  const facts: unknown = JSON.parse(text.slice(headerEnd + 4));
  const kind = (value: unknown) =>
    Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  expect(
    {
      system: kind(isRecord(facts) ? facts.system : undefined),
      devices: kind(isRecord(facts) ? facts.devices : undefined),
    },
    '/api/system_stats JSON consumed by the GIMP companion',
  ).toEqual({ system: 'object', devices: 'array' });
  const stdout = await runCompanionReadinessTests(baseURL);
  expect(stdout, 'The native companion must admit the installed ComfyUI endpoint').toContain(
    '1 passed',
  );
});

test('the projects folder returned to the desktop contains the file saved by the active Comfy user', async ({
  request,
}, info) => {
  const response = await request.get('/api/sugarcubes/projects/folder');
  await expect(response).toBeOK();
  const result: unknown = await response.json();
  if (!isRecord(result) || typeof result.folder !== 'string' || !isAbsolute(result.folder))
    throw new Error(
      'The projects-folder endpoint must return an absolute folder for the requesting user.',
    );
  const name = 'native-user-' + randomUUID() + '.sugar';
  const url = '/api/userdata/' + encodeURIComponent('projects/' + name);
  const content = 'native folder proof Ω\n' + name;
  const saved = await request.post(url, {
    data: content,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  await expect(saved).toBeOK();
  try {
    const bytes = await readFile(join(result.folder, name));
    expect(bytes).toEqual(Buffer.from(content, 'utf8'));
    await observeInstalledBehavior(
      info,
      { name, content, stored: bytes.toString('utf8') },
      { matches: bytes.equals(Buffer.from(content, 'utf8')) },
    );
  } finally {
    await expect(await request.delete(url)).toBeOK();
  }
});

test(
  'opening a SugarCubes project selects its native tab and discarding it removes only that tab',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const trials = [];
    for (const nodes2 of [false, true]) {
      await setting(page, 'Comfy.VueNodes.Enabled', nodes2);
      await loadWorkflow(page);
      const header = page.getByTestId('node-header-1');
      if (nodes2) await expect(header).toBeVisible();
      else await expect(header).toBeHidden();
      const mounted = await header.isVisible();
      const title = 'compat-project-' + randomUUID();
      const result = await page.evaluate(async (name) => {
        const { app } = await import('/scripts/app.js');
        const modulePath =
          '/extensions/SugarCubes/comfyui/ui/projects/infrastructure/ComfyProjects.js';
        const {
          ComfyProjectWorkflows,
        }: typeof import('../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js') =
          await import(modulePath);
        const host = app as typeof app & {
          extensionManager: {
            workflow: {
              activeWorkflow: unknown;
              openWorkflows: unknown[];
              getWorkflowByPath(path: string): unknown;
            };
          };
        };
        const adapter = new ComfyProjectWorkflows({
          app,
          prepareScript: async () => () => undefined,
          captureInputs: async (payload) => payload,
        });
        const store = host.extensionManager.workflow;
        const priorRows = store.openWorkflows.slice();
        const before = store.activeWorkflow;
        const priorName = adapter.activeName();
        const originalGraph = JSON.stringify(app.graph.serialize());
        const priorTabs = adapter.openNames();
        const observed: { name?: string | null; opened?: boolean; distinct?: boolean } = {};
        const failure = new Error('Controlled build failure');
        try {
          await adapter.openWorkflow(name, () => {
            observed.name = adapter.activeName();
            observed.opened = adapter.openNames().includes(name);
            observed.distinct = host.extensionManager.workflow.activeWorkflow !== before;
            throw failure;
          });
        } catch (cause: unknown) {
          if (cause !== failure) throw cause;
        }
        return {
          observed,
          sameDocument: store.activeWorkflow === before,
          sameRows:
            store.openWorkflows.length === priorRows.length &&
            priorRows.every((row, index) => store.openWorkflows[index] === row),
          removed: !store.getWorkflowByPath('workflows/' + name + '.json'),
          priorName,
          priorTabs,
          active: adapter.activeName(),
          tabs: adapter.openNames(),
          originalGraph,
          rolledBackGraph: JSON.stringify(app.graph.serialize()),
        };
      }, title);
      trials.push({ title, mounted, ...result });
      expect(result).toMatchObject({ sameDocument: true, sameRows: true, removed: true });
      expect(result.observed).toEqual({ name: title, opened: true, distinct: true });
      expect(result.tabs).toEqual(result.priorTabs);
      expect(result.active).toBe(result.priorName);
      expect(result.rolledBackGraph).toBe(result.originalGraph);
    }
    await observeInstalledBehavior(info, { trials }, { restored: trials.length });
  },
);

/** Put the recipe in a valid text chunk in a one-pixel PNG. */
function workflowPng(keyword: 'workflow' | 'sugar_script', source: string): number[] {
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2RkAAAAASUVORK5CYII=',
    'base64',
  );
  const text = Buffer.from('tEXt' + keyword + '\0' + source, 'latin1');
  const chunk = Buffer.alloc(text.length + 8);
  chunk.writeUInt32BE(text.length - 4, 0);
  text.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(text), chunk.length - 4);
  return [...image.subarray(0, -12), ...chunk, ...image.subarray(-12)];
}

test(
  'Recipe PNG and SugarScript drops build in new tabs in both native renderers',
  { tag: '@browser' },
  async ({ loaded: page, request }) => {
    const script = 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Added\n';
    const legacy = await request.post('/api/sugarcubes/v2/sugarscript/compile', {
      data: { source: script },
    });
    await expect(legacy).toBeOK();
    const projected = (await legacy.json()) as { workflow: unknown };
    const files = [
      { extension: 'sugar', contents: script, cube: true },
      { extension: 'png', contents: workflowPng('sugar_script', script), cube: true },
      {
        extension: 'png',
        contents: workflowPng('workflow', JSON.stringify(LINKED_IMAGES_WORKFLOW)),
        cube: false,
      },
      {
        extension: 'png',
        contents: workflowPng('workflow', JSON.stringify(projected.workflow)),
        cube: true,
      },
    ];
    const openings = [];
    for (const nodes2 of [false, true]) {
      await setting(page, 'Comfy.VueNodes.Enabled', nodes2);
      await loadWorkflow(page);
      const header = page.getByTestId('node-header-1');
      if (nodes2) await expect(header).toBeVisible();
      else await expect(header).toBeHidden();
      const mounted = await header.isVisible();
      await setting(page, 'Comfy.Workflow.WorkflowTabsPosition', 'Topbar');
      for (const destination of ['canvas', 'native', 'tabs']) {
        await page.evaluate(
          (enabled) => window.SugarCubes.setSubstituteFrame(enabled),
          destination === 'tabs',
        );
        for (const [sample, { extension, contents, cube }] of files.entries()) {
          const title = 'compat-recipe-' + randomUUID();
          if (destination === 'tabs')
            await expect(
              page.locator('[data-sc-workflow-tab]:not([aria-selected=true])').first(),
            ).toBeAttached();
          const drop = await page.evaluateHandle(
            async ({ title, extension, contents, destination }) => {
              const { app } = await import('/scripts/app.js');
              const host = app as typeof app & {
                extensionManager: { workflow: { openWorkflows: object[]; activeWorkflow: object } };
              };
              const store = host.extensionManager.workflow;
              const previous = store.openWorkflows.slice();
              const tabs = Array.from(
                document.querySelectorAll<HTMLElement>('[data-sc-workflow-tab]'),
              );
              const index = tabs.findIndex(
                (tab, i) =>
                  tab.getAttribute('aria-selected') !== 'true' &&
                  previous[i] !== store.activeWorkflow,
              );
              const target =
                destination === 'canvas'
                  ? document.querySelector('#graph-canvas')
                  : destination === 'native'
                    ? document.querySelector('.workflow-tab')
                    : tabs[index];
              const anchor = previous[index];
              if (destination === 'tabs') {
                if (!anchor || tabs.length !== previous.length)
                  throw new Error('Inactive destination unavailable');
                target?.scrollIntoView({
                  block: 'nearest',
                  inline: 'nearest',
                  behavior: 'instant',
                });
              }
              if (!target)
                throw new Error(`The workflow drop destination ${destination} was not mounted.`);
              const rect = target.getBoundingClientRect();
              const transfer = new DataTransfer();
              transfer.items.add(
                new File(
                  [typeof contents === 'string' ? contents : Uint8Array.from(contents)],
                  title + '.' + extension,
                  { type: extension === 'png' ? 'image/png' : 'text/plain' },
                ),
              );
              for (const event of ['dragover', 'drop']) {
                target.dispatchEvent(
                  new DragEvent(event, {
                    bubbles: true,
                    cancelable: true,
                    dataTransfer: transfer,
                    clientX: rect.left + Math.min(10, rect.width / 4),
                    clientY: rect.top + rect.height / 2,
                  }),
                );
              }
              return {
                count: previous.length,
                read: () => {
                  const open = store.openWorkflows;
                  const imported = open.indexOf(store.activeWorkflow);
                  return {
                    originals: previous.every(
                      (tab, i) => open.filter((w) => w !== store.activeWorkflow)[i] === tab,
                    ),
                    destination:
                      destination === 'tabs'
                        ? open[imported + 1] === anchor
                        : imported === previous.length,
                  };
                },
              };
            },
            { title, extension, contents, destination },
          );
          const before = await drop.evaluate((state) => state.count);
          const read = () =>
            page.evaluate(async () => {
              const { app } = await import('/scripts/app.js');
              const host = app as typeof app & {
                extensionManager: {
                  workflow: { activeWorkflow: { filename: string }; openWorkflows: unknown[] };
                };
              };
              const store = host.extensionManager.workflow;
              const graph = JSON.parse(JSON.stringify(app.graph.serialize())) as {
                nodes: { type: string; properties?: { sugarcubes_kind?: string } }[];
              };
              return {
                title: store.activeWorkflow.filename,
                count: store.openWorkflows.length,
                cube: graph.nodes.some((node) => node.properties?.sugarcubes_kind === 'cube'),
                built: graph.nodes.length > 0,
              };
            });
          const expected = { title, count: before + 1, cube, built: true };
          await expect.poll(read).toEqual(expected);
          const actual = await read();
          expect(actual).toEqual(expected);
          const placement = await drop.evaluate((state) => state.read());
          await drop.dispose();
          expect(placement).toEqual({ originals: true, destination: true });
          openings.push({
            placement,
            nodes2,
            mounted,
            destination,
            sample,
            extension,
            before,
            expected,
            actual,
          });
        }
      }
    }
    await observeInstalledBehavior(test.info(), { openings }, { opened: openings.length });
    expect(openings).toHaveLength(24);
  },
);

test(
  'Save as in the Substitute frame preserves the original file and reopens the linked graph from its copy',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const original = 'Sugar canary original ' + randomUUID();
    const copy = 'Sugar canary copy ' + randomUUID();
    const fileUrl = (name: string) =>
      '/api/userdata/' + encodeURIComponent('workflows/' + name + '.json');
    const frameMenu = page.locator('header.sc-substitute-frame [aria-label="Application menu"]');
    const saveUnder = async (name: string) => {
      await frameMenu.click();
      await page.getByRole('menuitem', { name: 'Save as', exact: true }).click();
      const filename = page.getByRole('dialog').getByRole('textbox');
      await expect(
        filename,
        'Comfy opens its filename prompt after the frame dispatches Save as',
      ).toBeVisible();
      await filename.fill(name);
      await filename.press('Enter');
      await expect
        .poll(async () => (await request.get(fileUrl(name))).status(), {
          message: 'Comfy persists the workflow under the entered name',
        })
        .toBe(200);
      return (await request.get(fileUrl(name))).text();
    };
    const expected = {
      nodes: [
        [1, 'EmptyImage'],
        [2, 'ImageInvert'],
      ],
      links: [[1, 1, 0, 2, 0, 'IMAGE']],
    };
    const graphShape = (graph: { nodes: { id: number; type: string }[]; links: unknown[] }) => ({
      nodes: graph.nodes.map(({ id, type }) => [id, type]),
      links: graph.links,
    });
    await page.evaluate(async (graph) => {
      const { app } = await import('/scripts/app.js');
      await (app as unknown as { loadGraphData(value: unknown): Promise<void> }).loadGraphData(
        graph,
      );
      window.SugarCubes.setSubstituteFrame(true);
    }, LINKED_IMAGES_WORKFLOW);
    try {
      const before = await saveUnder(original);
      expect(
        graphShape(JSON.parse(before)),
        'The original file contains both linked nodes',
      ).toEqual(expected);
      const stored = await saveUnder(copy);
      const saved = graphShape(JSON.parse(stored));
      await info.attach('measured-host-state', {
        body: JSON.stringify({ saved }),
        contentType: 'application/json',
      });
      expect(
        saved,
        'The new file preserves the native node types and the directed image link',
      ).toEqual(expected);
      const remaining = await request.get(fileUrl(original));
      await expect(remaining, 'The original file remains available after Save as').toBeOK();
      expect(await remaining.text(), 'Save as leaves the original file contents intact').toBe(
        before,
      );
      await command(page, 'Comfy.NewBlankWorkflow');
      const reopened = await page.evaluate(
        async ({ name, source }) => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            handleFile(file: File): Promise<void>;
            graph: { serialize(): { nodes: { id: number; type: string }[]; links: unknown[] } };
          };
          if (host.graph.serialize().nodes.length)
            throw new Error('The blank workflow must start empty before reopening the copy');
          await host.handleFile(new File([source], name + '.json', { type: 'application/json' }));
          return host.graph.serialize();
        },
        { name: copy, source: stored },
      );
      const restored = graphShape(reopened);
      await info.attach('measured-host-state', {
        body: JSON.stringify({ restored }),
        contentType: 'application/json',
      });
      expect(
        restored,
        'Comfy restores both nodes and the same link when it opens the saved file',
      ).toEqual(expected);
    } finally {
      await request.delete(fileUrl(copy));
      await request.delete(fileUrl(original));
    }
  },
);

test('switching the saved workflow view updates its root document and keeps native undo depth', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const measured = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const module =
      '/extensions/SugarCubes/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js';
    const {
      ComfyWorkflowChangeTracker,
    }: typeof import('../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js') =
      await import(module);
    const host = app as typeof app & {
      rootGraph: { serialize(): { extra?: { sugarcubes_view?: string } } };
      extensionManager: {
        workflow: {
          activeWorkflow: {
            changeTracker: {
              undoQueue: unknown[];
              redoQueue: unknown[];
              activeState: { extra?: { sugarcubes_view?: string } };
            };
          };
        };
      };
    };
    const tracker = host.extensionManager.workflow.activeWorkflow.changeTracker;
    const depths = () => [tracker.undoQueue?.length, tracker.redoQueue?.length];
    const errors: string[] = [];
    const writer = new ComfyWorkflowChangeTracker(app, window, (error) =>
      errors.push(String(error)),
    );
    const before = depths();
    const phases = (['masonry', 'graph'] as const).map((view) => {
      const accepted = writer.recordView(view);
      return {
        accepted,
        saved: host.rootGraph.serialize().extra?.sugarcubes_view,
        tracked: tracker.activeState.extra?.sugarcubes_view,
        depths: depths(),
      };
    });
    return { before, phases, errors };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(measured.errors).toEqual([]);
  expect(measured.before).toEqual([expect.any(Number), expect.any(Number)]);
  expect(measured.phases).toEqual(
    ['masonry', 'graph'].map((view) => ({
      accepted: true,
      saved: view,
      tracked: view,
      depths: measured.before,
    })),
  );
});

test('opening a second workflow keeps the first tab graph, saved view and undo history independent', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const first = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const path =
      '/extensions/SugarCubes/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js';
    const {
      ComfyWorkflowChangeTracker,
    }: typeof import('../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js') =
      await import(path);
    interface Tracker {
      activeState: { nodes: { title?: string }[]; extra?: { sugarcubes_view?: string } };
      initialState: unknown;
      undoQueue: unknown[];
      redoQueue: unknown[];
    }
    const store = (
      app as unknown as {
        extensionManager: { workflow: { activeWorkflow: { changeTracker: Tracker } } };
      }
    ).extensionManager.workflow;
    const tracker = store.activeWorkflow.changeTracker;
    const errors: string[] = [];
    const writer = new ComfyWorkflowChangeTracker(app, window, (error) =>
      errors.push(String(error)),
    );
    if (!writer.recordView('masonry')) throw new Error('First workflow rejected its saved view');
    const snapshot = (source: Tracker) => ({
      view: source.activeState.extra?.sugarcubes_view,
      titles: source.activeState.nodes.map((node) => node.title),
      depth: [source.undoQueue.length, source.redoQueue.length],
    });
    return { store, writer, tracker, errors, snapshot };
  });
  try {
    await page.getByRole('button', { name: 'Create a new blank workflow', exact: true }).click();
    await expect
      .poll(() =>
        first.evaluate(
          ({ store, tracker }) =>
            !!store.activeWorkflow?.changeTracker?.activeState &&
            store.activeWorkflow.changeTracker !== tracker,
        ),
      )
      .toBe(true);
    const result = await first.evaluate(({ store, tracker, writer, errors, snapshot }) => {
      const next = store.activeWorkflow.changeTracker;
      const previous = snapshot(tracker);
      const baseline = tracker.initialState;
      const nextBaseline = next.initialState;
      const nextDepth = [next.undoQueue.length, next.redoQueue.length];
      const accepted = writer.recordView('graph');
      return {
        accepted,
        previous,
        retained: snapshot(tracker),
        second: snapshot(next),
        nextDepth,
        distinctTracker: next !== tracker,
        keptBaselines: tracker.initialState === baseline && next.initialState === nextBaseline,
        errors,
      };
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(result),
      contentType: 'application/json',
    });
    expect(result.accepted).toBe(true);
    expect(result.distinctTracker).toBe(true);
    expect(result.keptBaselines).toBe(true);
    expect(result.previous).toMatchObject({ view: 'masonry', titles: ['Compatibility swatch'] });
    expect(result.retained).toEqual(result.previous);
    expect(result.second).toEqual({ view: 'graph', titles: [], depth: result.nextDepth });
    expect(result.errors).toEqual([]);
  } finally {
    await first.dispose();
  }
});

test(
  'dragging the selected frame tab reorders the native workflows and keeps its graph active',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await loadWorkflow(page);
    await page.getByRole('button', { name: 'Create a new blank workflow', exact: true }).click();
    // Session or activity observers can also repaint tabs. Record the native
    // workflow notification independently of that repaint.
    const deliveries = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const store = (
        app as unknown as {
          extensionManager: { workflow: { openWorkflows: object[]; activeWorkflow: object } };
        }
      ).extensionManager.workflow;
      const initial = [...store.openWorkflows];
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/frame/ComfyFrameWorkflowAdapter.js';
      const {
        ComfyFrameWorkflowAdapter,
      }: typeof import('../../../frontend/comfyui/ui/surface/frame/ComfyFrameWorkflowAdapter.js') =
        await import(uri);
      const proto = ComfyFrameWorkflowAdapter.prototype;
      const subscribe = proto.subscribe;
      let installed = false;
      let delivered: number | null = null;
      proto.subscribe = function (listener) {
        installed = true;
        return subscribe.call(this, () => {
          delivered = initial.indexOf(store.activeWorkflow);
          listener();
        });
      };
      return {
        read: () => ({ installed, delivered, active: initial.indexOf(store.activeWorkflow) }),
        release: () => {
          proto.subscribe = subscribe;
        },
      };
    });
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const tabs = page.locator('[aria-label="Workflows"] > [id^="sc-workflow-"]');
    await expect(
      tabs.last(),
      'the selected blank workflow is visible beside the previous tab',
    ).toBeVisible();
    await expect.poll(() => tabs.count()).toBeGreaterThanOrEqual(2);
    const tabIds = () => tabs.evaluateAll((elements) => elements.map((el) => el.id));
    const initialTabs = await tabIds();
    const previous = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const store = (
        app as unknown as {
          extensionManager: { workflow: { openWorkflows: object[]; activeWorkflow: object } };
        }
      ).extensionManager.workflow;
      const order = [...store.openWorkflows];
      const active = store.activeWorkflow;
      const graph = app.graph;
      return () => ({
        order: store.openWorkflows.map((document) => order.indexOf(document)),
        activeBefore: order.indexOf(active),
        activeAfter: order.indexOf(store.activeWorkflow),
        sameGraph: app.graph === graph,
      });
    });
    const snapshot = () => previous.evaluate((read) => read());
    let reordered: Awaited<ReturnType<typeof snapshot>> | undefined;
    try {
      const initial = await previous.evaluate((read) => read());
      const from = initial.activeBefore;
      expect(from, 'the newly opened workflow has a preceding tab').toBeGreaterThan(0);
      const target = from - 1;
      const sourceBox = await tabs.nth(from).boundingBox();
      const targetBox = await tabs.nth(target).boundingBox();
      if (!sourceBox || !targetBox)
        throw new Error('The two frame tabs need visible pointer targets.');
      const y = sourceBox.y + sourceBox.height / 2;
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, y);
      await page.mouse.down();
      try {
        await page.mouse.move(targetBox.x + targetBox.width / 4, y, { steps: 12 });
      } finally {
        await page.mouse.up();
      }
      const order = [...initial.order];
      order.splice(from, 1);
      order.splice(target, 0, from);
      await expect
        .poll(() => previous.evaluate((read) => read()), {
          message:
            'one native move exchanges the adjacent tabs while retaining the active document and canvas graph',
        })
        .toEqual({ ...initial, order, sameGraph: true });
      await expect.poll(tabIds).toEqual(order.map((index) => initialTabs[index]));
      reordered = await snapshot();
      // Reordering changes a private path list. Activating the neighbor changes
      // the public activeWorkflow ref that Pinia exposes to subscribers.
      await tabs.nth(from).click();
      await expect
        .poll(() => deliveries.evaluate((observer) => observer.read()))
        .toEqual({ installed: true, delivered: target, active: target });
    } finally {
      await info.attach('measured-host-state', {
        body: JSON.stringify({
          ...(reordered ?? (await snapshot())),
          delivered: await deliveries.evaluate((observer) => observer.read()),
          displayed: (await tabIds()).map((id) => initialTabs.indexOf(id)),
        }),
        contentType: 'application/json',
      });
      await deliveries.evaluate((observer) => observer.release());
      await deliveries.dispose();
      await previous.dispose();
    }
  },
);
