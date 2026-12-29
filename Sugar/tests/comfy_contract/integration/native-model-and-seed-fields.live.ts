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

import type { APIRequestContext, Page, Worker } from '@playwright/test';
import { refreshCheckpointCatalog } from '../support/CheckpointCatalog.js';
import { test, expect } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import {
  ConditionLog,
  observeAbsentForm,
  observeInstalledBehavior,
} from '../support/InstalledObservation.js';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';

interface NativeWidget {
  name: string;
  value: unknown;
  options?: { values?: string[] | (() => string[]) };
}
interface Node {
  id: string | number;
  type: string;
  title: string;
  properties: Record<string, unknown>;
  widgets: NativeWidget[];
  subgraph: Graph;
  pos: number[];
}
interface Graph {
  _nodes: Node[];
  add(n: Node): void;
  serialize(): unknown;
}
interface Host {
  graph: Graph;
  canvas: {
    openSubgraph(g: Graph, fromNode: object): void;
    centerOnNode(n: Node): void;
    emitBeforeChange?(): void;
    emitAfterChange?(): void;
  };
  loadGraphData(data: unknown): Promise<void>;
}
const fieldCard = (page: Page, id: string | number) =>
  page.locator('.lg-node[data-node-id="' + id + '"]:visible');

type ModelChoiceRefresh = 'refreshComfyModelChoices' | 'refreshDiscoveredModelChoices';

/** The element either host notification service mounts for one message. */
const HOST_NOTIFICATION = '.p-toast-message, [data-testid="toast"]';

/** What the mounted loader shows once the host has published a newly installed checkpoint. */
const OFFERED = {
  backend: true,
  absentBefore: true,
  refreshed: true,
  oldSelection: true,
  stable: true,
  visible: true,
  applied: true,
};

/** The script the model search starts its dedicated worker from, as ComfyUI serves it. */
const SEARCH_WORKER = '/extensions/SugarCubes/comfyui/ui/model_library/ModelSearchWorker.js';

/** Mount one native checkpoint loader on an empty graph and return its node ID and card. */
async function mountCheckpointLoader(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const id = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    await h.loadGraphData({
      version: 0.4,
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      extra: {},
    });
    const n = window.LiteGraph!.createNode('CheckpointLoaderSimple') as unknown as Node;
    n.pos = [500, 250];
    h.graph.add(n);
    h.canvas.centerOnNode(n);
    return n.id;
  });
  const card = fieldCard(page, id);
  await expect(card).toBeVisible();
  return { id, card };
}

/**
 * Install a checkpoint beside an already mounted loader, refresh through one SugarCubes entry and
 * read what the host then offers on that loader, with the notifications it raised meanwhile.
 */
