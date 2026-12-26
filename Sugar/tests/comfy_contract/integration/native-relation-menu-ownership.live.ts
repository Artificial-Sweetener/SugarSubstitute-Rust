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

import { test, expect } from '../support/LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import type { WorkflowRelations } from '../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js';

async function mountedChoices(page: Page, longList = false) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
  const lease = await page.evaluateHandle(async () => {
    const uri = '/extensions/SugarCubes/comfyui/ui/relations/application/WorkflowRelations.js';
    const {
      WorkflowRelations,
    }: typeof import('../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js') =
      await import(uri);
    let owner: WorkflowRelations | undefined,
      values = 0;
    const proto = WorkflowRelations.prototype,
      original = proto.reconcile;
    proto.reconcile = function (...args) {
      owner = this;
      if (args[0] === false) values++;
      return original.apply(this, args);
    };
    return {
      get: () => owner,
      values: () => values,
      release: () => {
        proto.reconcile = original;
      },
    };
  });
  const cube = 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as ';
  await importIntoBlank(page, cube + 'First\n' + cube + 'Second\n' + cube + 'Third');
  const scene = await lease.evaluateHandle(async (l, longList) => {
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const { app } = await import('/scripts/app.js');
    const {
      NativeRelationWidgetRenderer,
    }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js') =
      await import(base + 'relations/infrastructure/NativeRelationWidgetRenderer.js');
    const h = app as unknown as {
      graph: { serialize(): Record<string, unknown> };
      loadGraphData(d: unknown): Promise<void>;
    };
    const rt = () => {
      const r = l.get();
      if (!r) throw Error('Missing active workflow relations');
      return r;
    };
    const rows = () =>
      rt()
        .snapshot()
        .nodes.filter((x) => ['First', 'Second', 'Third'].includes(x.cubeLabel));
    const byName = (name: string) => rows().find((x) => x.cubeLabel === name)!;
    const errors: string[] = [];
    const renderer = new NativeRelationWidgetRenderer(document, (e) => errors.push(String(e)));
    const field = document.createElement('div');
    field.dataset.compatibilityRelation = '';
    field.className = 'sc-field-relation';
    Object.assign(field.style, {
      position: 'fixed',
      left: '125px',
      top: '135px',
      width: '186px',
      zIndex: '150',
    });
    document.body.append(field);
    const custom = document.createElement('select');
    custom.setAttribute('aria-label', 'Independent custom filter');
    custom.add(new Option('Violet', 'violet'));
    custom.add(new Option('Green', 'green'));
    field.after(custom);
    Object.assign(custom.style, { position: 'fixed', top: '203px', left: '125px', zIndex: '150' });
    const selected = () => rt().snapshot().state.nodeLinks[byName('Third').id] ?? '';
    const update = () =>
      mount.update(selected(), [
        { value: '', label: 'Independent', blockers: [] },
        ...rows()
          .filter((r) => r.cubeLabel !== 'Third')
          .map((n) => ({ value: n.id, label: '🔗 ' + n.cubeLabel, blockers: [] })),
        ...(longList
          ? Array.from({ length: 80 }, (_, i) => ({
              value: 'literal-' + i,
              label: 'Choice ' + i,
              blockers: [],
            }))
          : []),
      ]);
    const attach = () =>
      renderer.mountChoice(field, 'Link Third', (value) => {
        rt().linkNode(byName('Third').id, value || null);
        update();
      });
    let mount = attach();
    update();
    return {
      values: () => l.values(),
      rows: () => rows().map((x) => ({ id: x.id, label: x.cubeLabel })),
      errors,
      selected,
      save: () => JSON.parse(JSON.stringify(h.graph.serialize())),
      restore: async (payload: unknown) => {
        await h.loadGraphData(payload);
        rt().reconcile();
      },
      mountAgain: () => {
        mount.dispose();
        mount = attach();
        update();
      },
      linked: (target: string, source: string | null) => {
        rt().linkNode(byName(target).id, source ? byName(source).id : null);
        update();
      },
      links: () => ({ ...rt().snapshot().state.nodeLinks }),
      dispose: () => {
        mount.dispose();
        l.release();
        custom.remove();
        field.remove();
      },
    };
  }, longList);
  const field = page.locator('[data-compatibility-relation]');
  const trigger = field
    .locator('[role=combobox], [data-testid=widget-select-default-trigger]')
    .first();
  const waitTrigger = () =>
    trigger.waitFor({ state: 'visible' }).then(
      () => true,
      () => false,
    );
  const open = async () => {
    if (!(await waitTrigger())) return false;
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
      await trigger.press('ArrowDown');
      await expect
        .poll(() => trigger.getAttribute('aria-expanded'))
        .toBe('true')
        .catch(() => {});
    }
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    return true;
  };
  const pick = async (label: string) => {
    if (!(await open())) return false;
    const option = page
      .getByRole('option', { name: label, exact: true })
      .filter({ visible: true })
      .last();
    if (
      !(await option.waitFor({ state: 'visible' }).then(
        () => true,
        () => false,
      ))
    )
      return false;
    await option.click();
    return true;
  };
  const displayed = () =>
    trigger.evaluateAll(
      (es) =>
        es.map((e) => ({
          text: e.textContent?.trim(),
          title: e.querySelector(':scope > span')?.getAttribute('title'),
          display: e.querySelector(':scope > span')?.getAttribute('data-sc-link-display'),
        }))[0] ?? null,
    );
  return { scene, trigger, waitTrigger, open, pick, displayed };
}
test(
  'a native related choice displays the named source while its exact workflow identity survives remount',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, pick, displayed, waitTrigger } = await mountedChoices(page);
    const rows = await scene.evaluate((s) => s.rows());
    const first = rows.find((n) => n.label === 'First')!;
    const selected = await pick('🔗 First');
    await page.waitForTimeout(80);
    const before = await displayed();
    const id = await scene.evaluate((s) => s.selected());
    const payload = await scene.evaluate((s) => s.save());
    const persisted =
      payload.extra?.sugarcubes_relations?.nodeLinks?.[rows.find((n) => n.label === 'Third')!.id] ??
      null;
    await scene.evaluate(async (s, graph) => {
      await s.restore(graph);
      s.mountAgain();
    }, payload);
    await waitTrigger();
    await page.waitForTimeout(80);
    const after = await displayed();
    const reopened = await scene.evaluate((s) => s.selected());
    const outcome = {
      offered: selected,
      stored: id === first.id && persisted === first.id,
      reopened: reopened === first.id,
      before: before?.text ?? null,
      after: after?.text ?? null,
      tooltip: after?.title ?? null,
    };
    await observeInstalledBehavior(
      info,
      {
        rows,
        before,
        after,
        id,
        persisted,
        reopened,
        errors: await scene.evaluate((s) => s.errors),
      },
      outcome,
    );
    expect(
      outcome,
      'The selection stores the First node ID; the mounted and reopened native select display 🔗 First with its full accessible title',
    ).toEqual({
      offered: true,
      stored: true,
      reopened: true,
      before: '🔗 First',
      after: '🔗 First',
      tooltip: '🔗 First',
    });
  },
);
test(
  'replacing an open native select releases the original inline search and leaves a custom combobox usable',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, trigger, waitTrigger, open } = await mountedChoices(page, true);
    await open();
    await page
      .getByTestId('widget-select-default-search-input')
      .last()
      .waitFor({ state: 'attached' })
      .catch(() => {});
    const captured = await page.evaluateHandle(() => {
      const field = document.querySelector('[data-compatibility-relation]');
      return {
        trigger: field?.querySelector('[role=combobox]'),
        input: document.querySelector<HTMLInputElement>(
          '[data-testid=widget-select-default-search-input]',
        ),
        custom: document.querySelector('select[aria-label="Independent custom filter"]')!,
      };
    });
    const read = () =>
      captured.evaluate((s) => ({
        open: s.trigger?.getAttribute('aria-expanded'),
        target: s.trigger?.hasAttribute('data-sc-inline-search-target') ?? false,
        search: s.input?.hasAttribute('data-sc-inline-search') ?? false,
        connected: s.trigger?.isConnected ?? false,
        inputConnected: s.input?.isConnected ?? false,
        customTagged: s.custom.hasAttribute('data-sc-inline-search-target'),
      }));
    await expect
      .poll(async () => (await read()).search)
      .toBe(true)
      .catch(() => {});
    const before = await read();
    await scene.evaluate((s) => s.mountAgain());
    await page.keyboard.press('Escape');
    await waitTrigger();
    await page.getByLabel('Independent custom filter').selectOption('green');
    await page.waitForTimeout(100);
    const after = await read();
    const outcome = {
      owned: before.target && before.search,
      retired: !after.connected && !after.inputConnected,
      released: !after.target && !after.search,
      replacement: (await trigger.count()) === 1,
      closed: (await page.getByRole('listbox').filter({ visible: true }).count()) === 0,
      custom: await page.getByLabel('Independent custom filter').inputValue(),
      untouched: !before.customTagged && !after.customTagged,
    };
    await observeInstalledBehavior(
      info,
      { before, after, errors: await scene.evaluate((s) => s.errors) },
      outcome,
    );
    expect(
      outcome,
      'The decorated native search and field release their markers after remount and Escape. The separate custom combobox selects Green',
    ).toEqual({
      owned: true,
      retired: true,
      released: true,
      replacement: true,
      closed: true,
      custom: 'green',
      untouched: true,
    });
  },
);
test(
  'switching between workflows with overlapping node IDs restores only that workflows relation source and edits',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, pick, displayed, waitTrigger } = await mountedChoices(page);
    const rows = await scene.evaluate((s) => s.rows());
    await scene.evaluate((s) => s.linked('Third', 'First'));
    const first = await scene.evaluate((s) => s.save());
    await scene.evaluate((s) => s.linked('Third', 'Second'));
    const second = await scene.evaluate((s) => s.save());
    const read = async (graph: unknown) => {
      await scene.evaluate(async (s, g) => {
        await s.restore(g);
        s.mountAgain();
      }, graph);
      await waitTrigger();
      return {
        id: await scene.evaluate((s) => s.selected()),
        display: await displayed(),
        links: await scene.evaluate((s) => s.links()),
      };
    };
    const a = await read(first);
    const touched = await pick('Independent');
    const independent = await scene.evaluate((s) => s.selected());
    const b = await read(second);
    const again = await read(first);
    const label = (id: string) => rows.find((n) => n.id === id)?.label ?? null;
    const outcome = {
      sources: [a, b, again].map((x) => label(x.id)),
      labels: [a, b, again].map((x) => x.display?.text ?? null),
      edited: touched && independent === '',
    };
    await observeInstalledBehavior(info, { rows, a, b, again, independent }, outcome);
    expect(
      outcome,
      'After loading each workflow the same target ID uses its own saved source. Clearing it in the open workflow leaves both saved copies intact',
    ).toEqual({
      sources: ['First', 'Second', 'First'],
      labels: ['🔗 First', '🔗 Second', '🔗 First'],
      edited: true,
    });
  },
);

