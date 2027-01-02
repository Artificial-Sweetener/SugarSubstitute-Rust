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

import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { test, expect } from '../support/LiveComfy.js';
import { command, waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';
import type { SubmittedSeed } from '../../../frontend/comfyui/ui/execution/domain/WorkflowSeed.js';
interface SeedWidget extends Record<string, unknown> {
  name: string;
  value: unknown;
  linkedWidgets?: SeedWidget[];
  hidden?: boolean;
  options?: { hidden?: boolean };
}
interface NativeNode {
  id: string | number;
  pos: number[];
  title: string;
  widgets: SeedWidget[];
  connect(a: number, n: NativeNode, b: number): void;
}
interface Host {
  graph: { add(n: NativeNode): void; _nodes: NativeNode[]; serialize(): unknown };
  canvas: { centerOnNode(n: NativeNode): void };
  queuePrompt(i: number, n: number): Promise<unknown>;
  loadGraphData(d: unknown): Promise<void>;
}
const digits = 2468135790123;
async function seedScene(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
  const scene = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const u = '/extensions/SugarCubes/comfyui/ui/';
    const {
      WorkflowRelations,
    }: typeof import('../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js') =
      await import(u + 'relations/application/WorkflowRelations.js');
    const {
      WorkflowSeedHistory,
    }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowSeedHistory.js') =
      await import(u + 'execution/application/WorkflowSeedHistory.js');
    let owner: InstanceType<typeof WorkflowRelations> | undefined;
    const p = WorkflowRelations.prototype,
      reconcile = p.reconcile;
    p.reconcile = function (...args) {
      owner = this;
      return reconcile.apply(this, args);
    };
    const history = WorkflowSeedHistory.prototype,
      record = history.record;
    const accepted: SubmittedSeed[] = [];
    history.record = function (session, order, values) {
      accepted.push(...values);
      return record.call(this, session, order, values);
    };
    await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    const add = (type: string, x: number) => {
      const n = window.LiteGraph!.createNode(type) as unknown as NativeNode;
      n.pos = [x, 140];
      h.graph.add(n);
      return n;
    };
    const node = add('RandomNoise', 150);
    node.title = 'Recorded noise seed';
    const image = add('EmptyImage', 750),
      save = add('PreviewImage', 1180);
    for (const w of image.widgets) if (['width', 'height'].includes(w.name)) w.value = 16;
    image.connect(0, save, 0);
    h.canvas.centerOnNode(node);
    const native = () => h.graph._nodes.find((n) => n.title === 'Recorded noise seed')!;
    const widget = () => native().widgets.find((w) => w.name === 'noise_seed')!;
    const mode = () =>
      widget().linkedWidgets?.find((w) => w.name === 'control_after_generate') ??
      native().widgets.find((w) => w.name === 'control_after_generate')!;
    const read = () => ({
      seed: widget().value,
      mode: mode().value,
      linked: widget().linkedWidgets?.includes(mode()) ?? false,
    });
    const group = () => owner?.snapshot().groups.find((g) => g.key === 'seed');
    return {
      h,
      node,
      owner: () => !!group(),
      group,
      override: (enabled: boolean) => owner!.setOverrideEnabled('seed', enabled),
      shared: (mode: 'increment' | 'fixed') => owner!.setSeedMode('seed', mode),
      value: (n: number) => owner!.setOverrideValue('seed', n),
      write: (value: number, control: string) => {
        widget().value = value;
        mode().value = control;
      },
      read,
      accepted,
      save: () => JSON.parse(JSON.stringify(h.graph.serialize())),
      release: () => {
        p.reconcile = reconcile;
        history.record = record;
      },
    };
  });
  await expect.poll(() => scene.evaluate((s) => s.owner())).toBe(true);
  await scene.evaluate((s) => s.override(false));
  const id = await scene.evaluate((s) => s.node.id);
  const card = page.locator('.lg-node[data-node-id="' + id + '"]');
  const trigger = card.getByTestId('value-control').first();
  await expect(trigger).toBeAttached();
  const menu = async () => {
    const handle = await trigger.getAttribute('aria-expanded');
    if (handle !== 'true') await trigger.evaluate((b) => (b as HTMLElement).click());
    await expect
      .poll(() => trigger.getAttribute('aria-expanded'))
      .toBe('true')
      .catch(() => {});
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    const target = await trigger.getAttribute('aria-controls');
    return page.locator(
      target
        ? '[role=dialog][id="' + target + '"]'
        : '[role=dialog][id="missing-native-seed-popup"]',
    );
  };
  const close = async () => {
    if ((await trigger.getAttribute('aria-expanded')) === 'true')
      await trigger.evaluate((b) => (b as HTMLElement).click());
    await expect
      .poll(() => trigger.getAttribute('aria-expanded'))
      .toBe('false')
      .catch(() => {});
  };
  const state = async () => {
    const popup = await menu();
    // A host loads the popup's body on its first opening; read it once its rows are there.
    for (const part of ['input[type=radio],button[role=radio]', 'button[aria-label="Reuse last"]'])
      await popup
        .locator(part)
        .first()
        .waitFor({ state: 'attached' })
        .catch(() => undefined);
    const snapshot = await popup.evaluateAll((es) =>
      es.map((e) => ({
        modes: [...e.querySelectorAll<HTMLElement>('input[type=radio],button[role=radio]')].map(
          (i) => (i instanceof HTMLInputElement ? i.value : i.id.split('-').at(-1)),
        ),
        selected: (() => {
          const b = e.querySelector<HTMLElement>(
            'input[type=radio]:checked,button[role=radio][aria-checked=true]',
          );
          return b instanceof HTMLInputElement ? b.value : (b?.id.split('-').at(-1) ?? null);
        })(),
        actions: [...e.querySelectorAll<HTMLButtonElement>('button[aria-label="Reuse last"]')].map(
          (b) => ({ label: b.textContent?.trim(), disabled: b.disabled }),
        ),
      })),
    );
    return snapshot[0] ?? { modes: [], selected: null, actions: [] };
  };
  const submit = async () => {
    await scene.evaluate((s, d) => s.write(d, 'fixed'), digits);
    await scene.evaluate((s) => s.h.queuePrompt(0, 1));
    await expect
      .poll(() => scene.evaluate((s) => s.accepted.some((v) => v.name === 'noise_seed')))
      .toBe(true)
      .catch(() => {});
    return scene.evaluate(
      (s) => s.accepted.findLast((v) => v.name === 'noise_seed')?.value ?? null,
    );
  };
  return { scene, trigger, card, menu, close, state, submit };
}
test('the installed seed menu preserves its selected native radio and changes one reuse action after prompt acceptance', async ({
  loaded: page,
}, info) => {
  const { state, submit, close, scene } = await seedScene(page);
  await scene.evaluate((s) => s.write(19, 'fixed'));
  const before = await state();
  await close();
  const accepted = await submit();
  const after = await state();
  const outcome = { before, accepted, after };
  await observeInstalledBehavior(
    info,
    { before, after, accepted, history: await scene.evaluate((s) => s.accepted) },
    outcome,
  );
  const native = { modes: ['fixed', 'increment', 'decrement', 'randomize'], selected: 'fixed' };
  expect(
    outcome,
    'Exactly one Reuse last row switches from disabled to enabled after Comfy accepts the seed, preserving all original modes',
  ).toEqual({
    before: { ...native, actions: [{ label: 'Reuse last', disabled: true }] },
    accepted: digits,
    after: { ...native, actions: [{ label: 'Reuse last', disabled: false }] },
  });
});
test(
  'reusing the last accepted native seed restores its exact digits fixed mode and originating trigger focus',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, submit, menu, trigger, state } = await seedScene(page);
    const accepted = await submit();
    await scene.evaluate((s) => s.write(412, 'increment'));
    const before = await scene.evaluate((s) => s.read());
    const popup = await menu();
    const action = popup.getByRole('button', { name: 'Reuse last' });
    await expect(action)
      .toBeEnabled()
      .catch(() => {});
    const offered = (await action.count()) === 1 && (await action.isEnabled());
    if (offered) await action.evaluate((e) => (e as HTMLButtonElement).click());
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    const after = await scene.evaluate((s) => s.read());
    const focused = await trigger.evaluate((e) => document.activeElement === e),
      closed = (await trigger.getAttribute('aria-expanded')) === 'false';
    const reopened = await state();
    const outcome = {
      accepted,
      before: before.seed,
      offered,
      after: after.seed,
      mode: after.mode,
      focused,
      closed,
      radio: reopened.selected,
    };
    await observeInstalledBehavior(info, { before, after, reopened }, outcome);
    expect(
      outcome,
      'Reuse last restores the accepted seed, fixes its native linked mode, closes the popup and focuses its originating button',
    ).toEqual({
      accepted: digits,
      before: 412,
      offered: true,
      after: digits,
      mode: 'fixed',
      focused: true,
      closed: true,
      radio: 'fixed',
    });
  },
);
test('the linked native seed control advances a shared seed once and preserves its generation mode on reopen', async ({
  loaded: page,
}, info) => {
  const { scene } = await seedScene(page);
  await scene.evaluate((s) => {
    s.override(true);
    s.value(119);
    s.shared('increment');
  });
  const before = await scene.evaluate((s) => ({ group: s.group(), native: s.read() }));
  await scene.evaluate((s) => s.h.queuePrompt(0, 1));
  await expect
    .poll(() => scene.evaluate((s) => s.group()?.value))
    .toBe(120)
    .catch(() => {});
  const next = await scene.evaluate((s) => ({
    group: s.group(),
    native: s.read(),
    accepted: s.accepted,
  }));
  await scene.evaluate(async (s) => s.h.loadGraphData(s.save()));
  await expect
    .poll(() => scene.evaluate((s) => s.group()?.value))
    .toBe(120)
    .catch(() => {});
  const restored = await scene.evaluate((s) => ({ group: s.group(), native: s.read() }));
  const outcome = {
    linked: before.native.linked,
    before: before.group?.value,
    mode: before.group?.seedMode,
    accepted: next.accepted.find((e) => e.name === 'noise_seed')?.value,
    next: next.group?.value,
    restored: restored.group?.value,
    restoredMode: restored.group?.seedMode,
  };
  await observeInstalledBehavior(info, { before, next, restored }, outcome);
  expect(
    outcome,
    'The native linked seed starts at 119, the native increment prepares 120 for the accepted job and the reopened workflow keeps that value and increment mode',
  ).toEqual({
    linked: true,
    before: 119,
    mode: 'increment',
    accepted: 120,
    next: 120,
    restored: 120,
    restoredMode: 'increment',
  });
});

