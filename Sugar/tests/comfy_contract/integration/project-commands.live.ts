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
      const rendered = await request.post('/sugarcubes/v2/sugarscript/render', {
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
  'workflow start page opens a saved Comfy file without a preview or with a stale one after a fresh page open, with its own graph',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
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
      // The index names a preview file the server no longer has: a stale entry.
      const entries: Record<string, unknown> = original
        ? (JSON.parse(original) as Record<string, unknown>)
        : {};
      entries[stale.path] = { filename: 'missing-' + run + '.png', subfolder: '', type: 'output' };
      const replaced = await request.post(index + '?overwrite=true', { data: entries });
      expect(replaced.ok()).toBe(true);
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
        await page.locator('header.sc-substitute-frame [aria-label="Application menu"]').click();
        await page.getByRole('menuitem', { name: 'Workflow start page', exact: true }).click();
        const card = page.getByRole('button', { name: 'Open ' + document.path, exact: true });
        await expect(card).toBeVisible();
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
      await observeInstalledBehavior(info, { opened, folder }, outcome);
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
