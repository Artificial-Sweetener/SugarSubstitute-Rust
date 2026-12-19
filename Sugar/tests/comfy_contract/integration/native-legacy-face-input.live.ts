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

import type { Page } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { importIntoBlank, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { CubeCanvasLayout } from '../../../frontend/comfyui/ui/surface/CubeCanvasLayout.js';
import type { ComfyApplication } from '../../../frontend/comfyui/ui/types/graph.js';

interface LegacyWidget {
  name: string;
  value: unknown;
  last_y?: number;
  y?: number;
}
interface LegacyNode {
  id: string | number;
  pos: ArrayLike<number>;
  size: ArrayLike<number>;
  widgets: LegacyWidget[];
  getWidgetOnPos(x: number, y: number): LegacyWidget | null;
  subgraph: LegacyGraph;
  inputs: { name: string; link: number | null; pos?: ArrayLike<number> }[];
  outputs: { name: string; links?: number[]; pos?: ArrayLike<number> }[];
  getConnectionPos(input: boolean, index: number): ArrayLike<number>;
  connect(slot: number, target: LegacyNode, input: number): unknown;
  serialize(): { widgets_values: unknown[] };
}
interface LegacyGraph {
  _nodes: LegacyNode[];
  serialize(): unknown;
  add(n: LegacyNode): void;
}
interface LegacyCanvas {
  ds: { scale: number; offset: number[] };
  graph: LegacyGraph;
  canvas: HTMLCanvasElement;
  draw(a: boolean, b: boolean): void;
  processWidgetClick(e: PointerEvent, n: LegacyNode, w: LegacyWidget, ...args: unknown[]): unknown;
  openSubgraph(g: LegacyGraph, fromNode: object): void;
  setGraph(g: LegacyGraph): void;
}
interface LegacyHost {
  canvas: LegacyCanvas;
  graph: LegacyGraph;
}
async function legacyFace(page: Page, title = 30) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', false);
  const capture = await page.evaluateHandle(async (title) => {
    const b = '/extensions/SugarCubes/comfyui/ui/surface/ComfyLiteGraphCubeDomWidgetHost.js';
    const {
      ComfyLiteGraphCubeDomWidgetHost,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphCubeDomWidgetHost.js') =
      await import(b);
    Reflect.set(window.LiteGraph!, 'NODE_TITLE_HEIGHT', title);
    const proto = ComfyLiteGraphCubeDomWidgetHost.prototype;
    const native = proto.sync;
    let items: { node: LegacyNode; layout: CubeCanvasLayout }[] = [];
    proto.sync = function (values) {
      if (values.length) items = values as unknown as typeof items;
      return native.call(this, values);
    };
    return {
      current: () => items,
      release: () => {
        proto.sync = native;
      },
    };
  }, title);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await expect
    .poll(() =>
      capture.evaluate(async (c) => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as LegacyHost;
        host.canvas.draw(true, true);
        const cube = c.current()[0]?.node;
        return !!cube && host.graph._nodes.includes(cube) && host.canvas.graph === host.graph;
      }),
    )
    .toBe(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  return capture.evaluateHandle(async (c) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as LegacyHost;
    const { node: cube, layout } = c.current()[0]!;
    const card = layout.cards[0]!;
    const node = card.node as unknown as LegacyNode;
    const height = node.widgets.find((w) => w.name === 'height')!;
    const canvas = h.canvas;
    const transform = () => {
      canvas.ds.scale = 1.25;
      canvas.ds.offset[0] = 200 / canvas.ds.scale - card.rect.x;
      canvas.ds.offset[1] = 215 / canvas.ds.scale - card.rect.y;
      canvas.draw(true, true);
    };
    transform();
    const parent = canvas.graph;
    const box = canvas.canvas.getBoundingClientRect();
    const title = card.rect.height - card.bodyHeight;
    const x = card.rect.width - 18;
    const y = Number(height.last_y ?? height.y) + 8;
    const point = (dy: number) => ({
      x: box.left + (card.rect.x + x + canvas.ds.offset[0]!) * canvas.ds.scale,
      y: box.top + (card.rect.y + title + dy + canvas.ds.offset[1]!) * canvas.ds.scale,
    });
    const nativeHit = node.getWidgetOnPos;
    const nativeProcess = canvas.processWidgetClick;
    const hits: { x: number; y: number; name: string | null }[] = [];
    const press: { x: unknown; y: unknown; name: string; owner: boolean }[] = [];
    node.getWidgetOnPos = function (x, y) {
      const result = nativeHit.call(this, x, y);
      hits.push({ x, y, name: result?.name ?? null });
      return result;
    };
    canvas.processWidgetClick = function (e, n, w, ...args) {
      press.push({
        x: Reflect.get(e, 'canvasX'),
        y: Reflect.get(e, 'canvasY'),
        name: w.name,
        owner: n === node,
      });
      return nativeProcess.call(this, e, n, w, ...args);
    };
    const b = '/extensions/SugarCubes/comfyui/ui/cube/ComfyCubeRuntimeGraphBoundary.js';
    const {
      requireLiteGraphCubeNodeCanvas,
    }: typeof import('../../../frontend/comfyui/ui/cube/ComfyCubeRuntimeGraphBoundary.js') =
      await import(b);
    let admitted = false;
    try {
      admitted = Object.is(
        requireLiteGraphCubeNodeCanvas(canvas as unknown as Record<string, unknown>),
        canvas,
      );
    } catch {
      // A canvas the owner refuses leaves admitted false.
    }
    const locate = (v: unknown): unknown => {
      if (!v || typeof v !== 'object') return undefined;
      const obj = v as Record<string, unknown>;
      if (obj.id === node.id && Array.isArray(obj.widgets_values)) return obj.widgets_values[1];
      for (const child of Object.values(obj)) {
        const result = locate(child);
        if (result !== undefined) return result;
      }
      return undefined;
    };
    return {
      canvas,
      cube,
      layout,
      currentLayout: () => c.current()[0]!.layout,
      h,
      node,
      admitted,
      transform,
      target: point(y),
      empty: point(card.bodyHeight - 3),
      child: [Number(node.pos[0]) + x, Number(node.pos[1]) + y],
      scale: canvas.ds.scale,
      offset: [...canvas.ds.offset],
      title,
      read: () => ({
        value: height.value,
        saved: locate(parent.serialize()),
        hits: hits.slice(),
        press: press.slice(),
        isRoot: canvas.graph === parent,
      }),
      enter: () => {
        canvas.openSubgraph(cube.subgraph, cube);
        canvas.ds.offset[0] = 2200;
        canvas.ds.offset[1] = 2200;
        canvas.draw(true, true);
      },
      back: () => {
        canvas.setGraph(parent);
        transform();
      },
      release: () => {
        node.getWidgetOnPos = nativeHit;
        canvas.processWidgetClick = nativeProcess;
        c.release();
      },
    };
  });
}
const targetCases = [
  [
    'admission',
    'the installed legacy renderer admits the actual canvas and edits an embedded field',
  ],
  [
    'transform',
    'a panned and zoomed projected widget receives the intended native child coordinates',
  ],
  [
    'hit',
    'a projected native hit test distinguishes the height arrow from empty space on the same card',
  ],
  [
    'nested',
    'the nested editor suspends root projected input until native graph navigation returns',
  ],
] as const;
for (const [mode, title] of targetCases)
  test(title, { tag: '@browser' }, async ({ loaded: page }, info) => {
    const face = await legacyFace(page);
    try {
      const geometry = await face.evaluate((f) => ({
        target: f.target,
        empty: f.empty,
        child: f.child,
        scale: f.scale,
        offset: f.offset,
        admitted: f.admitted,
      }));
      const read = () => face.evaluate((f) => f.read());
      const click = async (p: { x: number; y: number }) => {
        const surface = page.locator('#graph-canvas');
        const box = await surface.boundingBox();
        if (!box) throw Error('The installed native graph canvas has no pointer target');
        await surface.click({ position: { x: p.x - box.x, y: p.y - box.y } });
      };
      const before = await read();
      await click(geometry.target);
      const active = await read();
      await click(geometry.empty);
      const empty = await read();
      let inside: typeof active | null = null,
        back: typeof active | null = null;
      if (mode === 'nested') {
        await face.evaluate((f) => f.enter());
        await click(geometry.target);
        inside = await read();
        await face.evaluate((f) => f.back());
        await click(geometry.target);
        back = await read();
      }
      const press = active.press.at(-1);
      const landed =
        press?.name === 'height' &&
        press.owner &&
        Math.abs(Number(press.x) - geometry.child[0]!) < 1 &&
        Math.abs(Number(press.y) - geometry.child[1]!) < 1;
      const all = {
        admission: {
          accepted: geometry.admitted,
          original: before.value,
          edited: active.value,
          saved: active.saved,
        },
        transform: {
          scale: geometry.scale,
          pan: geometry.offset.every((x) => x !== 0),
          landed,
          edited: active.value,
          saved: active.saved,
        },
        hit: {
          target: active.hits.at(-1)?.name,
          empty: empty.hits.slice(active.hits.length).at(-1)?.name,
          count: empty.press.length - active.press.length,
          value: empty.value,
        },
        nested: {
          inside: inside?.isRoot,
          held: inside?.value,
          notForwarded: inside?.press.length === empty.press.length,
          back: back?.isRoot,
          edited: back?.value,
          saved: back?.saved,
        },
      };
      const expected = {
        admission: { accepted: true, original: 16, edited: 17, saved: 17 },
        transform: { scale: 1.25, pan: true, landed: true, edited: 17, saved: 17 },
        hit: { target: 'height', empty: null, count: 0, value: 17 },
        nested: { inside: false, held: 17, notForwarded: true, back: true, edited: 18, saved: 18 },
      };
      await observeInstalledBehavior(
        info,
        { geometry, before, active, empty, inside, back },
        all[mode],
      );
      expect(all[mode], title).toEqual(expected[mode]);
    } finally {
      await face.evaluate((f) => f.release());
    }
  });

