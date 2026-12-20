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
import { importIntoBlank, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

interface Field {
  name: string;
  label?: string;
  options?: Record<string, unknown>;
}
interface NativeNode {
  flags: Record<string, unknown>;
  widgets: Field[];
  widgets_up?: boolean;
  widgets_start_y?: number;
  drawTitleBox?: (...args: unknown[]) => void;
  onDrawTitleBox?: (...args: unknown[]) => void;
  skip_subgraph_button?: boolean;
  subgraph?: { id: string };
  properties?: { sugarcubes_cube?: unknown };
}
const drawCases = [
  [
    'S43',
    'collapsed native flags recover their exact identity after a projected legacy measurement',
  ],
  ['S45', 'a failed native card extraction restores its widget list and inherited ownership'],
  ['S67', 'custom native title callbacks survive both successful and interrupted projected draws'],
  ['S68', 'the ordinary native subgraph button survives a neighboring legacy projection'],
  ['S71', 'legacy face widgets occupy their projected origin only during the native draw'],
  ['S72', 'native card labels retain the authored caption and restore a tooltip-only widget'],
] as const;
for (const [id, title] of drawCases) {
  test(title, async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', false);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    const state = await page.evaluate(async (id) => {
      const { app } = await import('/scripts/app.js');
      const uri = '/extensions/SugarCubes/comfyui/ui/surface/ComfyLiteGraphNodeCardRenderer.js';
      const {
        drawNativeLiteGraphCubeCard,
      }: typeof import('../../../frontend/comfyui/ui/surface/ComfyLiteGraphNodeCardRenderer.js') =
        await import(uri);
      const { canvas } = app as unknown as {
        canvas: Parameters<typeof drawNativeLiteGraphCubeCard>[0];
      };
      const cube = (app.graph as unknown as { _nodes: NativeNode[] })._nodes[0]!;
      const image = window.LiteGraph!.createNode('EmptyImage')!;
      app.graph.add(image);
      const node = (id === 'S67' || id === 'S68' ? cube : image) as unknown as NativeNode;
      const candidate =
        id === 'S68' && cube.subgraph ? window.LiteGraph!.createNode(cube.subgraph.id) : null;
      if (candidate) app.graph.add(candidate);
      const neighbor = candidate as unknown as NativeNode | null;
      if (neighbor) neighbor.skip_subgraph_button = false;
      const bitmap = document.createElement('canvas');
      bitmap.width = 600;
      bitmap.height = 420;
      const ctx = bitmap.getContext('2d')!;
      ctx.translate(20, 75);
      const nativeDraw = canvas.drawNode;
      const ordinaryState = {
        flags: { ...node.flags, collapsed: true, marker: 17 },
        widgets: node.widgets,
        widgets_start_y: 41,
        widgets_up: false,
      };
      if (id === 'S43' || id === 'S45' || id === 'S71') {
        const subtype = Object.create(Object.getPrototypeOf(node));
        for (const [key, value] of Object.entries(ordinaryState)) {
          Object.defineProperty(subtype, key, { value, writable: true, configurable: true });
          Reflect.deleteProperty(node, key);
        }
        Object.setPrototypeOf(node, subtype);
      }
      let glyphCalls = 0;
      const nativeGlyph = node.drawTitleBox;
      const authored = function (this: NativeNode, ...args: unknown[]) {
        glyphCalls++;
        nativeGlyph?.apply(this, args);
      };
      if (id === 'S67') {
        node.drawTitleBox = authored;
        node.onDrawTitleBox = () => {
          glyphCalls++;
        };
      }
      const list = node.widgets,
        flags = node.flags,
        items = [...node.widgets];
      const width = items.find((w) => w.name === 'width'),
        height = items.find((w) => w.name === 'height');
      if (id === 'S72' && width && height) {
        width.options = { ...width.options, tooltip: 'Width hint' };
        Reflect.deleteProperty(height, 'label');
        height.options = { ...height.options, tooltip: 'Swatch output height' };
      }
      const priorLabel = height?.label ?? null;
      const keys = [
        'flags',
        'widgets',
        'widgets_start_y',
        'widgets_up',
        'drawTitleBox',
        'onDrawTitleBox',
        'skip_subgraph_button',
      ];
      const descriptors = Object.fromEntries(
        keys.map((k) => [k, Object.getOwnPropertyDescriptor(node, k)]),
      );
      const exact = (a: PropertyDescriptor | undefined, b: PropertyDescriptor | undefined) =>
        a === undefined
          ? b === undefined
          : !!b &&
            a.value === b.value &&
            a.get === b.get &&
            a.set === b.set &&
            a.enumerable === b.enumerable &&
            a.configurable === b.configurable &&
            a.writable === b.writable;
      const capture = () => ({
        expanded: node.flags.collapsed === false,
        marker: node.flags.marker ?? null,
        widgets: node.widgets.map((w) => w.name),
        labels: [width?.label ?? null, height?.label ?? null],
        layout: [node.widgets_up ?? null, node.widgets_start_y ?? null],
        masked: node.drawTitleBox !== authored,
        suppressed: node.skip_subgraph_button === true,
      });
      let preparation = null;
      if (id === 'S72' && width && height) {
        const first = Object.getOwnPropertyDescriptor(width, 'label');
        const priorWidth = width.label;
        const second = Object.getOwnPropertyDescriptor(height, 'label');
        const failure = new Error('Caption preparation interrupted');
        let original = false,
          projected = false,
          calls = 0;
        try {
          Reflect.deleteProperty(width, 'label');
          Object.defineProperty(height, 'label', {
            configurable: true,
            get() {
              return 'height';
            },
            set(value: string) {
              projected = value === 'Swatch output height' && width.label === 'Width hint';
              throw failure;
            },
          });
          canvas.drawNode = () => {
            calls++;
          };
          try {
            drawNativeLiteGraphCubeCard(canvas, node as unknown as ComfyNode, ctx);
          } catch (error) {
            original = error === failure;
          }
          preparation = {
            projected,
            original,
            calls,
            unowned: !Object.hasOwn(width, 'label'),
            restored: width.label === priorWidth,
            list: node.widgets === list,
            order:
              items.length === node.widgets.length && items.every((w, i) => node.widgets[i] === w),
            flags: node.flags === flags,
          };
        } finally {
          canvas.drawNode = nativeDraw;
          if (first) Object.defineProperty(width, 'label', first);
          else Reflect.deleteProperty(width, 'label');
          if (second) Object.defineProperty(height, 'label', second);
          else Reflect.deleteProperty(height, 'label');
        }
        width.label = 'Authored swatch width';
      }
      const rows = [];
      for (const interrupt of [false, true]) {
        if (interrupt && (id === 'S43' || id === 'S45')) {
          const key = id === 'S43' ? 'flags' : 'widgets';
          Object.defineProperty(node, key, {
            value: node[key],
            enumerable: true,
            writable: true,
            configurable: true,
          });
          descriptors[key] = Object.getOwnPropertyDescriptor(node, key);
        }
        const during: ReturnType<typeof capture>[] = [];
        let error: string | null = null;
        const calls = glyphCalls;
        canvas.drawNode = function (n, c) {
          nativeDraw.call(this, n, c);
          during.push(capture());
          if (interrupt) throw new Error('Interrupted native card extraction');
        };
        try {
          drawNativeLiteGraphCubeCard(canvas, node as unknown as ComfyNode, ctx);
        } catch (e) {
          error = String(e);
        } finally {
          canvas.drawNode = nativeDraw;
        }
        const restored = Object.fromEntries(
          keys.map((k) => [k, exact(descriptors[k], Object.getOwnPropertyDescriptor(node, k))]),
        );
        let neighborButton = false;
        if (id === 'S68' && neighbor && !neighbor.properties?.sugarcubes_cube) {
          const prior = neighbor.drawTitleBox;
          neighbor.drawTitleBox = function (...args) {
            neighborButton = this.skip_subgraph_button !== true;
            return prior?.apply(this, args);
          };
          nativeDraw.call(canvas, neighbor as unknown as ComfyNode, ctx);
        }
        rows.push({
          preparation,
          interrupt,
          error,
          priorLabel,
          during: during[0] ?? null,
          restored,
          flagsIdentical: flags === node.flags,
          listIdentical: node.widgets === list,
          sameOrder:
            node.widgets.length === items.length && items.every((w, i) => node.widgets[i] === w),
          afterLayout: [node.widgets_up ?? null, node.widgets_start_y ?? null],
          afterLabels: [width?.label ?? null, height?.label ?? null],
          tooltipOwn: height ? Object.hasOwn(height, 'label') : null,
          untouched: glyphCalls === calls,
          neighborButton,
        });
      }
      return rows;
    }, id);
    const actual = state.map((s) => {
      const d = s.during,
        valid = s.interrupt
          ? s.error?.includes('Interrupted native card extraction') === true
          : s.error === null;
      switch (id) {
        case 'S43':
          return {
            valid,
            expanded: d?.expanded,
            marker: d?.marker,
            same: s.flagsIdentical,
            descriptor: s.restored.flags,
          };
        case 'S45':
          return {
            valid,
            projected: d?.widgets.includes('width'),
            same: s.listIdentical,
            order: s.sameOrder,
            descriptor: s.restored.widgets,
          };
        case 'S67':
          return {
            valid,
            masked: d?.masked,
            untouched: s.untouched,
            methods: s.restored.drawTitleBox && s.restored.onDrawTitleBox,
          };
        case 'S68':
          return {
            valid,
            suppressed: d?.suppressed,
            restored: s.restored.skip_subgraph_button,
            ordinary: s.neighborButton,
          };
        case 'S71':
          return {
            valid,
            during: d?.layout,
            after: s.afterLayout,
            descriptor: s.restored.widgets_up && s.restored.widgets_start_y,
          };
        case 'S72':
          return {
            valid,
            during: d?.labels,
            caption: s.afterLabels[0],
            wasRestored: s.afterLabels[1] === s.priorLabel,
            ownsTooltipLabel: s.tooltipOwn,
          };
      }
    });
    const target = {
      S43: { valid: true, expanded: true, marker: 17, same: true, descriptor: true },
      S45: { valid: true, projected: true, same: true, order: true, descriptor: true },
      S67: { valid: true, masked: true, untouched: true, methods: true },
      S68: { valid: true, suppressed: true, restored: true, ordinary: true },
      S71: { valid: true, during: [true, 6], after: [false, 41], descriptor: true },
      S72: {
        valid: true,
        during: ['Authored swatch width', 'Swatch output height'],
        caption: 'Authored swatch width',
        wasRestored: true,
        ownsTooltipLabel: false,
      },
    }[id];
    await observeInstalledBehavior(info, { operation: id, passes: state }, actual);
    if (id === 'S72')
      expect(state[0]?.preparation).toEqual({
        projected: true,
        original: true,
        calls: 0,
        unowned: true,
        restored: true,
        list: true,
        order: true,
        flags: true,
      });
    expect(
      actual,
      id +
        ': inspect the native projection during drawing and restore the original node on both success and native interruption',
    ).toEqual([target, target]);
  });
}

