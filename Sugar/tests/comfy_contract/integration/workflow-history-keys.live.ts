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
import { loadWorkflow, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

interface Host {
  graph: { _nodes: unknown[]; add(node: unknown): void };
  extensionManager: { workflow: { activeWorkflow: { changeTracker: { undoQueue: unknown[] } } } };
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
        add: () => host.graph.add(window.LiteGraph!.createNode('EmptyImage')),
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
