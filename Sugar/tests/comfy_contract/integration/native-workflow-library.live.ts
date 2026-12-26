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

import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { expect, test } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expectBrowserError } from '../support/BrowserErrorGate.js';

/** The host answers these once it has done the work, which a busy host does late. */
const HOST_ANSWERS = { timeout: OPERATION_HANG_GUARD_MS };

const installedId = 'Artificial-Sweetener/Base-Cubes/Compatibility.cube';
interface NativeInstance {
  id: string;
  type: string;
  pos: [number, number];
  properties: { sugarcubes_cube: { cube_id: string; version: string; instance_id: string } };
}
interface Definition {
  id: string;
  nodes: {
    type: string;
    title?: string;
    widgets_values: unknown[];
    widgets_values_named?: Record<string, unknown>;
  }[];
  extra: Record<string, unknown>;
}
interface Workflow {
  definitions: { subgraphs: Definition[] };
  nodes: NativeInstance[];
}
interface Host {
  graph: { _nodes: NativeInstance[]; serialize(): Workflow };
  canvas: {
    canvas: HTMLCanvasElement;
    graph: { _nodes: NativeInstance[] };
    processContextMenu(n: NativeInstance, e: PointerEvent): void;
    centerOnNode(n: NativeInstance): void;
    selectItems(nodes: NativeInstance[]): void;
  };
  loadGraphData(w: Workflow): Promise<void>;
  graphToPrompt(): Promise<{
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  }>;
}
interface Portable {
  cube_id: string;
  description: string;
  metadata: { default_alias: string };
  implementation: { nodes: { color: { inputs: { height: number } } } };
}

async function embeddedCopy(page: Page, fixture: string, repository = 'Fixtures') {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "' + installedId + '" as Swatch');
  const document = JSON.parse(
    await readFile(new URL('../support/Compatibility.cube', import.meta.url), 'utf8'),
  ) as Portable;
  const cubeId = 'Compatibility/' + repository + '/' + fixture + '.cube';
  document.cube_id = cubeId;
  document.metadata.default_alias = fixture;
  document.description = 'Embedded height 37';
  document.implementation.nodes.color.inputs.height = 37;
  const classification = page.waitForResponse(async (response) => {
    if (!response.url().endsWith('/classify-workflow') || !response.ok()) return false;
    const data = await response.json();
    return data.definitions?.some((d: { cube_id: string }) => d.cube_id === cubeId);
  });
  const identity = await page.evaluate(
    async ({ original, cubeId, document }) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as Host;
      const copy = JSON.parse(
        JSON.stringify(host.graph.serialize()).replaceAll(original, cubeId),
      ) as Workflow;
      const inner = copy.definitions.subgraphs[0]!,
        image = inner.nodes.find((n) => n.type === 'EmptyImage')!;
      image.title = 'Library content witness';
      image.widgets_values[1] = 37;
      // A newer host also saves values by name and restores from that copy first.
      if (image.widgets_values_named) image.widgets_values_named.height = 37;
      inner.extra.sugarcubes_document = document;
      const metadata = inner.extra.sugarcubes_cube as { default_alias?: string } | undefined;
      if (metadata?.default_alias) metadata.default_alias = document.metadata.default_alias;
      for (const node of copy.nodes) {
        const source = node.properties.sugarcubes_cube;
        if ('default_alias' in source) source.default_alias = document.metadata.default_alias;
      }
      await host.loadGraphData(copy);
      const n = host.graph._nodes[0]!;
      host.canvas.centerOnNode(n);
      host.canvas.selectItems([n]);
      return {
        node: n.id,
        instance: n.properties.sugarcubes_cube.instance_id,
        definition: inner.id,
      };
    },
    { original: installedId, cubeId, document },
  );
  const native = (await (await classification).json()).definitions.find(
    (d: { cube_id: string }) => d.cube_id === cubeId,
  );
  expect(
    native.access,
    'The saved input workflow classifies this embedded-only definition as read-only',
  ).toBe('read_only');
  return { cubeId, identity, native };
}