async function refreshMountedLoader(
  page: Page,
  request: APIRequestContext,
  refresh: ModelChoiceRefresh,
) {
  const { id, card } = await mountCheckpointLoader(page);
  const original = await card.elementHandle();
  if (!original) throw new Error('Missing mounted loader');
  const created = await request.post('/api/sugar-test-host/model-choice');
  await expect(created).toBeOK();
  const { token, filename } = (await created.json()) as { token: string; filename: string };
  try {
    const response = await request.get('/api/object_info/CheckpointLoaderSimple');
    await expect(response).toBeOK();
    const backend = (await response.text()).includes(filename);
    const readField = async () =>
      page.evaluate(
        async ({ id, filename }) => {
          const { app } = await import('/scripts/app.js');
          const n = (app as unknown as Host).graph._nodes.find((n) => n.id === id)!;
          const w = n.widgets.find((w) => w.name === 'ckpt_name')!,
            options = w.options?.values;
          const values = typeof options === 'function' ? options.call(w) : options;
          return { selected: w.value, includes: values?.includes(filename) ?? false };
        },
        { id, filename },
      );
    const before = await readField();
    const raised = await page.evaluate(
      async ({ refresh, selector }) => {
        const { app } = await import('/scripts/app.js');
        const uri = '/extensions/SugarCubes/comfyui/ui/model_library/ComfyModelChoices.js';
        const choices: typeof import('../../../frontend/comfyui/ui/model_library/ComfyModelChoices.js') =
          await import(uri);
        let notifications = 0,
          reported = 0;
        const count = (records: MutationRecord[]) => {
          for (const record of records)
            record.addedNodes.forEach((added) => {
              if (added instanceof Element)
                notifications +=
                  (added.matches(selector) ? 1 : 0) + added.querySelectorAll(selector).length;
            });
        };
        const watch = new MutationObserver(count);
        watch.observe(document.body, { childList: true, subtree: true });
        try {
          if (refresh === 'refreshComfyModelChoices') await choices.refreshComfyModelChoices(app);
          else await choices.refreshDiscoveredModelChoices(app, () => reported++);
          // A notification raised by the host's last step mounts with the next render.
          await new Promise((painted) =>
            requestAnimationFrame(() => requestAnimationFrame(painted)),
          );
        } finally {
          count(watch.takeRecords());
          watch.disconnect();
        }
        return { notifications, reported };
      },
      { refresh, selector: HOST_NOTIFICATION },
    );
    const after = await readField();
    const stable = await card.evaluate((n, old) => n === old, original);
    // SugarCubes can place its library picker over the native trigger. Open the preserved
    // Comfy control to observe the native choice publication independently of library metadata.
    await card
      .getByTestId('widget-select-default-trigger')
      .first()
      .evaluate((el) => (el as HTMLElement).click());
    // A loader that browses by folder opens in the selected model's folder; its native search
    // lists matches from every folder, as a flat list does.
    const search = page.getByTestId('widget-select-default-search-input').last();
    if (await search.isVisible().catch(() => false)) await search.fill(filename);
    const available = page.getByRole('option', { name: filename, exact: true });
    await expect(available)
      .toBeVisible()
      .catch(() => {});
    const visible = await available.isVisible();
    if (visible) await available.click();
    const chosen = await readField();
    return {
      details: { filename, before, after, chosen, ...raised },
      loader: {
        backend,
        absentBefore: !before.includes,
        refreshed: after.includes,
        oldSelection: after.selected === before.selected,
        stable,
        visible,
        applied: chosen.selected === filename,
      },
      ...raised,
    };
  } finally {
    await expect(await request.delete('/api/sugar-test-host/model-choice/' + token)).toBeOK();
  }
}

test(
  'a catalog refresh offers a newly installed checkpoint on the already mounted loader',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const { details, loader, notifications } = await refreshMountedLoader(
      page,
      request,
      'refreshComfyModelChoices',
    );
    const actual = { ...loader, announced: notifications > 0 };
    await observeInstalledBehavior(info, details, actual);
    expect(
      actual,
      'S110: the same native loader offers the new checkpoint after a host combo refresh the host announces, keeps its prior selection and accepts the newly visible option',
    ).toEqual({ ...OFFERED, announced: true });
  },
);