test(
  'native card edits reach relations while a popup interaction keeps its source and target field',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, open, waitTrigger } = await mountedChoices(page, true);
    await waitTrigger();
    const rows = await scene.evaluate((s) => s.rows());
    const plain = page.locator('.lg-node').filter({ visible: true }).first();
    const plainEdit = await plain.evaluate(async (card) => {
      const input = card.querySelector('input,textarea') ?? card;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
      return input.tagName;
    });
    const oldCount = await scene.evaluate((s) => s.values());
    await plain.evaluate(async (card) => {
      card.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const delta = await scene.evaluate((s, n) => s.values() - n, oldCount);
    await open();
    const list = page.getByRole('listbox').filter({ visible: true }).last();
    const option = list.getByRole('option', { name: '🔗 Second', exact: true }).first();
    const opened = await option.waitFor({ state: 'visible' }).then(
      () => true,
      () => false,
    );
    const seen = await scene.evaluate((s) => s.values());
    if (opened)
      await option.evaluate(async (e) => {
        e.dispatchEvent(new Event('input', { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
      });
    const extra = await scene.evaluate((s, n) => s.values() - n, seen);
    if (opened) await option.click().catch(() => {});
    const links = await scene.evaluate((s) => s.links());
    const serialized = await scene.evaluate(
      (s) => s.save().extra?.sugarcubes_relations?.nodeLinks ?? {},
    );
    const id = (name: string) => rows.find((n) => n.label === name)!.id;
    const outcome = {
      card: delta > 0,
      popup: opened,
      extra,
      active: links[id('Third')] === id('Second'),
      persisted: serialized[id('Third')] === id('Second'),
      adjacent: !links[id('First')] && !links[id('Second')],
    };
    await observeInstalledBehavior(
      info,
      { rows, links, serialized, plainEdit, delta, extra },
      outcome,
    );
    expect(
      outcome,
      'Card changes reconcile values, native popup input leaves the field alone and selecting Second changes only Third in the active and serialized workflow',
    ).toEqual({ card: true, popup: true, extra: 0, active: true, persisted: true, adjacent: true });
  },
);

test('refreshing installed combo definitions preserves bilinear and offers the restored lanczos option on the mounted node', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  // The server first answers without lanczos, the way an installed definition changes; each host
  // reads the definitions it refreshes from the server, whichever of its own methods asks.
  const definitions = '**/object_info';
  await page.route(definitions, async (route) => {
    type InputSpec = [string | string[], { options?: string[] }?];
    const response = await route.fetch();
    const defs = (await response.json()) as Record<
      string,
      { input: { required: Record<string, InputSpec> } }
    >;
    const spec = defs.ImageScale!.input.required.upscale_method!;
    if (Array.isArray(spec[0])) spec[0] = spec[0].filter((n) => n !== 'lanczos');
    else if (spec[1]?.options) spec[1].options = spec[1].options.filter((n) => n !== 'lanczos');
    await route.fulfill({ response, json: defs });
  });
  const s = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as {
      loadGraphData(x: unknown): Promise<void>;
      graph: { add(n: unknown): void };
      canvas: { centerOnNode(n: unknown): void };
      refreshComboInNodes(): Promise<unknown>;
    };
    await h.loadGraphData({ version: 0.4, nodes: [], groups: [], links: [], extra: {} });
    const n = window.LiteGraph!.createNode('ImageScale')!;
    h.graph.add(n);
    h.canvas.centerOnNode(n);
    const w = n.widgets!.find((w) => w.name === 'upscale_method')!;
    w.value = 'bilinear';
    await h.refreshComboInNodes();
    const events: string[] = [];
    for (const kind of ['prepare', 'change'])
      document.addEventListener('sugarcubes-native-node-card-' + kind, (e) => {
        if ((e as CustomEvent).detail.reason === 'native-choices') events.push(kind);
      });
    const read = () => ({
      id: String(n.id),
      value: String(w.value),
      choices: [...((w.options?.values ?? []) as string[])],
    });
    return { read, refresh: () => h.refreshComboInNodes(), events };
  });
  await page.unroute(definitions);
  const before = await s.evaluate((s) => s.read());
  await s.evaluate((s) => s.refresh());
  const after = await s.evaluate((s) => s.read());
  const card = page.locator('.lg-node[data-node-id="' + before.id + '"]'),
    field = card
      .getByRole('combobox', { name: 'upscale_method', exact: true })
      .or(card.getByTestId('widget-select-default-trigger').filter({ hasText: 'bilinear' }))
      .first();
  const present = await field.waitFor({ state: 'visible' }).then(
    () => true,
    () => false,
  );
  if (present) await field.click().catch(() => {});
  const offered = await page
    .getByRole('option', { name: 'lanczos', exact: true })
    .last()
    .waitFor({ state: 'visible' })
    .then(
      () => true,
      () => false,
    );
  const events = await s.evaluate((s) => s.events);
  const outcome = {
    original: before.choices.includes('bilinear'),
    newAtStart: before.choices.includes('lanczos'),
    retained: after.value,
    newInDomain: after.choices.includes('lanczos'),
    present,
    offered,
    events,
  };
  await observeInstalledBehavior(info, { before, after, present, offered, events }, outcome);
  expect(
    outcome,
    'Refreshing the installed ImageScale definition preserves bilinear and makes lanczos selectable on the same mounted node; SugarCubes prepares then refreshes the card once',
  ).toEqual({
    original: true,
    newAtStart: false,
    retained: 'bilinear',
    newInDomain: true,
    present: true,
    offered: true,
    events: ['prepare', 'change'],
  });
});