/** Invoke Comfy's installed node context menu with its canvas as the event target. */
async function openNodeMenu(page: Page) {
  // Let Comfy finish dismissing its startup dialog before the native menu takes focus.
  await page.locator('body').hover({ position: { x: 2, y: 2 } });
  const launch = () =>
    page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as Host,
        c = host.canvas,
        n = c.graph._nodes[0]!;
      const target = c.canvas;
      target.addEventListener(
        'compatibility-node-menu',
        (event) => {
          const pointer = event as PointerEvent & { canvasX: number; canvasY: number };
          pointer.canvasX = n.pos[0] + 32;
          pointer.canvasY = n.pos[1] + 32;
          c.processContextMenu(n, pointer);
        },
        { once: true },
      );
      target.dispatchEvent(
        new PointerEvent('compatibility-node-menu', {
          button: 2,
          bubbles: true,
          clientX: 550,
          clientY: 300,
        }),
      );
    });
  const menu = page
    .locator(
      '.litecontextmenu:visible,.p-contextmenu:visible,[role=menu][data-reka-menu-content]:visible',
    )
    .last();
  await expect
    .poll(
      async () => {
        if (!(await menu.isVisible())) await launch();
        return menu.isVisible();
      },
      { message: 'Comfy opens its native context menu on the selected Cube' },
    )
    .toBe(true);
  return menu;
}

async function nativeImage(page: Page) {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as Host;
    const n = host.graph._nodes[0]!,
      compiled = await host.graphToPrompt();
    return {
      cubeId: n.properties.sugarcubes_cube.cube_id,
      instance: n.properties.sugarcubes_cube.instance_id,
      heights: Object.values(compiled.output)
        .filter((n) => n.class_type === 'EmptyImage')
        .map((n) => n.inputs.height),
    };
  });
}

test(
  'the installed read-only Cube menu keeps the workflow copy and suppresses definition saving',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    // The fixture Cube names a source repository this host does not track.
    expectBrowserError(info, "Cube version discovery failed.: Tracked repo 'Compatibility/");
    const source = await embeddedCopy(page, 'ReadOnlyMenu');
    const menu = await openNodeMenu(page);
    const labels = await menu.locator('.litemenu-entry,[role=menuitem]').allTextContents();
    const before = await nativeImage(page);
    const keep = menu.getByText('Keep workflow copy', { exact: true });
    if (await keep.isVisible()) await keep.click();
    const after = await nativeImage(page);
    const outcome = {
      kept: labels.includes('Keep workflow copy'),
      capture: labels.includes('Capture Cube'),
      fork: labels.includes('Fork to Local Cubes…'),
      saved: labels.includes('Save Cube'),
      unchanged: JSON.stringify(before) === JSON.stringify(after),
      notice: await page.getByText('Cube kept in workflow', { exact: true }).isVisible(),
    };
    await observeInstalledBehavior(info, { source, before, after, labels, outcome }, outcome);
    expect(
      outcome,
      'readonly-cube-menu: the renderable native menu retains read-only library actions, confirms Keep, preserves the instance and omits definition saving',
    ).toEqual({
      kept: true,
      capture: true,
      fork: true,
      saved: false,
      unchanged: true,
      notice: true,
    });
  },
);