test(
  'a background model refresh offers a newly installed checkpoint without a host notification',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const reloadNodeDefs = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return typeof (app as unknown as { reloadNodeDefs?: unknown }).reloadNodeDefs;
    });
    if (reloadNodeDefs !== 'function') {
      await observeAbsentForm(
        info,
        'S184',
        { reload_node_defs: reloadNodeDefs },
        {
          capability:
            'The installed application has no reloadNodeDefs to republish node definitions apart from its announced combo refresh',
        },
      );
      return;
    }
    const { details, loader, notifications, reported } = await refreshMountedLoader(
      page,
      request,
      'refreshDiscoveredModelChoices',
    );
    const log = new ConditionLog();
    log.step('refresh', { phase: 'installed', offered: details.before.includes });
    log.step('refresh', {
      phase: 'reloaded',
      offered: details.after.includes,
      notifications,
      reported,
    });
    const actual = { ...loader, notifications, reported };
    await observeInstalledBehavior(info, { ...details, conditions: log.conditions }, actual);
    expect(
      actual,
      'S184: reloading node definitions offers the new checkpoint on the same native loader, keeps its prior selection, raises no host notification and reports no failure',
    ).toEqual({ ...OFFERED, notifications: 0, reported: 0 });
  },
);
test(
  'the mounted model picker narrows its choices through its deployed search worker',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const started: Worker[] = [];
    const track = (worker: Worker) => {
      if (new URL(worker.url()).pathname === SEARCH_WORKER) started.push(worker);
    };
    page.workers().forEach(track);
    page.on('worker', track);
    const { card } = await mountCheckpointLoader(page);
    const picker = card.locator('.sc-model-mount').getByRole('combobox');
    await picker.click();
    const listed = () =>
      page
        .getByRole('listbox', { name: 'Models' })
        .getByRole('option')
        .evaluateAll((options) =>
          options.map((option) => option.getAttribute('data-model-value')).sort(),
        );
    const seeded = ['compatibility-catalog-only.safetensors', 'compatibility-sd3.safetensors'];
    await expect
      .poll(async () => {
        const offered = await listed();
        return seeded.every((name) => offered.includes(name));
      }, 'The open picker lists both seeded root checkpoints before any search')
      .toBe(true);
    const log = new ConditionLog();
    log.step('search', { phase: 'opened', listedBoth: true });
    await picker.pressSequentially('sd3');
    await expect
      .poll(listed, 'Typing narrows the open picker to the checkpoint the text names')
      .toEqual(['compatibility-sd3.safetensors']);
    const matches = await listed();
    // A search worker that failed is terminated and the page filters instead; only a live worker
    // still answers with the name the search gave it.
    const workers = await Promise.all(
      started.map((worker) => worker.evaluate(() => self.name).catch(() => null)),
    );
    log.step('search', { phase: 'typed', matches, workers });
    const actual = { matches, workers };
    await observeInstalledBehavior(
      info,
      { served: started.map((worker) => worker.url()), conditions: log.conditions },
      actual,
    );
    await page.keyboard.press('Escape');
    expect(
      actual,
      'The mounted picker lists only the typed match and its one dedicated search worker, started from the script ComfyUI serves, is still answering',
    ).toEqual({
      matches: ['compatibility-sd3.safetensors'],
      workers: ['SugarCubes model search'],
    });
  },
);

/**
 * Comfy sorts model files by name with capitals first. By title, and without regard to case, the
 * file installed here would stand last instead of first.
 */
test(
  'the model picker lists checkpoints in the order of the native field',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const created = await request.post('/api/sugar-test-host/model-choice?prefix=Zebra-order');
    await expect(created).toBeOK();
    const { token, filename } = (await created.json()) as { token: string; filename: string };
    try {
      const { id, card } = await mountCheckpointLoader(page);
      await command(page, 'Comfy.RefreshNodeDefinitions');
      const offered = () =>
        page.evaluate(async (id) => {
          const { app } = await import('/scripts/app.js');
          const field = (app as unknown as Host).graph._nodes
            .find((node) => node.id === id)!
            .widgets.find((widget) => widget.name === 'ckpt_name')!;
          const values = field.options?.values;
          return typeof values === 'function' ? values.call(field) : (values ?? []);
        }, id);
      await expect.poll(offered, 'The native field offers the installed file').toContain(filename);
      const native = await offered();
      await card.locator('.sc-model-mount').getByRole('combobox').click();
      const listed = () =>
        page
          .getByRole('listbox', { name: 'Models' })
          .getByRole('option')
          .evaluateAll((options) =>
            options.map((option) => option.getAttribute('data-model-value')),
          );
      await expect.poll(async () => (await listed()).length).toBe(native.length);
      const picker = await listed();
      const position = native.indexOf(filename);
      await observeInstalledBehavior(
        info,
        { native, picker },
        { same: JSON.stringify(picker) === JSON.stringify(native), position },
      );
      await page.keyboard.press('Escape');
      expect(position, 'Comfy sorts the capital first, unlike an order by title').toBe(0);
      expect(picker, 'The picker keeps the order of the native field').toEqual(native);
    } finally {
      await request.delete('/api/sugar-test-host/model-choice/' + token);
    }
  },
);