/** Exercise the two mode controls in the same toolbar field across a native redraw. */
async function exerciseToolbarSeed(page: Page) {
  await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
  const field = page.locator('.sc-overrides-toolbar [data-semantic="seed"]');
  const toggle = field.locator('[data-sc-seed-toggle]');
  const chevron = field.locator('[data-sc-seed-menu]');
  await expect(toggle).toHaveAttribute('data-sc-seed-mode', 'fixed');
  const original = await toggle.elementHandle();
  const measure = () =>
    field.evaluate(async (root, button) => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const box = root.getBoundingClientRect();
      return {
        retained: root.contains(button),
        mode: button?.getAttribute('data-sc-seed-mode'),
        width: box.width,
        height: box.height,
      };
    }, original);
  try {
    const initial = await measure();
    const input = field.getByRole('spinbutton');
    await input.focus();
    const focus = await field.locator('[data-sc-number-spinner]').evaluate((frame) => {
      const style = getComputedStyle(frame);
      const bar = getComputedStyle(frame, '::after');
      return {
        focused: frame.matches(':focus-within'),
        shadow: style.boxShadow,
        underline: bar.backgroundImage,
        scale: new DOMMatrixReadOnly(bar.transform === 'none' ? undefined : bar.transform).a,
        display: bar.display,
      };
    });
    expect(focus.focused).toBe(true);
    expect(focus.underline).toContain('linear-gradient');
    expect(focus.scale).toBe(1);
    expect(focus.display).not.toBe('none');
    expect(focus.shadow.replaceAll(/rgba\([^)]*, 0\)[^,]*/g, '').replaceAll(/[, ]/g, '')).toMatch(
      /^(none)?$/,
    );
    await toggle.click();
    const toggled = await measure();
    expect(toggled).toEqual({ ...initial, retained: true, mode: 'randomize' });
    await chevron.click();
    const menu = page.locator('[data-sc-seed-options]');
    await expect(menu).toBeVisible();
    const anchor = await chevron.boundingBox();
    const popup = await menu.boundingBox();
    expect(popup!.x + popup!.width).toBeGreaterThan(anchor!.x);
    expect(popup!.x).toBeLessThan(anchor!.x + anchor!.width);
    await menu.locator('[data-sc-seed-option="fixed"]').click();
    await expect(menu).toBeHidden();
    const selected = await measure();
    expect(selected).toEqual(initial);
    return { initial, focus, toggled, anchor, popup, selected };
  } finally {
    await original?.dispose();
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
  }
}