test(
  'capturing edited native Cube content preserves the saved definition and its executing source instance',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    // The fixture Cube names a source repository this host does not track.
    expectBrowserError(info, "Cube version discovery failed.: Tracked repo 'Compatibility/");
    // Local browser projects share a catalog. Capturing a definition retires its capture action.
    const source = await embeddedCopy(page, 'CapturedHeight' + info.project.name),
      before = await nativeImage(page);
    const menu = await openNodeMenu(page);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/cubes/captured'), HOST_ANSWERS),
      menu.getByText('Capture Cube', { exact: true }).click(),
    ]);
    const receipt = await response.json();
    const artifact = receipt.semantic_hash
      ? await page.request.get('/api/sugar-test-host/captured-definition/' + receipt.semantic_hash)
      : null;
    const saved = artifact?.ok() ? ((await artifact.json()) as Definition) : null;
    const after = await nativeImage(page);
    const captured = saved?.nodes.find((n) => n.type === 'EmptyImage');
    const portable = saved?.extra.sugarcubes_document as Portable | undefined;
    const actual = {
      status: response.status(),
      captured: receipt.classification?.primary_class,
      hashMatches: receipt.semantic_hash === source.native.semantic_hash,
      identity: receipt.cube_id,
      version: receipt.cube_version,
      sourceIds: receipt.classification?.instance_ids,
      definition: saved?.id,
      graphTitle: captured?.title,
      graphHeight: captured?.widgets_values[1],
      portableHeight: portable?.implementation.nodes.color.inputs.height,
      executedHeight: after.heights,
      stillSource: JSON.stringify(before) === JSON.stringify(after),
    };
    await observeInstalledBehavior(
      info,
      { source, receipt, captured, actual },
      {
        ...actual,
        definition: actual.definition === source.identity.definition,
        sourceIds: JSON.stringify(actual.sourceIds) === JSON.stringify([source.identity.instance]),
      },
    );
    expect(
      actual,
      'workflow-library-content: the actual captured file retains the edited graph, portable prompt and exact identity of the still-running source Cube',
    ).toEqual({
      status: 200,
      captured: 'captured',
      hashMatches: true,
      identity: source.cubeId,
      version: '1.0.0',
      sourceIds: [source.identity.instance],
      definition: source.identity.definition,
      graphTitle: 'Library content witness',
      graphHeight: 37,
      portableHeight: 37,
      executedHeight: [37],
      stillSource: true,
    });
  },
);

test(
  'forking the edited native Cube reopens its own executable local definition and preserves the workflow source',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    // The fixture Cube names a source repository this host does not track.
    expectBrowserError(info, "Cube version discovery failed.: Tracked repo 'Compatibility/");
    const source = await embeddedCopy(page, 'ForkedHeight'),
      before = await nativeImage(page),
      menu = await openNodeMenu(page);
    await menu.getByText('Fork to Local Cubes…', { exact: true }).click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Fork Cube to Local Cubes' });
    const name = 'local/personal/Compatibility Fork ' + crypto.randomUUID() + '.cube';
    await dialog.getByRole('textbox').fill(name);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/cubes/forks'), HOST_ANSWERS),
      dialog.getByText('Create fork', { exact: true }).click(),
    ]);
    const receipt = await response.json(),
      after = await nativeImage(page);
    let reopened: Awaited<ReturnType<typeof nativeImage>> | null = null;
    let reopenError: string | null = null;
    if (response.ok()) {
      try {
        await importIntoBlank(page, 'use "' + name + '" as Fork');
        reopened = await nativeImage(page);
      } catch (error) {
        reopenError = String(error).split('\n')[0]!;
      }
    }
    const actual = {
      status: response.status(),
      sourceId: receipt.source_cube_id,
      hash: receipt.source_semantic_hash === source.native.semantic_hash,
      forkId: receipt.fork_cube_id,
      rebound: receipt.rebinds,
      sourcePreserved: JSON.stringify(before) === JSON.stringify(after),
      sourceHeight: after.heights,
      reopenedId: reopened?.cubeId,
      reopenedHeight: reopened?.heights,
    };
    await observeInstalledBehavior(
      info,
      { source, receipt, before, after, reopened, reopenError },
      {
        ...actual,
        forkId: actual.forkId === name,
        reopenedId: actual.reopenedId === name,
        reopenError:
          reopenError
            ?.replaceAll(name, '<fork>')
            ?.replaceAll(name.split('/').at(-1)!.slice(0, -5), '<fork name>') ?? null,
      },
    );
    expect(
      actual,
      'workflow-library-fork: the newly reopened local fork executes the edited height under its own identity while the original instance stays linked to its unchanged source',
    ).toEqual({
      status: 201,
      sourceId: source.cubeId,
      hash: true,
      forkId: name,
      rebound: [],
      sourcePreserved: true,
      sourceHeight: [37],
      reopenedId: name,
      reopenedHeight: [37],
    });
    await expect(
      await page.request.delete('/api/sugarcubes', { params: { cube_id: name } }),
    ).toBeOK();
  },
);

