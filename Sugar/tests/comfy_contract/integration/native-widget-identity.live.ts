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
import { mountedNativeCards } from '../support/InstalledVueCard.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { waitForWorkflowRestore, setting, command } from '../support/NativeWorkflow.js';
import type { Page } from '@playwright/test';
async function nativeIcons(page: Page, types: [string, string]) {
  const cards = await mountedNativeCards(page, { types });
  return cards.evaluateHandle(async (es) => {
    const base = '/extensions/SugarCubes/comfyui/ui/surface/NodeCardIconHost.js';
    const {
      NodeCardIconHost,
    }: typeof import('../../../frontend/comfyui/ui/surface/NodeCardIconHost.js') = await import(
      base
    );
    return es.map((e) => {
      e.target.dataset.masonryCard = String(e.node.id);
      const owner = new NodeCardIconHost(e.target, e.node);
      const icon = () => {
        owner.refresh();
        const el = e.root().querySelector<HTMLElement>('[data-masonry-node-icon]');
        return {
          kind: el?.dataset.masonryNodeIcon ?? null,
          source:
            el?.style.getPropertyValue('--sc-node-icon').split('/').at(-1)?.replace(/["')]/g, '') ??
            null,
          title: el?.parentElement?.getAttribute('data-testid') ?? null,
        };
      };
      return { e, icon, owner };
    });
  });
}
test('a projected icon follows the registered native class and its explicit blank override through a remount', async ({
  loaded: page,
}, info) => {
  const model = await nativeIcons(page, ['EmptyLatentImage', 'EmptyImage']);
  const states = await model.evaluate(async ([a, b]) => {
    const n = a!.e.node;
    const initial = a!.icon();
    Reflect.set(n, 'class_type', 'VectorscopeCC');
    const renamed = a!.icon();
    await a!.e.remount();
    const remounted = a!.icon();
    Reflect.set(n, 'class_type', '');
    const blank = a!.icon();
    Reflect.deleteProperty(n, 'class_type');
    const fallback = a!.icon();
    return { type: n.type, initial, renamed, remounted, blank, fallback, other: b!.icon() };
  });
  const outcome = {
    type: states.type,
    icons: [
      states.initial,
      states.renamed,
      states.remounted,
      states.blank,
      states.fallback,
      states.other,
    ].map((x) => x.kind),
    source: states.remounted.source,
    title: states.remounted.title,
  };
  await observeInstalledBehavior(info, states, outcome);
  expect(
    outcome,
    'The registered class selects the palette SVG, the blank override removes it, and an absent override recovers the native image icon',
  ).toEqual({
    type: 'EmptyLatentImage',
    icons: ['photo', 'palette', 'palette', null, 'photo', null],
    source: 'color.svg',
    title: 'node-title',
  });
});
test('a projected header recognizes a native checkpoint choice by its widget options beside an ordinary field', async ({
  loaded: page,
}, info) => {
  const model = await nativeIcons(page, ['CheckpointLoaderSimple', 'EmptyImage']);
  const state = await model.evaluate(async ([a, b]) => {
    const n = a!.e.node;
    Reflect.set(n, 'class_type', 'CompatibilityLocalLoader');
    const w = n.widgets.find((w) => w.name === 'ckpt_name')!;
    const original = Reflect.get(w, 'type');
    const native = a!.icon();
    Object.defineProperty(w, 'type', {
      configurable: true,
      value: 'custom-choice',
      writable: true,
    });
    const options = w.options ?? {};
    w.options = { ...options, values: ['test-model.safetensors'] };
    const byOptions = a!.icon();
    Reflect.set(w, 'name', 'ordinary_field');
    const plain = a!.icon();
    Reflect.set(w, 'name', 'ckpt_name');
    Reflect.set(w, 'type', original);
    return { native, byOptions, plain, other: b!.icon() };
  });
  const outcome = {
    native: state.native.kind,
    options: state.byOptions.kind,
    source: state.byOptions.source,
    title: state.byOptions.title,
    ordinary: state.plain.kind,
    neighbor: state.other.kind,
  };
  await observeInstalledBehavior(info, state, outcome);
  expect(
    outcome,
    'The native checkpoint widget supplies the model glyph through either choice type or options. Ordinary fields receive no glyph',
  ).toEqual({
    native: 'model',
    options: 'model',
    source: 'brain-circuit.svg',
    title: 'node-title',
    ordinary: null,
    neighbor: null,
  });
});
test(
  'a mounted native field keeps the replacement widget list and new value when its projection is released',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const cards = await mountedNativeCards(page);
    const model = await cards.evaluateHandle(async (es) => {
      const { app } = await import('/scripts/app.js');
      const canvas = (
        app as unknown as { canvas: { emitBeforeChange?(): void; emitAfterChange?(): void } }
      ).canvas;
      const e = es[0]!;
      type Field = (typeof e.node.widgets)[number];
      const n = e.node as typeof e.node & {
        removeWidget?(widget: Field): void;
        addWidget(
          type: unknown,
          name: string,
          value: number,
          change: () => void,
          options: unknown,
        ): Field;
      };
      const original = n.widgets,
        old = original.find((w) => w.name === 'width')!;
      canvas.emitBeforeChange?.();
      // The node gives up its own field the way the host removes one, so a host that registers
      // each field's value releases the old registration with it.
      n.removeWidget?.(old);
      // The node makes its replacement itself: a host that keeps each widget with the node that
      // made it renders no widget taken from another node.
      let replacement = n.addWidget(
        (old as { type?: unknown }).type,
        'width',
        640,
        () => undefined,
        { ...old.options },
      );
      if (replacement.value !== 640) {
        // This host kept the removed field's registration, so a field made again under its name
        // is not a new one to it. The node takes a widget another node made instead, which such
        // a host binds to this node when the list is assigned.
        n.removeWidget?.(replacement);
        const donor = es[1]!.node;
        replacement = donor.widgets.find((w) => w.name === 'width')!;
        // One node lists a widget: the donor gives it up before this node takes it.
        donor.widgets = donor.widgets.filter((w) => w !== replacement);
      }
      const updated = n.widgets.filter((w) => w !== old && w !== replacement);
      updated.unshift(replacement);
      n.widgets = updated;
      // The value is written once the replacement is this node's.
      replacement.value = 640;
      // The host records this change now, not while the field is being typed into.
      canvas.emitAfterChange?.();
      const current = n.widgets;
      await e.remount();
      return {
        e,
        old,
        replacement,
        current,
        oldValue: old.value,
        read: () => ({
          original: old.value,
          replacement: replacement.value,
          live:
            n.widgets === current && n.widgets.includes(replacement) && !n.widgets.includes(old),
          value: n.widgets.find((w) => w.name === 'width')?.value,
        }),
      };
    });
    const root = page.locator('[data-compatibility-projection="0"]');
    // The width row's own input: a newer host's number field carries no spinbutton role.
    const field = root
      .getByTestId('node-widget')
      .filter({ has: page.getByText('width', { exact: true }) })
      .locator('input')
      .first();
    const before = await model.evaluate((m) => m.read());
    if (await field.isVisible()) {
      await field.fill('704');
      await field.press('Enter');
    }
    await model.evaluate((m) => m.e.settle());
    const edited = await model.evaluate((m) => m.read());
    await model.evaluate((m) => m.e.release());
    const released = await model.evaluate((m) => m.read());
    const outcome = {
      initial: before.replacement,
      edited: edited.value,
      released: released.value,
      newList: released.live,
      distinct: await model.evaluate((m) => m.old !== m.replacement),
    };
    await observeInstalledBehavior(info, { before, edited, released }, outcome);
    expect(
      outcome,
      'Editing width in the replacement list changes its widget alone; releasing the native projection preserves the exact new list and value',
    ).toEqual({ initial: 640, edited: 704, released: 704, newList: true, distinct: true });
  },
);
test(
  'a projected masonry card retains visible native content and its saved text after scrolling out and back',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await page.setViewportSize({ width: 960, height: 520 });
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    const id = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as {
        graph: { add(n: unknown): void };
        loadGraphData(d: unknown): Promise<void>;
      };
      await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
      let id: string | number = 0;
      for (let i = 0; i < 26; i++) {
        const n = window.LiteGraph!.createNode('PrimitiveString') as unknown as {
          id: string | number;
          pos: number[];
          title: string;
          widgets: { name: string; value: unknown }[];
        };
        n.title = 'Scrolling field ' + String(i);
        n.pos = [100 + (i % 3) * 250, 150 + Math.floor(i / 3) * 180];
        n.widgets[0]!.value = i === 0 ? 'retained card value' : 'ordinary ' + i;
        h.graph.add(n);
        if (i === 0) id = n.id;
      }
      return id;
    });
    await command(page, 'SugarCubes.ToggleMasonry');
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    let card = masonry.locator('[data-presentation-node-id="' + id + '"]').first();
    await expect(card)
      .toBeAttached()
      .catch(() => {});
    const nativeEntry = (await card.count()) > 0;
    if (!nativeEntry) {
      const cards = await mountedNativeCards(page, { visibleNodeId: id });
      await cards.evaluate(async (es) => {
        const base = '/extensions/SugarCubes/comfyui/ui/surface/masonry/WorkflowMasonryStyles.js';
        const { ensureWorkflowMasonryStyles } = await import(base);
        ensureWorkflowMasonryStyles(document);
        const scroller = document.createElement('div'),
          cell = document.createElement('article'),
          space = document.createElement('div');
        Object.assign(scroller.style, {
          position: 'fixed',
          top: '80px',
          left: '50px',
          width: '380px',
          height: '220px',
          overflowY: 'scroll',
          zIndex: '100',
        });
        cell.className = 'sugarcubes-workflow-masonry__card';
        cell.dataset.masonryCard = String(es[0]!.node.id);
        space.style.height = '1050px';
        Object.assign(es[0]!.target.style, { position: 'relative', top: '0', left: '0' });
        document.body.append(scroller);
        scroller.append(cell, space);
        cell.append(es[0]!.target);
        await es[0]!.settle();
      });
      card = page.locator('[data-compatibility-projection="0"] .lg-node').first();
    } else
      await expect
        .poll(() => masonry.evaluate((r) => r.scrollHeight - r.clientHeight))
        .toBeGreaterThan(100)
        .catch(() => {});
    const result = await card.evaluateAll(async (es) => {
      const c = es[0] as HTMLElement | undefined;
      if (!c) return null;
      let scroller = c.parentElement;
      while (
        scroller &&
        !(
          scroller.scrollHeight > scroller.clientHeight + 100 &&
          ['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY)
        )
      )
        scroller = scroller.parentElement;
      if (!scroller) return { error: 'no native scroll owner', start: c.getBoundingClientRect().y };
      const read = () => {
        const text = c.querySelector<HTMLInputElement>(
          'input[type=text],input:not([type]),textarea',
        );
        const owner =
          text?.closest<HTMLElement>('.lg-node-content') ??
          text?.closest<HTMLElement>('.lg-node-widgets');
        const nativeChain = [];
        for (let e = owner; e && c.contains(e); e = e.parentElement)
          nativeChain.push(getComputedStyle(e).contentVisibility);
        return {
          owner: owner?.className ?? null,
          top: c.getBoundingClientRect().top,
          bottom: c.getBoundingClientRect().bottom,
          visibility:
            nativeChain.length && nativeChain.every((v) => v === 'visible')
              ? 'visible'
              : nativeChain.join(','),
          text: text?.value ?? null,
        };
      };
      const settle = () =>
        new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      c.scrollIntoView({ block: 'start' });
      await settle();
      const before = read();
      const start = scroller.scrollTop;
      scroller.scrollTop = scroller.scrollHeight;
      await settle();
      const away = read();
      scroller.scrollTop = start;
      await settle();
      return { before, away, after: read(), viewport: scroller.getBoundingClientRect().top };
    });
    const view = result && 'before' in result ? result : null;
    const outcome = {
      nativeEntry,
      started: view?.before?.text ?? null,
      offscreen: !!view && view.away!.bottom < view.viewport!,
      returned: !!view && Math.abs(view.before!.top - view.after!.top) < 2,
      visible: [view?.before, view?.away, view?.after].map((x) => x?.visibility ?? null),
      retained: view?.after?.text ?? null,
    };
    await observeInstalledBehavior(info, { id, result }, outcome);
    expect(
      outcome,
      'Projected Comfy content keeps content-visibility visible while outside the scroller and returns with the exact field text',
    ).toEqual({
      nativeEntry: true,
      started: 'retained card value',
      offscreen: true,
      returned: true,
      visible: ['visible', 'visible', 'visible'],
      retained: 'retained card value',
    });
  },
);
