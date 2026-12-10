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

/** Compare the first visible workspace with the ordinary or Cube workflow Comfy actually reopened. */
import { test, expect } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  loadWorkflow,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

for (const cube of [false, true]) {
  for (const recorded of [null, 'graph', 'masonry'] as const) {
    const subject = cube ? 'Cube' : 'ordinary';
    test(
      subject +
        ' ' +
        (recorded ?? 'default') +
        ' reopening a native workflow selects its intended initial view',
      async ({ loaded: page }, info) => {
        await waitForWorkflowRestore(page);
        if (cube)
          await importIntoBlank(
            page,
            'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
          );
        else await loadWorkflow(page);
        const title = 'Reopen ' + subject + ' ' + (recorded ?? 'default');
        const evidence = await page.evaluate(
          async ({ recorded, title }) => {
            const { app } = await import('/scripts/app.js');
            interface Graph {
              extra?: Record<string, unknown>;
              nodes: { properties?: { sugarcubes_kind?: string } }[];
            }
            const host = app as unknown as {
              graph: { serialize(): Graph };
              loadGraphData(
                graph: Graph,
                clean: boolean,
                restore: boolean,
                name: string,
              ): Promise<void>;
            };
            const graph = structuredClone(host.graph.serialize());
            graph.extra ??= {};
            if (recorded) graph.extra.sugarcubes_view = recorded;
            else delete graph.extra.sugarcubes_view;
            await host.loadGraphData(graph, true, true, title);
            return {
              markers: graph.nodes.map((node) => node.properties?.sugarcubes_kind).filter(Boolean),
              recorded: graph.extra.sugarcubes_view ?? null,
            };
          },
          { recorded, title },
        );
        expect(
          evidence.markers.length > 0,
          'The real reopened document contains exactly the requested kind of workflow',
        ).toBe(cube);
        const active = await page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          return (
            app as unknown as {
              extensionManager: { workflow: { activeWorkflow: { filename: string } } };
            }
          ).extensionManager.workflow.activeWorkflow.filename;
        });
        expect(active, 'The native store committed the newly reopened document').toBe(title);
        const masonry = page.getByRole('region', { name: 'Workflow masonry' }),
          expected = (recorded ?? (cube ? 'masonry' : 'graph')) === 'masonry';
        await waitForWorkflowRestore(page);
        const toggle = page.getByRole('button', { name: 'Toggle workflow masonry', exact: true });
        if (await toggle.count()) {
          await expect(
            toggle,
            'S183: the committed workflow exposes the initial view on its native toolbar control',
          ).toHaveAttribute('aria-pressed', String(expected));
        }
        try {
          if (expected)
            await expect(
              masonry,
              'S183: the reopened ' + subject + ' workflow initially shows masonry',
            ).toBeVisible();
          else
            await expect(
              masonry,
              'S183: the reopened ' + subject + ' workflow initially shows its graph',
            ).toBeHidden();
        } finally {
          // Recorded once the view has settled or the wait for it has ended: a sample taken while
          // the workspace is still switching differs from run to run.
          await info.attach('measured-host-state', {
            contentType: 'application/json',
            body: JSON.stringify({
              active,
              ...evidence,
              expected: expected ? 'masonry' : 'graph',
              observed: (await masonry.isVisible()) ? 'masonry' : 'graph',
            }),
          });
        }
      },
    );
  }
}