test(
  'two native loader pickers with the same local ID apply only to their own Cube',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as North\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as South',
    );
    const setup = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      // The loaders join as one host change, so what follows a change has run before a picker
      // opens.
      h.canvas.emitBeforeChange?.();
      for (const root of h.graph._nodes) {
        const loader = window.LiteGraph!.createNode('CheckpointLoaderSimple') as unknown as Node;
        loader.id = 241;
        loader.pos = [410, 220];
        root.subgraph.add(loader);
      }
      h.canvas.emitAfterChange?.();
      return h.graph._nodes.map((root) => {
        const loader = root.subgraph._nodes.find((n) => n.type === 'CheckpointLoaderSimple')!;
        return {
          root: String(root.id),
          definition: Reflect.get(root.subgraph, 'id'),
          id: loader.id,
          initial: loader.widgets[0]?.value,
        };
      });
    });
    const values = async () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        return (app as unknown as Host).graph._nodes.map(
          (n) =>
            n.subgraph._nodes.find((x) => x.type === 'CheckpointLoaderSimple')!.widgets[0]?.value,
        );
      });
    const changes = [];
    for (const [i, filename] of [
      'compatibility-sd3.safetensors',
      'diffusers-only.safetensors',
    ].entries()) {
      // The first loader must retain its selection across a real catalog refresh.
      if (i === 1) {
        await refreshCheckpointCatalog(request);
      }
      await page.evaluate(async (i) => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as Host,
          owner = h.graph._nodes[i]!,
          g = owner.subgraph;
        h.canvas.openSubgraph(g, owner);
        h.canvas.centerOnNode(g._nodes.find((n) => n.type === 'CheckpointLoaderSimple')!);
      }, i);
      const row = fieldCard(page, setup[i]!.id);
      await expect(row).toBeVisible();
      await row.locator('[role=combobox][aria-label=ckpt_name]:visible').first().click();
      const option = page
        .getByRole('option')
        .filter({ hasText: filename.replace('.safetensors', '') })
        .first();
      await expect(option).toBeInViewport();
      await option.click();
      await command(page, 'Comfy.Graph.ExitSubgraph');
      changes.push(await values());
    }
    // Each loader's file in the prompt ComfyUI builds, under the execution address it gives it.
    const prompted = async () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as {
          graphToPrompt(): Promise<{
            output: Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
          }>;
        };
        const { output } = await h.graphToPrompt();
        return Object.entries(output)
          .filter(([, entry]) => entry.class_type === 'CheckpointLoaderSimple')
          .map(([key, entry]) => ({ key, value: String(entry.inputs?.ckpt_name) }));
      });
    const owns = (entries: { key: string; value: string }[], files: unknown[] | undefined) =>
      entries.length === 2 &&
      setup.every((loader, i) =>
        entries.some(
          (entry) => entry.key.endsWith(':' + String(loader.id)) && entry.value === files?.[i],
        ),
      );
    const prompt = await prompted();
    // Reloading the saved workflow brings each loader back under its own Cube with its own file.
    const reloaded = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
      return h.graph._nodes.map((root) => {
        const loader = root.subgraph._nodes.find((n) => n.type === 'CheckpointLoaderSimple')!;
        return { root: String(root.id), id: loader.id, value: loader.widgets[0]?.value };
      });
    });
    const reloadedPrompt = await prompted();
    const actual = {
      bothMounted: setup.length === 2,
      distinctRoot: setup[0]!.root !== setup[1]!.root,
      distinctGraphs: setup[0]!.definition !== setup[1]!.definition,
      first: [
        changes[0]?.[0] === 'compatibility-sd3.safetensors',
        changes[0]?.[1] === setup[1]?.initial,
      ],
      final: changes[1],
      prompt: owns(prompt, changes[1]),
      reloaded: reloaded.map((loader) => loader.value),
      reloadedAddresses: reloaded.every(
        (loader, i) => loader.root === setup[i]!.root && loader.id === setup[i]!.id,
      ),
      reloadedPrompt: owns(reloadedPrompt, changes[1]),
    };
    const addressMode =
      setup[0]!.id === setup[1]!.id
        ? 'shared local ID'
        : 'host reassigned the requested duplicate ID';
    info.annotations.push({ type: 'native-address-mode', description: addressMode });
    await observeInstalledBehavior(
      info,
      {
        setup,
        changes,
        requestedLocalId: 241,
        addressMode,
        // The shared-ID claim is proven live only on a host that kept both requested IDs.
        precondition: { sharedLocalId: setup[0]!.id === setup[1]!.id },
        prompt,
        reloaded,
        reloadedPrompt,
        // Read back from the graphs the host built: the report decides from these whether the
        // loaders shared one ID or the host renumbered the duplicate.
        addresses: {
          requested: [241, 241],
          actual: setup.map((loader) => loader.id),
          graphs: setup.map((loader) => loader.definition),
          source: 'live',
        },
      },
      actual,
    );
    expect(
      actual,
      'S109: picking a checkpoint inside each real nested graph addresses its own loader when both request the same local ID, in the prompt and after a reload',
    ).toEqual({
      bothMounted: true,
      distinctRoot: true,
      distinctGraphs: true,
      first: [true, true],
      final: ['compatibility-sd3.safetensors', 'diffusers-only.safetensors'],
      prompt: true,
      reloaded: ['compatibility-sd3.safetensors', 'diffusers-only.safetensors'],
      reloadedAddresses: true,
      reloadedPrompt: true,
    });
  },
);