for (const stale of [false, true]) {
  test(
    (stale ? 'stale edited' : 'approved current') +
      ' native Cube synchronization preserves embedded identity and verifies the source checkout',
    { tag: '@browser' },
    async ({ loaded: page, request }, info) => {
      // The fixture Cube names a source repository this host does not track.
      expectBrowserError(info, "Cube version discovery failed.: Tracked repo 'Compatibility/");
      const repo =
          (stale ? 'StaleFixture' : 'SourceFixture') +
          (info.project.name === 'firefox' ? 'Firefox' : ''),
        path = '/api/sugar-test-host/library-source/' + repo;
      const source = await embeddedCopy(page, 'SourceHeight', repo);
      const prepare = await request.post(path, HOST_ANSWERS);
      await expect(
        prepare,
        'The installed test host prepares the local Git source before its native synchronization action',
      ).toBeOK();
      const before = await prepare.json(),
        original = await nativeImage(page),
        menu = await openNodeMenu(page);
      await menu.getByText('Synchronize home source…', { exact: true }).click();
      const dialog = page.getByRole('dialog').filter({ hasText: 'Synchronize' });
      if (stale)
        await page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            graph: {
              _nodes: {
                subgraph: {
                  extra: { sugarcubes_document: Portable };
                  _nodes: { widgets: { name: string; value: unknown }[] }[];
                };
              }[];
            };
          };
          const definition = host.graph._nodes[0]!.subgraph;
          definition.extra.sugarcubes_document.implementation.nodes.color.inputs.height = 49;
          definition._nodes[0]!.widgets.find((w) => w.name === 'height')!.value = 49;
        });
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/cubes/sync-source'), HOST_ANSWERS),
        dialog.getByText('Synchronize source', { exact: true }).click(),
      ]);
      const body = await response.json(),
        read = await request.get(path);
      await expect(read).toBeOK();
      const persisted = await read.json(),
        embedded = await nativeImage(page);
      const actual = {
        http: response.status(),
        sourceResult: body.status ?? null,
        error: body.error?.message ?? null,
        repo: body.repo_ref ?? null,
        embeddedHash: body.embedded_semantic_hash === source.native.semantic_hash,
        sourceHashPresent: typeof body.source_semantic_hash === 'string',
        identityPreserved:
          embedded.instance === original.instance && embedded.cubeId === source.cubeId,
        embeddedHeights: embedded.heights,
        startHeight: before.checkoutHeight,
        endHeight: persisted.checkoutHeight,
        changed: persisted.checkoutHead !== before.checkoutHead,
        atRemote: persisted.checkoutHead === persisted.sourceHead,
      };
      await observeInstalledBehavior(
        info,
        { source, before, persisted, original, embedded, body, actual },
        actual,
      );
      if (stale)
        expect(
          actual,
          'workflow-library-sync: a stale embedded hash is rejected before fetching the newer Git commit and retains the changed native Cube',
        ).toMatchObject({
          http: 409,
          error: expect.stringMatching(/stale|changed|hash|match/i),
          identityPreserved: true,
          embeddedHeights: [49],
          startHeight: 16,
          endHeight: 16,
          changed: false,
          atRemote: false,
        });
      else
        expect(
          actual,
          'workflow-library-sync: the real checkout advances to height 24, reports its divergent source and leaves the active height 37 Cube untouched',
        ).toMatchObject({
          http: 200,
          sourceResult: 'divergent',
          repo: 'Compatibility/' + repo,
          embeddedHash: true,
          sourceHashPresent: true,
          identityPreserved: true,
          embeddedHeights: [37],
          startHeight: 16,
          endHeight: 24,
          changed: true,
          atRemote: true,
        });
    },
  );
}