test(
  'a nondefault native title height shifts the complete Cube frame and projected card origin',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const face = await legacyFace(page, 42);
    const details = await face.evaluate((f) => ({
      height: Reflect.get(window.LiteGraph!, 'NODE_TITLE_HEIGHT'),
      node: [...Array.from(f.cube.pos), ...Array.from(f.cube.size)],
      frame: f.layout.frame,
      header: f.layout.header,
      child: f.title,
    }));
    const outcome = {
      native: details.height,
      origin: details.node[1]! - details.frame.y,
      bottom: details.frame.height - details.node[3]!,
      header: details.header.y === details.frame.y,
      child: details.child,
    };
    await observeInstalledBehavior(info, details, outcome);
    expect(outcome, 'Frame and child use the actual 42-pixel native title height').toEqual({
      native: 42,
      origin: 42,
      bottom: 42,
      header: true,
      child: 42,
    });
  },
);

test(
  'native Cube wire attachment points follow the actual local input and output socket centers',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const face = await legacyFace(page);
    const details = await face.evaluate(async (f) => {
      const source = window.LiteGraph!.createNode('PrimitiveInt') as unknown as LegacyNode;
      const sink = window.LiteGraph!.createNode('PreviewImage') as unknown as LegacyNode;
      f.h.graph.add(source);
      f.h.graph.add(sink);
      source.connect(0, f.cube, 0);
      f.cube.connect(0, sink, 0);
      f.canvas.draw(true, true);
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      f.canvas.draw(true, true);
      const layout = f.currentLayout();
      const { frame } = layout;
      const size = Number(Reflect.get(window.LiteGraph!, 'NODE_SLOT_HEIGHT'));
      const endpoints = [true, false].map((input) => {
        const port = (input ? layout.inputs : layout.outputs)[0]!;
        const slot = (input ? f.cube.inputs : f.cube.outputs)[port.index]!;
        const x = input ? frame.x + size / 2 - 1 : frame.x + frame.width + 1 - size / 2;
        const under = Array.from(f.cube.getConnectionPos(input, port.index));
        const local = slot.pos ? Array.from(slot.pos) : null;
        return {
          input,
          name: port.name,
          linked: input
            ? f.cube.inputs[port.index]!.link != null
            : !!f.cube.outputs[port.index]!.links?.length,
          expected: [x, port.y],
          painted: [port.x, port.y],
          under,
          local,
          origin: Array.from(f.cube.pos),
        };
      });
      return { size, endpoints };
    });
    const outcome = details.endpoints.map((e) => ({
      linked: e.linked,
      painted: e.painted.every((v, i) => Math.abs(v - e.expected[i]!) < 0.6),
      attachment: e.under.slice(0, 2).every((v, i) => Math.abs(v - e.expected[i]!) < 0.6),
      local:
        e.local?.slice(0, 2).every((v, i) => Math.abs(v + e.origin[i]! - e.expected[i]!) < 0.6) ??
        false,
    }));
    await observeInstalledBehavior(info, details, outcome);
    expect(
      outcome,
      'Both real native links meet the painted socket at its configured local offset',
    ).toEqual([0, 1].map(() => ({ linked: true, painted: true, attachment: true, local: true })));
  },
);