test(
  'model choices that read alike are told apart by file and keep the intended file in each Cube',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const twin = 'twins/twin-b.safetensors';
    const namesake = 'secondary/same-name.safetensors';
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    // The adjacent metadata names both twins alike only once the catalog has read it.
    await refreshCheckpointCatalog(request);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as North\nuse "Artificial-Sweetener/Base-Cubes/Invert.cube" as South',
    );
    const loaders = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as Host;
      h.canvas.emitBeforeChange?.();
      for (const root of h.graph._nodes) {
        const loader = window.LiteGraph!.createNode('CheckpointLoaderSimple') as unknown as Node;
        loader.pos = [410, 220];
        root.subgraph.add(loader);
      }
      h.canvas.emitAfterChange?.();
      return h.graph._nodes.map((root) => ({
        root: String(root.id),
        id: root.subgraph._nodes.find((n) => n.type === 'CheckpointLoaderSimple')!.id,
      }));
    });
    const values = async () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        return (app as unknown as Host).graph._nodes.map((n) =>
          // Comfy on Windows names a model in a folder with a backslash.
          String(
            n.subgraph._nodes.find((x) => x.type === 'CheckpointLoaderSimple')!.widgets[0]?.value,
          ).replaceAll('\\', '/'),
        );
      });
    const openLoader = async (index: number) => {
      await page.evaluate(async (index) => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as Host,
          owner = h.graph._nodes[index]!,
          g = owner.subgraph;
        h.canvas.openSubgraph(g, owner);
        h.canvas.centerOnNode(g._nodes.find((n) => n.type === 'CheckpointLoaderSimple')!);
      }, index);
      const row = fieldCard(page, loaders[index]!.id);
      await expect(row).toBeVisible();
      return row.locator('[role=combobox][aria-label=ckpt_name]:visible').first();
    };
    const wall = page.getByRole('listbox', { name: 'Models' });
    // What one open wall shows for the option announced by this name.
    const option = (name: string) =>
      wall.getByRole('option', { name, exact: true }).evaluate((tile) => ({
        name: tile.getAttribute('aria-label'),
        file: tile.querySelector('.sc-model-file')?.textContent ?? null,
      }));
    const log = new ConditionLog();
    const otherTwin = 'twins/twin-a.safetensors';
    const otherNamesake = 'active/same-name.safetensors';
    const verifyFiles = async (reversed: boolean) => {
      const files = reversed ? [otherTwin, otherNamesake] : [twin, namesake];
      await refreshCheckpointCatalog(request);
      expect(await values()).toEqual(files);
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const h = app as unknown as Host;
        await h.loadGraphData(h.graph.serialize());
      });
      log.step('identity', {
        phase: reversed ? 'reloaded-reversed' : 'reloaded',
        values: await values(),
      });
      const prompted = await page.evaluate(
        async (roots) => {
          const { app } = await import('/scripts/app.js');
          const { output } = (await (
            app as unknown as { graphToPrompt(): Promise<{ output: Record<string, unknown> }> }
          ).graphToPrompt()) as {
            output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
          };
          // Each Cube's loader is prompted under its Cube's node ID.
          return roots.map(
            (root) =>
              Object.entries(output).find(
                ([key, node]) =>
                  key.startsWith(root + ':') && node.class_type === 'CheckpointLoaderSimple',
              )?.[1].inputs.ckpt_name ?? null,
          );
        },
        loaders.map((loader) => loader.root),
      );
      log.step('identity', {
        phase: reversed ? 'prompt-reversed' : 'prompt',
        values: prompted.map((value) => String(value).replaceAll('\\', '/')),
      });
      expect(log.conditions.identity?.at(-1)).toMatchObject({ values: files });
    };
    try {
      const north = await openLoader(0);
      await north.click();
      await expect(wall).toBeVisible();
      // The wall mounts only its visible rows, so each pair is brought into view by a search.
      await north.fill('same-name');
      await expect(wall.getByRole('option')).toHaveCount(2);
      const namesakes = [
        await option('same-name, active/same-name.safetensors'),
        await option('same-name, secondary/same-name.safetensors'),
      ];
      await north.fill('twin');
      await expect(wall.getByRole('option')).toHaveCount(2);
      const twins = [
        await option('Twin Checkpoint, v1, twin-a.safetensors'),
        await option('Twin Checkpoint, v1, twin-b.safetensors'),
      ];
      const shown = [...twins, ...namesakes];
      log.step('identity', {
        phase: 'listed',
        files: shown.map((entry) => entry.file),
        names: shown.map((entry) => entry.name),
        distinctNames: new Set(shown.map((entry) => entry.name)).size === shown.length,
      });
      // The accessible name alone finds the twin; no hover reveals it.
      await wall.getByRole('option', { name: 'Twin Checkpoint, v1, twin-b.safetensors' }).click();
      await expect(north).toHaveValue('Twin Checkpoint - v1 (twin-b.safetensors)');
      log.step('identity', {
        phase: 'pointer',
        field: await north.inputValue(),
        values: await values(),
      });
      await command(page, 'Comfy.Graph.ExitSubgraph');
      await refreshCheckpointCatalog(request);
      const south = await openLoader(1);
      await south.click();
      await expect(wall).toBeVisible();
      await south.pressSequentially('secondary/same');
      await expect(wall.getByRole('option')).toHaveCount(1);
      await south.press('Enter');
      await expect(south).toHaveValue('same-name (secondary/same-name.safetensors)');
      log.step('identity', {
        phase: 'keyboard',
        field: await south.inputValue(),
        values: await values(),
      });
      await command(page, 'Comfy.Graph.ExitSubgraph');
      await verifyFiles(false);

      const keyboardTwin = await openLoader(0);
      await keyboardTwin.click();
      await keyboardTwin.pressSequentially('twin-a');
      await expect(wall.getByRole('option')).toHaveCount(1);
      await expect(wall.getByRole('option')).toHaveAccessibleName(
        'Twin Checkpoint, v1, twin-a.safetensors',
      );
      await keyboardTwin.press('Enter');
      await expect(keyboardTwin).toHaveValue('Twin Checkpoint - v1 (twin-a.safetensors)');
      log.step('identity', {
        phase: 'keyboard-twin',
        field: await keyboardTwin.inputValue(),
        values: await values(),
      });
      await command(page, 'Comfy.Graph.ExitSubgraph');
      const pointerNamesake = await openLoader(1);
      await pointerNamesake.click();
      await pointerNamesake.fill('same-name');
      await expect(wall.getByRole('option')).toHaveCount(2);
      await wall
        .getByRole('option', { name: 'same-name, active/same-name.safetensors', exact: true })
        .click();
      await expect(pointerNamesake).toHaveValue('same-name (active/same-name.safetensors)');
      log.step('identity', {
        phase: 'pointer-namesake',
        field: await pointerNamesake.inputValue(),
        values: await values(),
      });
      await command(page, 'Comfy.Graph.ExitSubgraph');
      await verifyFiles(true);
    } finally {
      await info.attach('measured-host-state', {
        body: JSON.stringify({ loaders, conditions: log.conditions }),
        contentType: 'application/json',
      });
    }
  },
);

