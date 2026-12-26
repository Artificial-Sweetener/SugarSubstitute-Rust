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
/** Exercise the registered project commands against Comfy user storage and its workflow exporter. */
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { readFile } from 'node:fs/promises';
import { test, expect } from '../support/LiveComfy.js';
import { setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

test(
  'the frame opens a Sugar script, saves both project files and exports the same authored Cube as a Comfy workflow',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const project = 'Canary project commands';
    const original = project + '.sugar';
    const copy = 'Second copy.sugar';
    const directive = 'set Swatch.color.Width = 48';
    const script = [
      '# Project: ' + project,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
      directive,
      '',
    ].join('\n');
    const url = (leaf: string) =>
      '/api/userdata/' + encodeURIComponent('projects/' + project + '/' + leaf);
    const choose = async (label: string) => {
      await page.locator('header.sc-substitute-frame [aria-label="Application menu"]').click();
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };
    const persisted = async (leaf: string) => {
      await expect
        .poll(async () => (await request.get(url(leaf))).status(), {
          message: 'The project command writes ' + leaf + ' to the active Comfy user folder',
        })
        .toBe(200);
      return (await request.get(url(leaf))).text();
    };
    const checkpoint = (verifiedCommand: string, evidence: Record<string, unknown>) =>
      info.attach('measured-host-state', {
        body: JSON.stringify({ verifiedCommand, ...evidence }),
        contentType: 'application/json',
      });
    await setting(page, 'Comfy.PromptFilename', false);
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    try {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        choose('Open Sugar Script...'),
      ]);
      await chooser.setFiles({
        name: original,
        mimeType: 'text/plain',
        buffer: Buffer.from(script),
      });
      await expect(
        page.getByRole('tab', { name: new RegExp(project) }),
        'Opening the script creates and selects its named Comfy workflow',
      ).toHaveAttribute('aria-selected', 'true');
      const openedCube = () =>
        page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            graph: {
              serialize(): {
                nodes: {
                  title?: string;
                  properties?: {
                    sugarcubes_cube?: {
                      instance_alias?: string;
                      flavors?: { authored?: { values?: Record<string, unknown> }[] };
                    };
                  };
                }[];
              };
            };
          };
          return host.graph.serialize().nodes.map((node) => {
            const cube = node.properties?.sugarcubes_cube;
            return {
              title: node.title,
              alias: cube?.instance_alias,
              width: cube?.flavors?.authored?.[0]?.values?.['color.width'],
            };
          });
        });
      const expectedCube = [{ title: 'Swatch', alias: 'Swatch', width: 48 }];
      await expect
        .poll(openedCube, { message: 'Open creates the authored Cube in the active Comfy graph' })
        .toEqual(expectedCube);
      await checkpoint('SugarCubes.OpenSugarScript', { nodes: await openedCube() });
      await choose('Save Sugar Script');
      const saved = await persisted(original);
      await info.attach('saved-project.sugar', { body: saved, contentType: 'text/plain' });
      expect(saved, 'The project retains its header, Cube alias and authored width').toContain(
        '# Project: ' + project + '\r\n',
      );
      expect(saved).toContain(' as Swatch');
      expect(saved).toContain(directive);
      await checkpoint('SugarCubes.SaveSugarScript', { saved });
      await choose('Save Sugar Script As...');
      const dialog = page.getByRole('dialog', { name: 'Save Sugar Script As' });
      await dialog.getByRole('textbox').fill(copy);
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      const duplicate = await persisted(copy);
      expect(duplicate, 'The second script has the original project content').toBe(saved);
      expect(await persisted(original), 'Save As preserves the first script').toBe(saved);
      await checkpoint('SugarCubes.SaveSugarScriptAs', { duplicate });
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        choose('Export to Comfy Workflow...'),
      ]);
      const file = await download.path();
      if (!file) throw new Error('Comfy did not produce the workflow download');
      const data = await readFile(file);
      await info.attach('exported-workflow.json', { body: data, contentType: 'application/json' });
      const workflow: unknown = JSON.parse(data.toString('utf8'));
      expect(workflow, 'Comfy exports the graph document with its authored Cube').toMatchObject({
        nodes: [expect.any(Object)],
      });
      const rendered = await request.post('/api/sugarcubes/v2/sugarscript/render', {
        data: { workflow },
      });
      await expect(
        rendered,
        'The exported JSON can be read back as a SugarCubes workflow',
      ).toBeOK();
      const projection: unknown = await rendered.json();
      if (!isRecord(projection) || typeof projection.source !== 'string')
        throw new Error('Missing script for exported workflow');
      expect(projection.source, 'The exported native graph retains the named Cube').toContain(
        ' as Swatch',
      );
      expect(
        projection.source,
        'The exported native graph retains the authored control value',
      ).toContain(directive);
      await checkpoint('SugarCubes.ExportComfyWorkflow', { exportedScript: projection.source });
    } finally {
      await request.delete(url(copy));
      await request.delete(url(original));
    }
  },
);

