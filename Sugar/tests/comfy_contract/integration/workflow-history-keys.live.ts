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
/** Check the undo and redo keys of ComfyUI's page beside a surface with a history of its own. */
import { test, expect } from '../support/LiveComfy.js';
import {
  importIntoBlank,
  loadWorkflow,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

interface Node {
  pos: [number, number];
  size: [number, number];
  subgraph?: { _nodes: Node[] };
}
interface Host {
  graph: { _nodes: Node[]; add(node: unknown): void };
  extensionManager: {
    command: { execute(id: string): Promise<unknown> };
    workflow: {
      activeWorkflow: { changeTracker: { undoQueue: unknown[]; redoQueue: unknown[] } };
    };
  };
}

test(
  'the undo and redo keys walk the workflow unless a surface claimed the key',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await loadWorkflow(page);
    const workflow = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as Host;
      const core = '/extensions/SugarCubes/comfyui/ui/core/';
      const { claimKey }: typeof import('../../../frontend/comfyui/ui/core/ClaimedKeys.js') =
        await import(core + 'ClaimedKeys.js');
      return {
        nodes: () => host.graph._nodes.length,
        steps: () => host.extensionManager.workflow.activeWorkflow.changeTracker.undoQueue.length,
        add: () => {
          host.graph.add(window.LiteGraph!.createNode('EmptyImage'));
        },
        claim: (claims: boolean) => {
          if (claims) document.addEventListener('keydown', claimKey, true);
          else document.removeEventListener('keydown', claimKey, true);
        },
        // ComfyUI walks history a frame after the key.
        settle: () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      };
    });
    const nodes = () => workflow.evaluate((w) => w.nodes());
    const loaded = await workflow.evaluate((w) => w.steps());
    await workflow.evaluate((w) => w.add());
    // ComfyUI records what changed when a key that edits nothing goes down.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('F9');
    await expect
      .poll(() => workflow.evaluate((w) => w.steps()), {
        message: 'S200: the added node is a step',
      })
      .toBe(loaded + 1);
    expect(await nodes()).toBe(2);

    await workflow.evaluate((w) => w.claim(true));
    await page.keyboard.press('Control+z');
    await workflow.evaluate((w) => w.settle());
    const claimed = await nodes();
    expect(await workflow.evaluate((w) => w.steps()), 'S200: a claimed key walks nothing').toBe(
      loaded + 1,
    );
    await workflow.evaluate((w) => w.claim(false));

    await page.keyboard.press('Control+z');
    await expect.poll(nodes, { message: 'S200: Ctrl+Z takes the step back' }).toBe(1);
    const undone = await nodes();
    await page.keyboard.press('Control+y');
    await expect.poll(nodes, { message: 'S200: Ctrl+Y brings it again' }).toBe(2);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ claimed, undone, redone: await nodes() }),
    });
    await workflow.dispose();
  },
);

test(
  'a click after undo keeps the redo of a workflow with a new Cube',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    const workflow = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as Host;
      const tracker = () => host.extensionManager.workflow.activeWorkflow.changeTracker;
      const graph = '/extensions/SugarCubes/comfyui/ui/graph/';
      const {
        captureComfyGraphEdit,
      }: typeof import('../../../frontend/comfyui/ui/graph/ComfyGraphHistory.js') = await import(
        graph + 'ComfyGraphHistory.js'
      );
      // Commit the edit in the same turn. Comfy can fold an unrecorded move into the
      // previous step while Playwright is finding the next click target.
      const edit = captureComfyGraphEdit(host.graph);
      return {
        steps: () => [tracker().undoQueue.length, tracker().redoQueue.length],
        // A Cube file may hold a node smaller than its content; ComfyUI enlarges it at every load.
        shrink: () =>
          edit(() => {
            host.graph._nodes[0]!.subgraph!._nodes[0]!.size = [1, 1];
          }),
        move: () =>
          edit(() => {
            host.graph._nodes[0]!.pos = [host.graph._nodes[0]!.pos[0] + 40, 90];
          }),
        // The command ends once ComfyUI has loaded the step; a click before that records nothing.
        walk: async (command: 'Comfy.Undo' | 'Comfy.Redo') => {
          await host.extensionManager.command.execute(command);
        },
      };
    });
    const steps = () => workflow.evaluate((w) => w.steps());
    // ComfyUI records what changed at the end of a click. The pointer stays beside every card and
    // control, and never clicks twice in one place: that would be a double-click, which opens
    // ComfyUI's node search.
    let clicks = 0;
    const click = async () => {
      const spot = await page.evaluate(
        (from) => {
          for (let x = innerWidth * 0.75; x > innerWidth * 0.2; x -= 40)
            for (let y = innerHeight * from; y < innerHeight * (from + 0.2); y += 40)
              if (!document.elementFromPoint(x, y)?.closest('.lg-node,button,input,[role]'))
                return { x, y };
          return null;
        },
        [0.25, 0.5][clicks++ % 2]!,
      );
      expect(spot, 'S201: a part of the workspace is empty').not.toBeNull();
      await page.mouse.click(spot!.x, spot!.y);
    };
    await workflow.evaluate((w) => w.shrink());
    await click();
    const [placed] = await steps();
    await workflow.evaluate((w) => w.move());
    await click();
    await expect.poll(steps, { message: 'S201: the move is a step' }).toEqual([placed! + 1, 0]);

    await workflow.evaluate((w) => w.walk('Comfy.Undo'));
    expect(await steps(), 'S201: undo takes the move back').toEqual([placed, 1]);
    await click();
    const clicked = await steps();
    expect(clicked, 'S201: loading the step again is nobody’s edit').toEqual([placed, 1]);
    await workflow.evaluate((w) => w.walk('Comfy.Redo'));
    expect(await steps(), 'S201: the move can be redone').toEqual([placed! + 1, 0]);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ placed, clicked }),
    });
    await workflow.dispose();
  },
);