test(
  'a real wheel gesture zooms the graph-only native canvas at the pointer and leaves the dialog alone',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const fixture = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const h = app as unknown as LegacyHost;
      const canvas = h.canvas;
      let reads = 0;
      const graph = Object.create(h.graph, {
        canvas: {
          get: () => {
            reads++;
            return canvas;
          },
        },
      });
      const path = '/extensions/SugarCubes/comfyui/ui/dialogs/CreateModalGraphNavigator.js';
      const {
        CreateModalGraphNavigator,
      }: typeof import('../../../frontend/comfyui/ui/dialogs/CreateModalGraphNavigator.js') =
        await import(path);
      const nav = new CreateModalGraphNavigator({
        adapter: { getApp: () => ({ graph }) as ComfyApplication },
      });
      const el = document.createElement('section');
      el.dataset.compatibilityWheel = '';
      Object.assign(el.style, {
        position: 'fixed',
        left: '140px',
        top: '160px',
        width: '320px',
        height: '200px',
        zIndex: '10000',
      });
      const dialog = document.createElement('div');
      dialog.style.cssText = 'width:80px;height:80px';
      el.append(dialog);
      document.body.append(el);
      nav.attach(el, dialog);
      return {
        read: (point: { x: number; y: number }) => {
          const r = canvas.canvas.getBoundingClientRect();
          return {
            scale: canvas.ds.scale,
            reads,
            owns: Object.is(nav.resolveCanvas(), canvas),
            graph: [
              (point.x - r.left) / canvas.ds.scale - canvas.ds.offset[0]!,
              (point.y - r.top) / canvas.ds.scale - canvas.ds.offset[1]!,
            ],
          };
        },
        release: () => {
          nav.detach();
          el.remove();
        },
      };
    });
    const point = { x: 370, y: 295 };
    const read = () => fixture.evaluate((f, p) => f.read(p), point);
    const before = await read();
    await page.mouse.move(155, 175);
    await page.mouse.wheel(0, -70);
    await page.waitForTimeout(120);
    const inside = await read();
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(0, -70);
    await expect
      .poll(async () => (await read()).scale)
      .toBeGreaterThan(inside.scale)
      .catch(() => {});
    const after = await read();
    await fixture.evaluate((f) => f.release());
    const outcome = {
      same: inside.scale === before.scale,
      zoom: after.scale > inside.scale,
      underPointer: after.graph.every((v, i) => Math.abs(v - before.graph[i]!) < 1),
      rootRead: after.reads > before.reads,
      owns: after.owns,
    };
    await observeInstalledBehavior(info, { point, before, inside, after }, outcome);
    expect(
      outcome,
      'The active root graph provides the canvas for a cursor-anchored wheel gesture outside the dialog',
    ).toEqual({ same: true, zoom: true, underPointer: true, rootRead: true, owns: true });
  },
);