test('automatic geometry follows actual switches between the native legacy and Vue renderers', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const states = [];
  for (const enabled of [false, true, false]) {
    await setting(page, 'Comfy.VueNodes.Enabled', enabled);
    states.push(
      await page.evaluate(async () => {
        const path = '/extensions/SugarCubes/comfyui/ui/geometry/RendererGeometryPolicy.js';
        const {
          resolveRendererGeometryPolicy,
        }: typeof import('../../../frontend/comfyui/ui/geometry/RendererGeometryPolicy.js') =
          await import(path);
        const lite = window.LiteGraph as { vueNodesMode?: boolean };
        return { flag: lite.vueNodesMode, geometry: resolveRendererGeometryPolicy(lite) };
      }),
    );
  }
  const actual = states.map((s) => [
    s.flag,
    s.geometry.renderer,
    s.geometry.minimumExpandedNodeWidth,
  ]);
  await observeInstalledBehavior(info, { states }, actual);
  expect(
    actual,
    'S51: switching the native renderer selects the 225px Vue minimum and releases that minimum on returning to LiteGraph',
  ).toEqual([
    [false, 'litegraph', 0],
    [true, 'vue', 225],
    [false, 'litegraph', 0],
  ]);
});
test('the installed native class slot origin and minimum height each bound its projected card', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', false);
  const state = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js'),
      uri = '/extensions/SugarCubes/comfyui/ui/surface/CubeFaceNodeMeasurement.js';
    const {
      measureCubeFaceNodeBodyHeight,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeFaceNodeMeasurement.js') =
      await import(uri);
    const native = window.LiteGraph!.createNode('EmptyImage')!;
    app.graph.add(native);
    const node = native as unknown as ComfyNode,
      ctor = native.constructor;
    const fields = ['slot_start_y', 'min_height'],
      original = fields.map((k) => Object.getOwnPropertyDescriptor(ctor, k));
    try {
      return [
        [410, 320],
        [210, 500],
      ].map(([slot, min]) => {
        Reflect.set(ctor, 'slot_start_y', slot);
        Reflect.set(ctor, 'min_height', min);
        return {
          slot: Reflect.get(ctor, 'slot_start_y'),
          min: Reflect.get(ctor, 'min_height'),
          height: measureCubeFaceNodeBodyHeight(node),
        };
      });
    } finally {
      fields.forEach((k, i) => {
        const d = original[i];
        if (d) Object.defineProperty(ctor, k, d);
        else Reflect.deleteProperty(ctor, k);
      });
    }
  });
  await observeInstalledBehavior(
    info,
    { allocations: state },
    state.map((s) => s.height),
  );
  expect(
    state.map((s) => s.height),
    'S137: an installed slot start at 410 requires 410+20+6 pixels; a class minimum of 500 requires 500+6 pixels',
  ).toEqual([436, 506]);
});