test('the real sampler exposes its native number domain and ordered choices while excluding its execution control', async ({
  loaded: page,
  request,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const schema = await request.get('/api/object_info/KSampler');
  await expect(schema).toBeOK();
  const raw = (await schema.json()).KSampler.input.required;
  const choices: Array<string> = Array.isArray(raw.sampler_name[0])
    ? raw.sampler_name[0]
    : raw.sampler_name[1].options;
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const n = window.LiteGraph!.createNode('KSampler') as unknown as Node;
    n.pos = [350, 200];
    h.graph.add(n);
    h.canvas.centerOnNode(n);
    const uri = '/extensions/SugarCubes/comfyui/ui/relations/infrastructure/NativeFieldContract.js';
    const {
      nativeFieldDomain,
    }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeFieldContract.js') =
      await import(uri);
    const find = (key: string) => {
      const w = n.widgets.find((w) => w.name === key);
      return w
        ? nativeFieldDomain(n as unknown as ComfyNode, w as unknown as ComfyWidget)
        : 'missing';
    };
    return {
      id: n.id,
      steps: find('steps'),
      sampler: find('sampler_name'),
      transient: find('control_after_generate'),
    };
  });
  await expect(fieldCard(page, observed.id)).toBeVisible();
  const sampler =
    typeof observed.sampler === 'object' && observed.sampler?.kind === 'choice'
      ? observed.sampler.values
      : [];
  const actual = {
    steps: observed.steps,
    sameChoices: JSON.stringify(sampler) === JSON.stringify(choices),
    nonempty: sampler.length > 1,
    transient: observed.transient,
  };
  await observeInstalledBehavior(info, { schema: { steps: raw.steps, choices }, observed }, actual);
  expect(
    actual,
    'S112: mounted KSampler steps obey the installed integer schema, sampler options match its complete ordered list, and control_after_generate is excluded',
  ).toEqual({
    steps: {
      kind: 'number',
      minimum: raw.steps[1].min,
      maximum: raw.steps[1].max,
      step: raw.steps[1].step ?? 1,
      integer: true,
    },
    sameChoices: true,
    nonempty: true,
    transient: null,
  });
});
test('changing one promoted native seed mode preserves the neighboring Cube and its saved mode', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const source = 'use "Artificial-Sweetener/Base-Cubes/NativeSeeds.cube" as ';
  await importIntoBlank(page, source + 'FirstNoise\n' + source + 'SecondNoise');
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const uri = '/extensions/SugarCubes/comfyui/ui/surface/appearance/ComfyNativeSeedControl.js';
    const {
      readNativeSeedControl,
    }: typeof import('../../../frontend/comfyui/ui/surface/appearance/ComfyNativeSeedControl.js') =
      await import(uri);
    const sample = () =>
      h.graph._nodes.map((root) => {
        const leaf = root.subgraph._nodes.find((n) => n.type === 'RandomNoise')!,
          mode = leaf.widgets.find((w) => w.name === 'control_after_generate');
        const control = readNativeSeedControl(
          root as unknown as Record<string, unknown>,
          'input.seed',
          true,
        );
        return {
          alias: root.title,
          mode: mode?.value ?? null,
          rootMode: control?.readMode() ?? null,
          modes: control?.modes ?? [],
          seed: leaf.widgets.find((w) => w.name === 'noise_seed')?.value,
        };
      });
    for (const root of h.graph._nodes)
      readNativeSeedControl(
        root as unknown as Record<string, unknown>,
        'input.seed',
        true,
      )?.writeMode('fixed');
    const before = sample();
    const control = readNativeSeedControl(
      h.graph._nodes[1] as unknown as Record<string, unknown>,
      'input.seed',
      true,
    );
    control?.writeMode('increment');
    const edited = sample();
    await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
    return { before, edited, reopened: sample() };
  });
  const modes = (r: typeof state.before) => r.map((n) => [n.mode, n.rootMode]);
  const actual = {
    admitted: state.before.every((n) => n.modes.includes('increment')),
    prior: modes(state.before),
    changed: modes(state.edited),
    saved: modes(state.reopened),
    valuesRetained: state.before.every((n, i) => n.seed === state.reopened[i]?.seed),
  };
  await observeInstalledBehavior(info, state, actual);
  expect(
    actual,
    'S111: the second promoted seed changes to increment on its true inner widget and survives reopening; the first stays fixed',
  ).toEqual({
    admitted: true,
    prior: [
      ['fixed', 'fixed'],
      ['fixed', 'fixed'],
    ],
    changed: [
      ['fixed', 'fixed'],
      ['increment', 'increment'],
    ],
    saved: [
      ['fixed', 'fixed'],
      ['increment', 'increment'],
    ],
    valuesRetained: true,
  });
});