test(
  'moving a native seed into global overrides hides its linked companion and restores both original controls',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene, card } = await seedScene(page);
    const toolbar = page.getByRole('toolbar', { name: 'Global overrides' });
    const read = async () => {
      const native = await scene.evaluate(async (s) => {
        const uri = '/extensions/SugarCubes/comfyui/ui/surface/NativeWidgetPresentation.js';
        const {
          isNativeWidgetPresented,
        }: typeof import('../../../frontend/comfyui/ui/surface/NativeWidgetPresentation.js') =
          await import(uri);
        const w = s.node.widgets.find((x) => x.name === 'noise_seed')!,
          linked = w.linkedWidgets ?? [];
        return {
          owner: isNativeWidgetPresented(w),
          linked: linked.map((x) => ({ name: x.name, visible: isNativeWidgetPresented(x) })),
          seed: w.value,
          group: s.group()?.enabled ?? null,
        };
      });
      return {
        native,
        local: await card.getByTestId('value-control').filter({ visible: true }).count(),
        toolbar: await toolbar
          .locator('[data-semantic="seed"] input[role=spinbutton]')
          .filter({ visible: true })
          .count(),
      };
    };
    await scene.evaluate((s) => s.write(318, 'fixed'));
    const before = await read();
    await scene.evaluate((s) => s.override(true));
    await expect
      .poll(async () => (await read()).native.owner)
      .toBe(false)
      .catch(() => {});
    // The toolbar mounts Comfy's own widget once its module is resolved; the mounted field is the
    // signal, and only the scenario's own guard bounds the wait.
    await toolbar
      .locator('[data-semantic="seed"] input[role=spinbutton]')
      .waitFor({ state: 'visible', timeout: OPERATION_HANG_GUARD_MS })
      .catch(() => {});
    const owned = await read();
    // The shared mode belongs to the override independently of the local seed's mode.
    await scene.evaluate((s) => s.shared('fixed'));
    const toolbarSeed = await exerciseToolbarSeed(page);
    await scene.evaluate((s) => s.override(false));
    await expect
      .poll(async () => (await read()).native.owner)
      .toBe(true)
      .catch(() => {});
    const restored = await read();
    const outcome = {
      modes: [before, owned, restored].map(
        (s) => s.native.linked.find((x) => x.name === 'control_after_generate')?.visible ?? null,
      ),
      owner: [before.native.owner, owned.native.owner, restored.native.owner],
      toolbar: owned.toolbar === 1,
      local: [before.local, owned.local, restored.local],
      sameSeed: before.native.seed === restored.native.seed,
    };
    await observeInstalledBehavior(info, { before, owned, toolbarSeed, restored }, outcome);
    expect(
      outcome,
      'Moving seed ownership into the toolbar hides the card and its native linked mode widget, then restores both controls with the same seed',
    ).toEqual({
      modes: [true, false, true],
      owner: [true, false, true],
      toolbar: true,
      local: [1, 0, 1],
      sameSeed: true,
    });
  },
);
test(
  'undoing the shared seed mode focuses the replacement native numeric input with the original mode restored',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { scene } = await seedScene(page);
    await scene.evaluate((s) => {
      s.override(true);
      s.value(207);
      s.shared('fixed');
    });
    // Keep a native mount alive across the workflow swap so this probes the renderer's
    // focus restoration even when the frame retains or replaces its entire toolbar.
    const mounted = await scene.evaluateHandle(async (s) => {
      const uri =
        '/extensions/SugarCubes/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js';
      const {
        NativeRelationWidgetRenderer,
      }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js') =
        await import(uri);
      const frame = document.createElement('section');
      frame.className = 'sc-overrides-toolbar';
      frame.dataset.compatibilitySeedHistory = '';
      const root = document.createElement('div');
      root.dataset.semantic = 'seed';
      frame.append(root);
      document.body.append(frame);
      const errors: string[] = [];
      const url =
        '/extensions/SugarCubes/comfyui/ui/relations/infrastructure/NativeSeedWidgetMode.js';
      const {
        NativeSeedWidgetMode,
      }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeSeedWidgetMode.js') =
        await import(url);
      const modeProto = NativeSeedWidgetMode.prototype,
        prepare = modeProto.prepare;
      const revisions: { from: number; to: number; expected: string; managed: boolean }[] = [];
      modeProto.prepare = function (widget, seed, managed) {
        const from = this.key,
          to = prepare.call(this, widget, seed, managed);
        revisions.push({ from, to, expected: seed.readMode(), managed });
        return to;
      };
      const renderer = new NativeRelationWidgetRenderer(document, (error) =>
        errors.push(String(error)),
      );
      const controlsUrl =
        '/extensions/SugarCubes/comfyui/ui/surface/appearance/NativeSeedControls.js';
      const {
        NativeSeedControls,
      }: typeof import('../../../frontend/comfyui/ui/surface/appearance/NativeSeedControls.js') =
        await import(controlsUrl);
      const controls = NativeSeedControls.prototype,
        reconcile = controls.reconcile;
      let accessories: InstanceType<typeof NativeSeedControls> | undefined;
      controls.reconcile = function (element, fields) {
        if (element === root) accessories = this;
        return reconcile.call(this, element, fields);
      };
      const mount = renderer.mount(
        root,
        s.group()!,
        (value) => s.value(Number(value)),
        (mode) => {
          if (mode === 'increment' || mode === 'fixed') s.shared(mode);
        },
      );
      return {
        sync: () => {
          accessories?.reconcile(root, []);
          mount.update(s.group()!);
        },
        errors,
        revisions,
        dispose: () => {
          controls.reconcile = reconcile;
          modeProto.prepare = prepare;
          mount.dispose();
          frame.remove();
        },
      };
    });
    const input = page
      .locator('[data-compatibility-seed-history] input[role=spinbutton]')
      .filter({ visible: true })
      .first();
    const history = await scene.evaluateHandle((s) => {
      const app = s.h as Host & {
        extensionManager: {
          workflow: {
            activeWorkflow: {
              changeTracker: { checkState(): void; undo(): Promise<unknown>; undoQueue: unknown[] };
            };
          };
        };
      };
      return app.extensionManager.workflow.activeWorkflow.changeTracker;
    });
    await input.waitFor({ state: 'attached' }).catch(() => {});
    await history.evaluate((h) => h.checkState());
    const prior = await scene.evaluate((s) => s.group()?.seedMode);
    await scene.evaluate((s) => s.shared('increment'));
    await history.evaluate((h) => h.checkState());
    const changed = await scene.evaluate((s) => s.group()?.seedMode);
    await mounted.evaluate((m) => m.sync());
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    const original = await input.elementHandle().catch(() => null);
    if (original) await original.focus();
    const focused = original ? await original.evaluate((e) => document.activeElement === e) : false;
    await history.evaluate(async (h) => {
      await h.undo();
    });
    await expect
      .poll(() => scene.evaluate((s) => s.group()?.seedMode))
      .toBe('fixed')
      .catch(() => {});
    const saved = await scene.evaluate((s) => s.group()?.seedMode);
    await mounted.evaluate((m) => m.sync());
    if (original)
      await expect
        .poll(() => original.evaluate((e) => !e.isConnected))
        .toBe(true)
        .catch(() => {});
    const current = await input.evaluateAll((es) =>
      es.map((e) => ({
        role: e.role ?? e.getAttribute('role'),
        focused: e === document.activeElement,
      })),
    );
    const replaced = original ? await original.evaluate((e) => !e.isConnected) : false;
    const outcome = { prior, changed, saved, focused, replaced, after: current };
    const diagnostic = await mounted.evaluate((m) => {
      const result = { errors: m.errors, revisions: m.revisions };
      m.dispose();
      return result;
    });
    await observeInstalledBehavior(
      info,
      {
        prior,
        changed,
        saved,
        current,
        focused,
        replaced,
        renderer: diagnostic,
        undoDepth: await history.evaluate((h) => h.undoQueue.length),
      },
      outcome,
    );
    expect(
      outcome,
      'Undo restores fixed mode, replaces the native numeric widget and retains keyboard focus on the replacement spinbutton',
    ).toEqual({
      prior: 'fixed',
      changed: 'increment',
      saved: 'fixed',
      focused: true,
      replaced: true,
      after: [{ role: 'spinbutton', focused: true }],
    });
  },
);
test(
  'a toolbar seed choice delivered after another workflow replaces its own edits neither workflow, and the next choice edits the new one once',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'comfy');
    const field = page
      .getByRole('toolbar', { name: 'Global overrides' })
      .locator('[data-semantic="seed"] input[role=spinbutton]');
    const scene = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      interface Tracker {
        checkState(): void;
        undo(): Promise<unknown>;
        undoQueue: unknown[];
        activeState: unknown;
      }
      interface Workflow {
        path: string;
        isModified?: boolean;
        changeTracker: Tracker;
      }
      const h = app as unknown as Host & {
        graph: { extra?: Record<string, unknown> };
        graphToPrompt(): Promise<{ output: unknown }>;
        extensionManager: { workflow: { activeWorkflow: Workflow } };
      };
      const u = '/extensions/SugarCubes/comfyui/ui/';
      const {
        WorkflowRelations,
      }: typeof import('../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js') =
        await import(u + 'relations/application/WorkflowRelations.js');
      const {
        readNativeWidgetMount,
      }: typeof import('../../../frontend/comfyui/ui/surface/NativeWidgetMountBoundary.js') =
        await import(u + 'surface/NativeWidgetMountBoundary.js');
      let owner: InstanceType<typeof WorkflowRelations> | undefined;
      let modeEdits = 0;
      const p = WorkflowRelations.prototype,
        reconcile = p.reconcile,
        setSeedMode = p.setSeedMode;
      p.reconcile = function (...args) {
        owner = this;
        return reconcile.apply(this, args);
      };
      p.setSeedMode = function (...args) {
        modeEdits++;
        return setSeedMode.apply(this, args);
      };
      const active = () => h.extensionManager.workflow.activeWorkflow;
      /** Comfy's widget value store, on a frontend whose fields read their widgets from it. */
      const store = () => {
        const vue: unknown = Reflect.get(document.getElementById('vue-app') ?? {}, '__vue_app__');
        const stores = (
          vue as { config?: { globalProperties?: { $pinia?: { _s?: Map<string, unknown> } } } }
        )?.config?.globalProperties?.$pinia?._s;
        return (stores?.get('widgetValue') ?? null) as {
          getWidgetRenderState?(id: string): { control?: unknown } | undefined;
          setValue?(id: string, value: unknown): unknown;
        } | null;
      };
      /** The mounted toolbar seed field: its element, mode callback and stored mode control. */
      const mounted = () => {
        const root = document.querySelector<HTMLElement>(
          '.sc-overrides-toolbar [data-semantic="seed"]',
        );
        const mount = root ? readNativeWidgetMount(root) : null;
        const id = (mount?.vnode.props as { widgetId?: unknown } | undefined)?.widgetId;
        const control =
          typeof id === 'string' ? store()?.getWidgetRenderState?.(id)?.control : undefined;
        return {
          root,
          writeMode: mount?.seed?.writeMode ?? null,
          control: typeof control === 'string' ? control : null,
        };
      };
      /** Choose a mode the way the host does: through its store when it has one. */
      const choose = (field: ReturnType<typeof mounted>, mode: 'randomize' | 'increment') => {
        const values = store();
        if (field.control && values?.setValue) values.setValue(field.control, mode);
        else field.writeMode?.(mode);
      };
      const build = () => {
        const add = (type: string, x: number) => {
          const n = window.LiteGraph!.createNode(type) as unknown as NativeNode;
          n.pos = [x, 140];
          h.graph.add(n);
          return n;
        };
        const noise = add('RandomNoise', 150);
        const image = add('EmptyImage', 750),
          save = add('PreviewImage', 1180);
        for (const w of image.widgets) if (['width', 'height'].includes(w.name)) w.value = 16;
        image.connect(0, save, 0);
        noise.widgets.find((w) => w.name === 'noise_seed')!.value = 207;
      };
      const pin = () => {
        owner!.setOverrideEnabled('seed', true);
        owner!.setOverrideValue('seed', 207);
        owner!.setSeedMode('seed', 'fixed');
        active().changeTracker.checkState();
      };
      /** Everything a stray edit could reach in the presented workflow. */
      const presented = async () => {
        active().changeTracker.checkState();
        return {
          path: active().path,
          relations: JSON.stringify(h.graph.extra?.sugarcubes_relations ?? null),
          depth: active().changeTracker.undoQueue.length,
          modified: active().isModified ?? null,
          prompt: JSON.stringify((await h.graphToPrompt()).output),
        };
      };
      const ready = () => owner?.snapshot().groups.some((g) => g.key === 'seed') ?? false;
      return {
        h,
        active,
        build,
        pin,
        ready,
        mounted,
        choose,
        presented,
        modeEdits: () => modeEdits,
        seedMode: () => owner?.snapshot().groups.find((g) => g.key === 'seed')?.seedMode ?? null,
        release: () => {
          p.reconcile = reconcile;
          p.setSeedMode = setSeedMode;
        },
      };
    });
    const open = async () => {
      await command(page, 'Comfy.NewBlankWorkflow');
      await scene.evaluate((s) => s.build());
      await expect.poll(() => scene.evaluate((s) => s.ready())).toBe(true);
      await scene.evaluate((s) => s.pin());
      await field.waitFor({ state: 'visible', timeout: OPERATION_HANG_GUARD_MS }).catch(() => {});
    };
    await open();
    const first = await scene.evaluateHandle((s) => ({ workflow: s.active(), field: s.mounted() }));
    const firstSaved = await first.evaluate((f) =>
      JSON.stringify(f.workflow.changeTracker.activeState),
    );
    // The second workflow pins the same seed alike, so its toolbar group reads the same.
    await open();
    const remounted = await scene.evaluate((s, f) => {
      const next = s.mounted();
      return { root: next.root !== f.field.root, control: next.control !== f.field.control };
    }, first);
    const before = await scene.evaluate((s) => s.presented());
    const editsBefore = await scene.evaluate((s) => s.modeEdits());
    // The first workflow's field delivers the choice it was raised for, after the replacement.
    const delivered = await scene.evaluate((s, f) => {
      s.choose(f.field, 'randomize');
      return { stored: f.field.control !== null };
    }, first);
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    const afterStale = await scene.evaluate((s) => s.presented());
    const staleEdits = (await scene.evaluate((s) => s.modeEdits())) - editsBefore;
    const firstAfter = await first.evaluate((f) =>
      JSON.stringify(f.workflow.changeTracker.activeState),
    );
    // A fresh choice in the field mounted now edits the presented workflow once.
    await scene.evaluate((s) => s.choose(s.mounted(), 'increment'));
    const fresh = await scene.evaluate(async (s) => ({
      state: await s.presented(),
      mode: s.seedMode(),
    }));
    const freshEdits = (await scene.evaluate((s) => s.modeEdits())) - editsBefore;
    await scene.evaluate(async (s) => {
      await s.active().changeTracker.undo();
    });
    await expect
      .poll(() => scene.evaluate((s) => s.seedMode()))
      .toBe('fixed')
      .catch(() => {});
    const undone = await scene.evaluate(async (s) => ({
      state: await s.presented(),
      mode: s.seedMode(),
    }));
    await scene.evaluate((s) => s.release());
    const outcome = {
      remounted: remounted.root,
      staleEdits,
      unchanged: JSON.stringify(afterStale) === JSON.stringify(before),
      firstUnchanged: firstAfter === firstSaved,
      freshEdits,
      freshMode: fresh.mode,
      freshSteps: fresh.state.depth - before.depth,
      freshPath: fresh.state.path === before.path,
      undoneMode: undone.mode,
      undoneRelations: undone.state.relations === before.relations,
      undoneDepth: undone.state.depth === before.depth,
    };
    await observeInstalledBehavior(
      info,
      { remounted, delivered, before, afterStale, fresh, undone },
      outcome,
    );
    expect(
      outcome,
      'The replaced workflow’s field edits nothing once delivered; the new field changes the presented workflow once, as one undo step that restores it',
    ).toEqual({
      remounted: true,
      staleEdits: 0,
      unchanged: true,
      firstUnchanged: true,
      freshEdits: 1,
      freshMode: 'increment',
      freshSteps: 1,
      freshPath: true,
      undoneMode: 'fixed',
      undoneRelations: true,
      undoneDepth: true,
    });
  },
);
