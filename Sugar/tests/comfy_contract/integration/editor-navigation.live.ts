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
/** Open a Cube's native editor from masonry and return to its original workflow. */
import { test, expect, expectAppearance } from '../support/LiveComfy.js';
import {
  command,
  setting,
  importIntoBlank,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

test(
  'opening a masonry Cube suspends root presentation and Back restores the same native workflow',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    const open = masonry.getByTitle('Open Swatch in graph', { exact: true });
    await expect(open).toBeVisible();
    const root = await page.evaluateHandle(async () => (await import('/scripts/app.js')).app.graph);
    try {
      await open.click();
      const graphState = () =>
        page.evaluate(async (root) => {
          const { app } = await import('/scripts/app.js');
          const host = app as typeof app & { canvas?: { graph?: object } };
          const displayed = host.canvas?.graph;
          return {
            rootRetained: app.graph === root,
            showingRoot: displayed === root,
            hasDisplayedGraph: !!displayed,
          };
        }, root);
      await expect
        .poll(graphState)
        .toEqual({ rootRetained: true, showingRoot: false, hasDisplayedGraph: true });
      await expect(masonry).toBeHidden();
      const navigation = page.getByRole('navigation', { name: 'Workflow editor navigation' });
      const back = navigation.getByTitle('Back to parent graph', { exact: true });
      await expect(back).toBeVisible();
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({
          graph: await graphState(),
          breadcrumbs: await navigation.innerText(),
        }),
        contentType: 'application/json',
      });
      await expect(navigation.locator('[aria-current="page"]')).toHaveText('Compatibility');
      const controls = await page.evaluateHandle(async () => {
        const { app } = await import('/scripts/app.js');
        const graph = (app as unknown as { canvas: { graph: { id: string } } }).canvas.graph;
        const native = document.querySelector('[data-testid="subgraph-breadcrumb"]');
        const entry = native?.querySelector(
          '[data-testid="subgraph-breadcrumb-item-subgraph-' + CSS.escape(graph.id) + '"]',
        );
        const trail = native?.querySelector('nav');
        const back = native?.querySelector('[data-testid="subgraph-breadcrumb-back"]');
        return {
          trail,
          back,
          title: entry?.querySelector('.sugarcubes-model-title')?.getAttribute('aria-label'),
          actions: entry?.getAttribute('aria-label'),
        };
      });
      const leased = await controls.evaluate(({ trail, back, title, actions }) => ({
        title,
        actions,
        backLabel: back?.getAttribute('aria-label'),
        nativeTrailDisplay: trail && getComputedStyle(trail).display,
        nativeBackDisplay: back && getComputedStyle(back).display,
      }));
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({ enteredCube: leased }),
        contentType: 'application/json',
      });
      expect
        .soft(
          leased,
          'The active Cube names the native breadcrumb and leases its navigation controls',
        )
        .toEqual({
          title: 'Compatibility',
          actions: 'Compatibility Cube actions',
          backLabel: 'Exit Cube',
          nativeTrailDisplay: 'none',
          nativeBackDisplay: 'none',
        });
      await back.click();
      await expect
        .poll(graphState)
        .toEqual({ rootRetained: true, showingRoot: true, hasDisplayedGraph: true });
      await expect(navigation).toBeHidden();
      await expect(open).toBeVisible();
      const released = await controls.evaluate(({ trail, back }) => ({
        trailLeased: trail?.hasAttribute('data-sc-editor-native'),
        backLeased: back?.hasAttribute('data-sc-editor-native'),
      }));
      await controls.dispose();
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({ returnedToRoot: released }),
        contentType: 'application/json',
      });
      expect(
        released,
        'Returning to the workflow releases the original native navigation controls',
      ).toEqual({
        trailLeased: false,
        backLeased: false,
      });
    } finally {
      await root.dispose();
    }
  },
);

test('an imported Cube qualifies for placement and editing while an ordinary image node stays outside both', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const result = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const factoryUrl = '/extensions/SugarCubes/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';
    const graphUrl = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
    const {
      isCubeNode,
      isCubePlacementCandidate,
    }: typeof import('../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js') =
      await import(factoryUrl);
    const { getGraphNodes }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
      await import(graphUrl);
    const image = window.LiteGraph?.createNode('EmptyImage');
    if (!image) throw new Error('Comfy could not create the ordinary EmptyImage comparison node.');
    function classify(node: unknown) {
      return {
        eligibleForPlacement: isCubePlacementCandidate(node),
        editableCube: isCubeNode(node),
      };
    }
    return { imported: getGraphNodes(app.graph).map(classify), ordinary: classify(image) };
  });
  await info.attach('measured-host-state', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result).toEqual({
    imported: [{ eligibleForPlacement: true, editableCube: true }],
    ordinary: { eligibleForPlacement: false, editableCube: false },
  });
});