test(
  'workflow start page opens a saved Comfy file without a preview',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const name = 'Saved swatch ' + crypto.randomUUID();
    const folder = 'workflows/Start';
    const path = folder + '/' + name + '.json';
    const url = '/api/userdata/' + encodeURIComponent(path);
    const graph = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return (app as unknown as { graph: { serialize(): unknown } }).graph.serialize();
    });
    const saved = await request.post(url + '?overwrite=false', {
      data: graph as Record<string, unknown>,
    });
    expect(saved.ok()).toBe(true);
    try {
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        await (
          app as unknown as { extensionManager: { workflow: { syncWorkflows(): Promise<void> } } }
        ).extensionManager.workflow.syncWorkflows();
        window.SugarCubes.setSubstituteFrame(true);
      });
      await page.locator('header.sc-substitute-frame [aria-label="Application menu"]').click();
      await page.getByRole('menuitem', { name: 'Workflow start page', exact: true }).click();
      const card = page.getByRole('button', { name: 'Open ' + path, exact: true });
      await expect(card).toContainText('No preview');
      await card.click();
      await expect(page.getByRole('tab', { name: new RegExp(name) })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await info.attach('measured-host-state', {
        // The file name is unique to the run, so only the folder is comparable between hosts.
        body: JSON.stringify({ verifiedCommand: 'SugarCubes.WorkflowStart', folder }),
        contentType: 'application/json',
      });
    } finally {
      await request.delete(url);
    }
  },
);