const textCases = [
  [
    'readonly',
    'a focused legacy Cube text field retains its value while the native canvas is read-only',
  ],
  [
    'lease',
    'the same native textarea moves into the projected Cube and returns to its original graph mount',
  ],
  ['margin', 'the legacy prompt allocation follows a custom native margin on all four sides'],
  [
    'handover',
    'typing begun in a projected legacy prompt continues at its caret in the editor that replaces it',
  ],
] as const;
for (const [mode, title] of textCases)
  test(title, { tag: '@browser' }, async ({ loaded: page }, info) => {
    const face = await legacyFace(page);
    const projection = await face.evaluateHandle(async (f) => {
      const native = window.LiteGraph!.createNode('CLIPTextEncode') as unknown as LegacyNode;
      f.h.graph.add(native);
      const cv = f.canvas as LegacyCanvas & {
        read_only: boolean;
        centerOnNode(n: LegacyNode): void;
      };
      cv.centerOnNode(native);
      cv.draw(true, true);
      const widget = native.widgets.find((w) => w.name === 'text') as LegacyWidget & {
        element: HTMLTextAreaElement;
        margin: number;
        options: { margin?: number };
        computedDisabled: boolean;
      };
      const textarea = widget.element;
      const tick = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
      for (let n = 0; n < 85 && !textarea?.isConnected; n++) await tick();
      const parent = textarea?.parentNode;
      const next = textarea?.nextSibling;
      const hadNative = !!parent && textarea.isConnected;
      const path = '/extensions/SugarCubes/comfyui/ui/surface/ComfyLiteGraphCubeDomWidgetHost.js';
      const {
        ComfyLiteGraphCubeDomWidgetHost,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphCubeDomWidgetHost.js') =
        await import(path);
      const host = new ComfyLiteGraphCubeDomWidgetHost({
        document,
        canvas: cv as unknown as ConstructorParameters<
          typeof ComfyLiteGraphCubeDomWidgetHost
        >[0]['canvas'],
      });
      const card = {
        ...f.layout.cards[0]!,
        node: native as unknown as CubeCanvasLayout['cards'][number]['node'],
        widgetSources: [],
      };
      const sync = () => host.sync([{ layout: { cards: [card] } }]);
      f.transform();
      const measure = () => {
        const wrapper = textarea?.closest<HTMLElement>('[data-sugarcubes-cube-face-dom-widget]');
        const r = wrapper?.getBoundingClientRect();
        return {
          same: widget.element === textarea,
          projected: !!wrapper,
          nativeParent: textarea?.parentNode === parent,
          next: textarea?.nextSibling === next,
          focused:
            document.activeElement === textarea || !!wrapper?.contains(document.activeElement),
          pointer: wrapper ? getComputedStyle(wrapper).pointerEvents : null,
          value: widget.value,
          text: textarea?.value,
          x: r?.x ?? null,
          y: r?.y ?? null,
          width: r?.width ?? null,
          height: r?.height ?? null,
          margin: widget.margin,
        };
      };
      if (textarea) textarea.dataset.compatibilityPrompt = '';
      textarea?.focus();
      const original = measure();
      const margin = widget.options.margin;
      return {
        hadNative,
        original,
        zoom: cv.ds.scale,
        mount: () => {
          sync();
          return measure();
        },
        // Mounting and focusing in one task puts a person in the textarea before its editor exists.
        mountTyping: (caret: number) => {
          sync();
          textarea?.focus();
          textarea?.setSelectionRange(caret, caret);
          return {
            ...measure(),
            editor: !!textarea
              ?.closest('[data-sugarcubes-cube-face-dom-widget]')
              ?.querySelector('[data-sc-prompt-editor]'),
          };
        },
        editorFocused: () =>
          !!document.activeElement?.closest('[data-sugarcubes-cube-face-dom-widget]') &&
          !!document.activeElement?.closest('[data-sc-prompt-editor]'),
        lock: (on: boolean) => {
          cv.read_only = on;
          sync();
          return measure();
        },
        measure,
        margin: (next: number) => {
          widget.options.margin = next;
          sync();
          // Under reduced motion Comfy gives every element a near-instant transition, and an
          // engine may report the box an element is leaving until that transition has ended.
          const moved = textarea?.closest<HTMLElement>('[data-sugarcubes-cube-face-dom-widget]');
          if (moved) {
            void getComputedStyle(moved).left;
            for (const animation of moved.getAnimations()) animation.finish();
          }
          return measure();
        },
        release: () => {
          cv.read_only = false;
          if (margin === undefined) delete widget.options.margin;
          else widget.options.margin = margin;
          host.dispose();
          return measure();
        },
      };
    });
    const native = page.locator('textarea[data-compatibility-prompt]');
    const initial = await projection.evaluate((p) => ({
      origin: p.original,
      hadNative: p.hadNative,
      zoom: p.zoom,
    }));
    // The native textarea holds focus before projection; typing there is the person's own text.
    if (mode === 'handover') await page.keyboard.type('carried over');
    const mounted = await projection.evaluate(
      (p, handover) => (handover ? p.mountTyping(0) : { ...p.mount(), editor: false }),
      mode === 'handover',
    );
    const receipts: Record<string, unknown> = { initial, mounted };
    const field = page.locator('[data-sugarcubes-cube-face-dom-widget]');
    // The prompt editor takes the projected textarea over once its editor exists, hiding the
    // textarea, so a field typed into before that would receive no focus and lose the typing.
    if (mode !== 'margin')
      await expect(field.locator('.cm-content'))
        .toBeVisible()
        .catch(() => {});
    const projected = field.locator('.cm-content:visible,textarea:visible').first();
    let outcome: unknown, expected: unknown;
    if (mode === 'readonly') {
      const active = await projected.isVisible();
      if (active) {
        await projected.focus();
        await page.keyboard.insertText('editable');
        await expect
          .poll(() => projection.evaluate((p) => p.measure().value))
          .toBe('editable')
          .catch(() => {});
      }
      const before = await projection.evaluate((p) => p.measure());
      const locked = await projection.evaluate((p) => p.lock(true));
      await page.keyboard.insertText(' prohibited');
      const after = await projection.evaluate((p) => p.measure());
      await projection.evaluate((p) => p.lock(false));
      const release = await projection.evaluate((p) => p.release());
      Object.assign(receipts, { before, locked, after, release });
      outcome = {
        armed: before.focused && before.text === 'editable',
        locked: locked.pointer,
        unchanged: after.text === before.text && after.value === before.value,
      };
      expected = { armed: true, locked: 'none', unchanged: true };
    } else if (mode === 'lease') {
      if (await projected.isVisible()) {
        await projected.focus();
        await page.keyboard.insertText('one native editor');
        await expect
          .poll(() => projection.evaluate((p) => p.measure().value))
          .toBe('one native editor')
          .catch(() => {});
      }
      const edit = await projection.evaluate((p) => p.measure());
      const after = await projection.evaluate((p) => p.release());
      if (await native.isVisible()) await native.focus();
      const back = await projection.evaluate((p) => p.measure());
      Object.assign(receipts, { edit, after, back });
      outcome = {
        native: initial.hadNative,
        projected: mounted.projected && mounted.same && !mounted.nativeParent,
        focused: edit.focused,
        value: edit.value,
        restored: after.same && after.nativeParent && after.next && !after.projected,
        refocused: back.focused,
        retained: back.text,
      };
      expected = {
        native: true,
        projected: true,
        focused: true,
        value: 'one native editor',
        restored: true,
        refocused: true,
        retained: 'one native editor',
      };
    } else if (mode === 'handover') {
      // Typing continues without anyone focusing the editor: focus must already be there.
      const editor = await field.locator('[data-sc-prompt-editor] .cm-content').isVisible();
      if (editor) await page.keyboard.type('well ');
      await expect
        .poll(() => projection.evaluate((p) => p.measure().value))
        .toBe('well carried over')
        .catch(() => {});
      const edit = await projection.evaluate((p) => ({
        ...p.measure(),
        inEditor: p.editorFocused(),
      }));
      const after = await projection.evaluate((p) => p.release());
      Object.assign(receipts, { edit, after });
      outcome = {
        typing: mounted.focused && mounted.text === 'carried over' && !mounted.editor,
        editor,
        value: edit.value,
        inEditor: edit.inEditor,
      };
      expected = { typing: true, editor: true, value: 'well carried over', inEditor: true };
    } else {
      const small = await projection.evaluate((p) => p.margin(3)),
        large = await projection.evaluate((p) => p.margin(17));
      const d = (a: number | null, b: number | null) =>
        a == null || b == null ? null : Math.round(((b - a) / initial.zoom) * 10) / 10;
      const after = await projection.evaluate((p) => p.release());
      Object.assign(receipts, { small, large, after });
      outcome = {
        projected: small.projected && large.projected,
        margins: [small.margin, large.margin],
        x: d(small.x, large.x),
        y: d(small.y, large.y),
        width: d(small.width, large.width),
        height: d(small.height, large.height),
        restored: after.nativeParent,
      };
      expected = {
        projected: true,
        margins: [3, 17],
        x: 14,
        y: 14,
        width: -28,
        height: -28,
        restored: true,
      };
    }
    await observeInstalledBehavior(info, receipts, outcome);
    expect(outcome, title).toEqual(expected);
  });
