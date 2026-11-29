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
import { loadWorkflow } from '../support/NativeWorkflow.js';
import { test, expect } from '../support/LiveComfy.js';
import type { ComfyProjectFiles } from '../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { createConnection } from 'node:net';
import { runCompanionReadinessTests } from '../../../scripts/compatibility/gimp-readiness.js';
import { randomUUID } from 'node:crypto';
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
      const files = new mod.ComfyProjectFiles((url, options) => api.fetchApi(url, options));
      const first = browser + '/原稿.sugar';
      const second = browser + '/renamed.sugar';
      const binary = browser + '/mask.bin';
      const sample = 'use "fixture/🍬"\n';
      await files.write(first, sample);
      await files.writeBytes(binary, new Blob([new Uint8Array([0, 128, 255])]));
      const listed = (await files.list()).map((file) => file.path);
      const moved = await files.move(first, second);
      await files.write(first, 'another script');
      const conflict = await files.move(first, second);
      const blob = await files.readBytes(binary);
      return {
        listed: listed.includes(first),
        moved,
        conflict,
        restored: await files.read(second),
        bytes: blob ? Array.from(new Uint8Array(await blob.arrayBuffer())) : null,
      };
    },
    info.project.name + '-' + info.retry.toString(),
  );
  expect(outcome).toEqual({
    listed: true,
    moved: 'moved',
    conflict: 'exists',
    restored: 'use "fixture/🍬"\n',
    bytes: [0, 128, 255],
  });
});

test('wildcard files preserve line breaks and distinguish create, rename conflict and deletion', async ({
  loaded: page,
}) => {
  const operations = await page.evaluate(async () => {
    const path = '/extensions/SugarCubes/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
    const module: { ComfyWildcardFiles: typeof ComfyWildcardFiles } = await import(path);
    const { api } = await import('/scripts/api.js');
    const files = new module.ComfyWildcardFiles((url, init) => api.fetchApi(url, init));
    const id = crypto.randomUUID();
    const first = id + '/flowers.txt',
      second = id + '/moved.txt';
    const created = await files.create(first, 'rose\n紫苑\n');
    const duplicate = await files.create(first, 'replacement');
    const moved = await files.rename(first, second);
    const saved = await files.read(second);
    await files.create(first, 'spare');
    const conflict = await files.rename(first, second);
    await files.delete(second);
    await files.delete(first);
    return { created, duplicate, moved, saved, conflict, deleted: await files.read(second) };
  });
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
        'GET /system_stats HTTP/1.0\r\nHost: ' + endpoint.host + '\r\nConnection: close\r\n\r\n',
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
    '/system_stats JSON consumed by the GIMP companion',
  ).toEqual({ system: 'object', devices: 'array' });
  const stdout = await runCompanionReadinessTests(baseURL);
  expect(stdout, 'The native companion must admit the installed ComfyUI endpoint').toContain(
    '1 passed',
  );
});

test('the projects folder returned to the desktop contains the file saved by the active Comfy user', async ({
  request,
}) => {
  const response = await request.get('/sugarcubes/projects/folder');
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
    expect(await readFile(join(result.folder, name), 'utf8')).toBe(content);
  } finally {
    await expect(await request.delete(url)).toBeOK();
  }
});

test('opening a SugarCubes project selects its native tab and discarding it removes only that tab', async ({
  loaded: page,
}) => {
  await loadWorkflow(page);
  const title = 'compat-project-' + randomUUID();
  const result = await page.evaluate(async (name) => {
    const { app } = await import('/scripts/app.js');
    const modulePath = '/extensions/SugarCubes/comfyui/ui/projects/infrastructure/ComfyProjects.js';
    const {
      ComfyProjectWorkflows,
    }: typeof import('../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js') =
      await import(modulePath);
    const host = app as typeof app & {
      extensionManager: {
        command: { execute(id: string): Promise<void> };
        workflow: { activeWorkflow: unknown };
      };
    };
    const adapter = new ComfyProjectWorkflows({
      app,
      command: (id) => host.extensionManager.command.execute(id),
      checkScript: async () => {},
      importScript: async () => {},
      showCubes: () => {},
      captureInputs: async (payload) => payload,
    });
    const before = host.extensionManager.workflow.activeWorkflow;
    const priorName = adapter.activeName();
    const priorTabs = adapter.openNames();
    try {
      await adapter.openEmpty(name);
      return {
        name: adapter.activeName(),
        opened: adapter.openNames().includes(name),
        distinct: host.extensionManager.workflow.activeWorkflow !== before,
        priorName,
        priorTabs,
      };
    } finally {
      if (host.extensionManager.workflow.activeWorkflow !== before) await adapter.discardOpened();
    }
  }, title);
  expect(result.name).toBe(title);
  expect(result.opened).toBe(true);
  expect(result.distinct).toBe(true);
  const after = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & {
      extensionManager: {
        workflow: { activeWorkflow?: { filename: string }; openWorkflows: { filename: string }[] };
      };
    };
    const { activeWorkflow, openWorkflows } = host.extensionManager.workflow;
    return {
      name: activeWorkflow?.filename ?? null,
      tabs: openWorkflows.map((item) => item.filename),
    };
  });
  expect(after.tabs).toEqual(result.priorTabs);
  const selected =
    after.name === title
      ? 'discarded project'
      : after.name === result.priorName
        ? 'prior workflow'
        : after.name === null
          ? 'no active workflow'
          : after.tabs.includes(after.name)
            ? 'another open workflow'
            : 'another unlisted workflow';
  expect(selected).toMatchSnapshot('native-selection-after-project-discard.txt');
});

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