test(
  'overlapping workflow previews keep each saved document and graph on a fresh open',
  { tag: '@browser' },
  async ({ loaded: page, request, browser }, info) => {
    const run = crypto.randomUUID();
    const folder = 'workflows/Start';
    const index = '/api/userdata/' + encodeURIComponent('sugar/workflow-previews/latest-v1.json');
    const saved = (label: string) => ({
      title: 'Start ' + label + ' ' + run,
      path: folder + '/Start ' + label + ' ' + run + '.json',
    });
    const stale = saved('stale');
    const absent = saved('absent');
    const url = (path: string) => '/api/userdata/' + encodeURIComponent(path);
    // Each document holds one node titled after it, so the opened graph names its own file.
    for (const document of [stale, absent]) {
      const graph = await page.evaluate(async (title) => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as {
          graph: { add(node: unknown): void; remove(node: unknown): void; serialize(): unknown };
        };
        const node = window.LiteGraph!.createNode('PrimitiveString') as unknown as {
          title: string;
        };
        node.title = title;
        host.graph.add(node);
        const serialized = host.graph.serialize();
        host.graph.remove(node);
        return serialized;
      }, document.title);
      const written = await request.post(url(document.path) + '?overwrite=false', {
        data: graph as Record<string, unknown>,
      });
      expect(written.ok()).toBe(true);
    }
    const previous = await request.get(index);
    const original = previous.ok() ? await previous.text() : null;
    try {
      // Isolate native tab restoration and all in-memory previews from the reader.
      const errors: string[] = [];
      const overlap = await (async () => {
        const writer = await browser.newPage();
        writer.on('pageerror', (error) => errors.push(error.message));
        try {
          await writer.goto(page.url(), {
            waitUntil: 'domcontentloaded',
            timeout: OPERATION_HANG_GUARD_MS,
          });
          await writer.waitForFunction(() => !!window.SugarCubes, undefined, {
            timeout: OPERATION_HANG_GUARD_MS,
          });
          await waitForWorkflowRestore(writer);
          const measured = await writer.evaluate(
            async ({ stale, absent, index, run }) => {
              const { app } = await import('/scripts/app.js');
              const base = '/extensions/SugarCubes/comfyui/ui/';
              const {
                ComfyWorkflowLibrary,
              }: typeof import('../../../frontend/comfyui/ui/core/ComfyWorkflowOpening.js') =
                await import(base + 'core/ComfyWorkflowOpening.js');
              const {
                WorkflowThumbnails,
              }: typeof import('../../../frontend/comfyui/ui/workflow/application/WorkflowThumbnails.js') =
                await import(base + 'workflow/application/WorkflowThumbnails.js');
              const {
                ComfyWorkflowPreviewIndex,
              }: typeof import('../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowPreviewIndex.js') =
                await import(base + 'workflow/infrastructure/ComfyWorkflowPreviewIndex.js');
              const library = new ComfyWorkflowLibrary(app);
              const thumbnails = WorkflowThumbnails.prototype;
              const refresh = thumbnails.refresh;
              const preview = ComfyWorkflowPreviewIndex.prototype;
              const remember = preview.remember;
              type Sessions = Parameters<typeof refresh>[0];
              const observed: { owner?: typeof thumbnails; sessions: Sessions } = { sessions: [] };
              const writes: { path: string; filename: string }[] = [];
              const problems: string[] = [];
              const running: Promise<void>[] = [];
              // Hold a second real index between its initial read and its write to Comfy user storage.
              let release!: () => void, ready!: () => void;
              const hold = new Promise<void>((resolve) => {
                release = resolve;
              });
              const writing = new Promise<void>((resolve) => {
                ready = resolve;
              });
              const folder = {
                async read() {
                  const response = await fetch(index);
                  if (response.status === 404) return null;
                  if (!response.ok) throw Error('Index read ' + response.status);
                  return await response.text();
                },
                async write(_name: string, text: string) {
                  ready();
                  await hold;
                  const response = await fetch(index + '?overwrite=true', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: text,
                  });
                  if (!response.ok) throw Error('Index write ' + response.status);
                },
              };
              // Keep this peer on the pre-overlap snapshot until its write succeeds.
              // A Windows replace retry would otherwise merge away the missing-preview case.
              const snapshot = await folder.read();
              let committed = false;
              const peer = new ComfyWorkflowPreviewIndex(
                {
                  read: async () => (committed ? folder.read() : snapshot),
                  async write(name, text) {
                    await folder.write(name, text);
                    committed = true;
                  },
                },
                (e) => {
                  problems.push(String(e));
                  ready();
                },
              );
              thumbnails.refresh = function (open) {
                observed.owner = this;
                observed.sessions = open;
                return refresh.call(this, open);
              };
              preview.remember = function (path, file) {
                writes.push({ path, filename: file.filename });
                const result = remember.call(path === stale.path ? peer : this, path, file);
                running.push(result);
                return result;
              };
              try {
                await (
                  app as unknown as {
                    extensionManager: { workflow: { syncWorkflows(): Promise<void> } };
                  }
                ).extensionManager.workflow.syncWorkflows();
                await library.open(stale.path);
                await library.open(absent.path);
                const owner = observed.owner;
                const left = observed.sessions.find((x) => x.path === stale.path);
                const right = observed.sessions.find((x) => x.path === absent.path);
                if (!owner || !left || !right || left.sessionId === right.sessionId)
                  throw Error(
                    'Expected two open workflow sessions ' + JSON.stringify(observed.sessions),
                  );
                const deliver = (session: Sessions[number], order: number, filename: string) => {
                  const source = {
                    id: 'source:preview' as const,
                    order: 1,
                    label: 'Preview',
                    executionPath: '1',
                    breadcrumb: [],
                  };
                  const promptId = `prompt:${run}-${order}` as const;
                  const job = { session, order, sources: [source], promptId };
                  owner.receive({
                    type: 'output',
                    run: { ...job, status: 'running' },
                    source,
                    retained: true,
                    payload: {
                      images: [
                        {
                          file: { type: 'output', subfolder: '', filename },
                          dimensions: null,
                          mediaKind: 'image',
                        },
                      ],
                      videos: [],
                      models: [],
                      text: [],
                    },
                  });
                  owner.receive({ type: 'terminal', run: { ...job, status: 'complete' } });
                  owner.receive({ type: 'settled', promptId });
                };
                deliver({ ...left, generation: left.generation + 1 }, 1, 'wrong-' + run + '.png');
                const mismatch = writes.slice();
                if (mismatch.length) throw Error('Retired generation attached a preview');
                deliver(left, 2, 'missing-' + run + '.png');
                if (!running.length) throw Error('No matching thumbnail delivery');
                await writing;
                deliver(right, 3, 'evicted-' + run + '.png');
                await running[1];
                const read = async () => {
                  const entries = await new ComfyWorkflowPreviewIndex(folder, (error) =>
                    problems.push(String(error)),
                  ).read();
                  return [
                    entries.get(stale.path)?.filename ?? null,
                    entries.get(absent.path)?.filename ?? null,
                  ];
                };
                const first = await read();
                release();
                await Promise.all(running);
                const fresh = await read();
                return { left, right, mismatch, writes, first, fresh, problems };
              } finally {
                release();
                await Promise.allSettled(running);
                preview.remember = remember;
                thumbnails.refresh = refresh;
              }
            },
            { stale, absent, index, run },
          );
          return measured;
        } finally {
          await writer.close();
        }
      })();
      expect(errors).toEqual([]);
      expect(overlap.mismatch).toEqual([]);
      expect(overlap.problems).toEqual([]);
      expect(overlap.writes).toEqual([
        { path: stale.path, filename: 'missing-' + run + '.png' },
        { path: absent.path, filename: 'evicted-' + run + '.png' },
      ]);
      expect(overlap.first).toEqual([null, 'evicted-' + run + '.png']);
      expect(overlap.fresh).toEqual(['missing-' + run + '.png', null]);
      await page.reload();
      await waitForWorkflowRestore(page);
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        await (
          app as unknown as { extensionManager: { workflow: { syncWorkflows(): Promise<void> } } }
        ).extensionManager.workflow.syncWorkflows();
        window.SugarCubes.setSubstituteFrame(true);
      });
      const opened = [];
      for (const document of [stale, absent]) {
        const lost =
          document === stale
            ? page.waitForResponse((r) => r.url().includes('missing-' + run + '.png'))
            : null;
        await page.locator('header.sc-substitute-frame [aria-label="Application menu"]').click();
        await page.getByRole('menuitem', { name: 'Workflow start page', exact: true }).click();
        const card = page.getByRole('button', { name: 'Open ' + document.path, exact: true });
        await expect(card).toBeVisible();
        await expect(card).toContainText(document === stale ? 'Preview unavailable' : 'No preview');
        if (lost) expect((await lost).ok()).toBe(false);
        const preview = await card.evaluate((element) => ({
          image: element.querySelector('img')?.getAttribute('src') ?? null,
          text: element.textContent ?? '',
        }));
        await card.click();
        await expect(page.getByRole('tab', { name: new RegExp(document.title) })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        const graph = await page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            graph: { _nodes: { title: string }[] };
            extensionManager: { workflow: { activeWorkflow: { path: string } } };
          };
          return {
            path: host.extensionManager.workflow.activeWorkflow.path,
            titles: host.graph._nodes.map((node) => node.title),
          };
        });
        opened.push({ document, preview, graph });
      }
      // Each document's graph holds its own titled node and never the other document's.
      const outcome = opened.map(({ document, graph }) => ({
        path: graph.path === document.path,
        graph:
          graph.titles.includes(document.title) &&
          !graph.titles.includes((document === stale ? absent : stale).title),
      }));
      await observeInstalledBehavior(info, { opened, folder, overlap }, outcome);
      expect(
        outcome,
        'Each start card opens its own saved document and graph, with a stale or an absent preview',
      ).toEqual([
        { path: true, graph: true },
        { path: true, graph: true },
      ]);
    } finally {
      if (original === null) await request.delete(index);
      else await request.post(index + '?overwrite=true', { data: JSON.parse(original) as object });
      for (const document of [stale, absent]) await request.delete(url(document.path));
    }
  },
);
