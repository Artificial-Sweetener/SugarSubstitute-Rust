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
/** Prove where the output canvas and the graph lie among ComfyUI's own layers. */
import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expect, test } from '../support/LiveComfy.js';
import { command, setting, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

interface ClipGeometry {
  clip: string;
  clipHeight: number | null;
  layerTop: number | null;
  graphTop: number;
  graphBottom: number;
  panelBottom: number | null;
  /** Whether the widget still receives the pointer just below the graph, where the window shows it. */
  widgetBelowGraph: boolean | null;
}

/** Read the widget-layer clip SugarCubes wrote and the graph geometry it must match. */
function measure(page: Page): Promise<ClipGeometry> {
  return page.evaluate((): ClipGeometry => {
    const root = document.getElementById('graph-canvas-container')!;
    const widget = root.querySelector('.dom-widget');
    // Comfy's DOM-widget layer sits beside the canvas, in the root or in its drawing layer.
    const layer = widget?.parentElement;
    const clip = root.style.getPropertyValue('--sc-output-graph-layer-clip');
    const height = /calc\(100% - (-?[\d.]+)px\)/u.exec(clip)?.[1];
    const graph = root.getBoundingClientRect();
    const below = graph.bottom + 2;
    const shown = widget?.getBoundingClientRect();
    const hit =
      shown && shown.bottom > below && below < window.innerHeight
        ? document.elementFromPoint(shown.left + shown.width / 2, below)
        : undefined;
    return {
      clip,
      clipHeight: height === undefined ? null : Number(height),
      layerTop: layer ? layer.getBoundingClientRect().top : null,
      graphTop: graph.top,
      graphBottom: graph.bottom,
      panelBottom:
        root.querySelector('.graph-canvas-panel')?.getBoundingClientRect().bottom ?? null,
      widgetBelowGraph: hit === undefined ? null : !!hit && widget!.contains(hit),
    };
  });
}

/** Sample across paints so two reads cannot agree on the same unfinished resize. */
async function settled(page: Page): Promise<ClipGeometry> {
  let geometry = await measure(page);
  await expect
    .poll(async () => {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const next = await measure(page);
      const same = JSON.stringify(next) === JSON.stringify(geometry);
      geometry = next;
      return same && geometry.clipHeight !== null;
    })
    .toBe(true);
  return geometry;
}

/** The behaviour every host must share: the clipped widget layer ends where the graph ends. */
function edges(geometry: ClipGeometry) {
  const edge =
    geometry.layerTop === null || geometry.clipHeight === null
      ? null
      : geometry.layerTop + geometry.clipHeight;
  return {
    widgetLayerPresent: geometry.layerTop !== null,
    clipEndsAtGraphBottom: edge !== null && Math.abs(edge - geometry.graphBottom) < 1,
    graphEndsAtPanelBottom:
      geometry.panelBottom !== null && Math.abs(geometry.panelBottom - geometry.graphBottom) < 1,
    widgetHiddenBelowGraph: geometry.widgetBelowGraph !== true,
  };
}

test(
  'the graph workspace clips Nodes 1.0 DOM widgets at the graph bottom edge in and after the frame',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', false);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        graph: { add(node: unknown): void };
        loadGraphData(data: unknown): Promise<void>;
      };
      await host.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
      const node = window.LiteGraph!.createNode('PrimitiveStringMultiline') as unknown as {
        pos: number[];
        size: number[];
      };
      // Taller than the graph, so the widget reaches past its bottom edge.
      node.pos = [120, 120];
      node.size = [520, 1400];
      host.graph.add(node);
    });
    await expect(page.locator('#graph-canvas-container .dom-widget').first()).toBeAttached();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const framed = await settled(page);
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(false));
    const native = await settled(page);
    const outcome = { framed: edges(framed), native: edges(native) };
    const log = new ConditionLog();
    log.step('frame', { frame: 'framed', ...outcome.framed });
    log.step('frame', { frame: 'native', ...outcome.native });
    // The graph's top follows the host's own chrome, which differs between Comfy releases.
    await observeInstalledBehavior(info, { framed, native, conditions: log.conditions }, outcome);
    writeFileSync(info.outputPath('geometry.json'), JSON.stringify({ framed, native }, null, 2));
    const expected = {
      widgetLayerPresent: true,
      clipEndsAtGraphBottom: true,
      graphEndsAtPanelBottom: true,
      widgetHiddenBelowGraph: true,
    };
    expect(
      native.widgetBelowGraph,
      'the widget reaches below the graph outside the frame',
    ).not.toBeNull();
    expect(outcome, JSON.stringify({ framed, native })).toEqual({
      framed: expected,
      native: expected,
    });
  },
);

test(
  'ComfyUI shows its error notice in front of the output canvas',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'SugarCubes.OutputCanvas.Visible', false);
    await command(page, 'SugarCubes.ToggleOutputCanvas');
    await expect(page.locator('.sc-output-workspace-pane')).toBeVisible();
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as { clear(): void; add(node: unknown): void };
      graph.clear();
      graph.add(window.LiteGraph!.createNode('PreviewImage'));
    });
    await command(page, 'Comfy.QueuePrompt');
    const notice = page.getByTestId('error-overlay');
    await expect(notice).toBeVisible();
    // Comfy moves the notice into place, so its box is read once it lies still.
    await notice.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((motion) => motion.finished)),
    );
    const observed = await notice.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const pane = document.querySelector('.sc-output-workspace-pane')!.getBoundingClientRect();
      const x = (Math.max(box.left, pane.left) + Math.min(box.right, pane.right)) / 2;
      const top = document.elementFromPoint(x, box.top + box.height / 2);
      return {
        overlapsPane: box.left < pane.right && pane.left < box.right && pane.top < box.bottom,
        inFront: !!top && element.contains(top),
      };
    });
    await observeInstalledBehavior(info, observed, observed);
    expect(observed).toEqual({ overlapsPane: true, inFront: true });
  },
);