/** Read whether masonry presents its fields and how many fields each Cube face shows. */
async function workspacePresentation(page: Page) {
  return page.evaluate(() => {
    const fields = 'input, textarea, select, button[role="combobox"], [role="slider"]';
    const section = document.querySelector<HTMLElement>('section.sugarcubes-workflow-masonry');
    const shown =
      !!section &&
      section.isConnected &&
      !section.hasAttribute('data-sc-masonry-preparing') &&
      getComputedStyle(section).display !== 'none' &&
      getComputedStyle(section).opacity !== '0';
    return {
      masonry: shown,
      masonryFields: shown ? section.querySelectorAll(fields).length : 0,
      faceFields: [...document.querySelectorAll('.lg-node[data-sugarcube-node="true"]')].map(
        (face) => face.querySelectorAll(fields).length,
      ),
    };
  });
}

test(
  'graph and masonry switch both ways while one Cube prompt follows another Cube',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const lease = await page.evaluateHandle(async () => {
      const uri = '/extensions/SugarCubes/comfyui/ui/relations/application/WorkflowRelations.js';
      const {
        WorkflowRelations,
      }: typeof import('../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js') =
        await import(uri);
      let owner: WorkflowRelations | undefined;
      const proto = WorkflowRelations.prototype,
        original = proto.reconcile;
      proto.reconcile = function (...args) {
        owner = this;
        return original.apply(this, args);
      };
      return {
        get: () => owner,
        release: () => {
          proto.reconcile = original;
        },
      };
    });
    const cube = 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as ';
    await importIntoBlank(page, cube + 'Leader\n' + cube + 'Follower');
    const linked = await lease.evaluate((l) => {
      const rt = l.get();
      if (!rt) throw Error('Missing active workflow relations');
      l.release();
      const rows = rt.snapshot().nodes;
      const leader = rows.find((r) => r.cubeLabel === 'Leader'),
        follower = rows.find((r) => r.cubeLabel === 'Follower');
      if (!leader || !follower) throw Error('Missing the imported prompt rows');
      rt.linkNode(follower.id, leader.id);
      return rt.snapshot().state.nodeLinks[follower.id] === leader.id;
    });
    const toggle = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const commands = (
          app as unknown as {
            extensionManager: { command: { execute(id: string): Promise<void> } };
          }
        ).extensionManager.command;
        await commands.execute('SugarCubes.ToggleMasonry');
      });
    const facesPresented = (s: Awaited<ReturnType<typeof workspacePresentation>>) =>
      !s.masonry && s.faceFields.length === 2 && s.faceFields.every((n) => n > 0);
    // A face mounts its prompt before the choice that shows the link, so its fields are counted
    // once that choice names the Leader.
    const followerLink = page
      .locator('.lg-node[data-sugarcube-node="true"]')
      .getByRole('combobox', { name: 'Link Follower · Positive prompt', exact: true });
    await expect
      .poll(() => workspacePresentation(page).then(facesPresented), {
        message: 'Both imported Cube faces present their fields in the graph',
      })
      .toBe(true);
    await expect(followerLink, 'The Follower face shows the link to the Leader').toContainText(
      'Leader',
    );
    const graphBefore = await workspacePresentation(page);
    await toggle();
    await expect
      .poll(() => workspacePresentation(page).then((s) => s.masonry && s.masonryFields > 0), {
        message: 'Masonry presents its fields although the Follower prompt follows the Leader',
      })
      .toBe(true);
    const masonry = await workspacePresentation(page);
    await toggle();
    await expect
      .poll(() => workspacePresentation(page).then(facesPresented), {
        message: 'Returning to the graph gives both Cube faces their fields back',
      })
      .toBe(true);
    await expect(followerLink, 'The returned Follower face shows the link again').toContainText(
      'Leader',
    );
    const graphAfter = await workspacePresentation(page);
    const outcome = {
      linked,
      masonry: masonry.masonry,
      fieldsReturned: graphAfter.faceFields.join() === graphBefore.faceFields.join(),
    };
    await observeInstalledBehavior(info, { graphBefore, masonry, graphAfter }, outcome);
    expect(
      outcome,
      'The node link holds, masonry shows, and the graph faces show the same fields as before',
    ).toEqual({ linked: true, masonry: true, fieldsReturned: true });
  },
);