test(
  'the imported Cube positions its input and output sockets on opposite edges after a renderer remount',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Invert.cube" as Inverter');
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      interface SavedGraph {
        nodes: { pos: number[] }[];
        extra?: Record<string, unknown>;
      }
      const host = app as unknown as {
        graph: { serialize(): SavedGraph };
        loadGraphData(data: SavedGraph): Promise<void>;
      };
      const workflow = structuredClone(host.graph.serialize());
      for (const node of workflow.nodes) node.pos = [180, 140];
      workflow.extra = { ...workflow.extra, ds: { scale: 1, offset: [0, 0] } };
      await host.loadGraphData(workflow);
      await document.fonts.ready;
    });
    const masonry = page.getByRole('button', { name: 'Toggle workflow masonry', exact: true });
    await expect(masonry).toBeVisible();
    if ((await masonry.getAttribute('aria-pressed')) === 'true') {
      await command(page, 'SugarCubes.ToggleMasonry');
      await expect(page.getByRole('region', { name: 'Workflow masonry' })).toBeHidden();
    }
    await page.mouse.move(5, 895);
    const cube = page.locator('.lg-node[data-sugarcube-node="true"]');
    const slots = cube.locator('[data-sugarcube-boundary-direction]');
    const captures = [];
    for (const remounted of [false, true]) {
      if (remounted) {
        await setting(page, 'Comfy.VueNodes.Enabled', false);
        await expect(cube).toHaveCount(0);
        await setting(page, 'Comfy.VueNodes.Enabled', true);
      }
      await expect(cube).toBeVisible();
      await expect(
        slots,
        'The imported Invert Cube exposes its image input and image output',
      ).toHaveCount(2);
      let previous = '';
      let unchangedSince = 0;
      await expect
        .poll(
          async () => {
            const signature = await slots.evaluateAll((elements) =>
              elements
                .map((slot) =>
                  getComputedStyle(slot).getPropertyValue('--sugarcube-boundary-position'),
                )
                .join('|'),
            );
            if (signature !== previous) {
              previous = signature;
              unchangedSince = Date.now();
            }
            return Date.now() - unchangedSince;
          },
          {
            message: 'Wait for both native Cube port position animations to finish',
            intervals: [60, 100, 160],
          },
        )
        .toBeGreaterThan(350);
      await expectAppearance(cube, 'invert-cube-graph-ports', remounted ? 'remounted' : 'initial');
      const measured = await slots.evaluateAll((elements) =>
        elements
          .map((slot) => {
            const style = getComputedStyle(slot);
            const row = slot.closest('[data-sugarcube-boundary-row]')?.getBoundingClientRect();
            const rect = slot.getBoundingClientRect();
            return {
              direction: slot.getAttribute('data-sugarcube-boundary-direction'),
              index: slot.getAttribute('data-sugarcube-boundary-index'),
              position: style.getPropertyValue('--sugarcube-boundary-position').trim(),
              top: style.top,
              left: style.left,
              right: style.right,
              pointer: style.pointerEvents,
              edgeOffset: row
                ? slot.getAttribute('data-sugarcube-boundary-direction') === 'input'
                  ? rect.left - row.left
                  : row.right - rect.right
                : null,
            };
          })
          .sort((a, b) => String(a.direction).localeCompare(String(b.direction))),
      );
      captures.push(measured);
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({ remounted, sockets: measured }),
        contentType: 'application/json',
      });
      expect(measured.map((slot) => [slot.direction, slot.index])).toEqual([
        ['input', '0'],
        ['output', '0'],
      ]);
      expect(
        measured.map((slot) => slot.position),
        'Settled input and output positions of the Invert Cube on the pinned host',
      ).toEqual(['12px', '20px']);
      for (const slot of measured) {
        expect(slot.position).toMatch(/^[-\d.]+px$/);
        expect(Number.parseFloat(slot.top)).toBeCloseTo(Number.parseFloat(slot.position), 1);
        expect(slot.pointer).toBe('auto');
        expect(slot.edgeOffset).not.toBeNull();
        expect(Math.abs(slot.edgeOffset!)).toBeLessThanOrEqual(1);
      }
    }
    expect(captures[1]).toEqual(captures[0]);
  },
);
