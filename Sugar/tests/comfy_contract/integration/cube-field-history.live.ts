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
/** Edit fields inside closed Cubes and read what ComfyUI's own undo history made of each edit. */
import { test, expect } from '../support/LiveComfy.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

interface Node {
  widgets?: { name: string; value: unknown }[];
  subgraph?: { _nodes: Node[] };
}
interface Saved {
  definitions?: { subgraphs?: { nodes?: { widgets_values?: unknown[] }[] }[] };
}
interface Host {
  rootGraph: { _nodes: Node[] };
  extensionManager: {
    workflow: {
      activeWorkflow: {
        isModified: boolean;
        changeTracker: { undoQueue: unknown[]; activeState: Saved; undo(): Promise<void> };
      };
    };
  };
}

const cubes = [
  'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene',
  'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
  'use "Artificial-Sweetener/Base-Cubes/RelationSampler.cube" as Sampler',
].join('\n');

test(
  'every edit of a field inside a closed Cube is one undo step of its workflow',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(page, cubes);
    await command(page, 'SugarCubes.ToggleMasonry');
    const wall = page.locator('.sugarcubes-workflow-masonry');
    const prompt = wall.locator('.cm-content[contenteditable=true]');
    const height = wall
      .getByTestId('node-widget')
      .filter({ has: page.getByText(/^height$/i) })
      .locator('input');
    const sampler = wall.getByRole('combobox', { name: 'sampler_name' });
    await expect(prompt).toHaveText('sunlit garden');
    await expect(height).toHaveValue('16');
    await expect(sampler).toBeVisible();

    const workflow = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as Host;
      const current = () => host.extensionManager.workflow.activeWorkflow;
      const field = (name: string) =>
        host.rootGraph._nodes
          .flatMap((cube) => cube.subgraph?._nodes ?? [])
          .flatMap((node) => node.widgets ?? [])
          .find((widget) => widget.name === name)?.value;
      return {
        read: () => ({
          values: [field('value'), field('height'), field('sampler_name')],
          steps: current().changeTracker.undoQueue.length,
          modified: current().isModified,
          saved: (current().changeTracker.activeState.definitions?.subgraphs ?? [])
            .flatMap((cube) => cube.nodes ?? [])
            .flatMap((node) => node.widgets_values ?? []),
        }),
        undo: () => current().changeTracker.undo(),
      };
    });
    const read = () => workflow.evaluate((w) => w.read());
    // Only keys edit here. A click makes ComfyUI record whatever is still unrecorded, which hides
    // an edit that recorded nothing itself.
    const edits: Record<string, () => Promise<void>> = {
      prompt: async () => {
        await prompt.focus();
        await prompt.press('ControlOrMeta+a');
        await prompt.press('k');
      },
      number: async () => {
        await height.focus();
        await height.fill('24');
        await height.press('Enter');
      },
      dropdown: async () => {
        await sampler.focus();
        await sampler.press('Enter');
        await expect(page.getByRole('option').first()).toBeVisible();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
      },
    };

    let before = await read();
    const original = before.values;
    const recorded = [];
    const changes = [];
    for (const [index, [name, edit]] of Object.entries(edits).entries()) {
      await edit();
      await expect.poll(async () => (await read()).values[index]).not.toEqual(original[index]);
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const after = await read();
      const value = after.values[index];
      recorded.push({
        name,
        steps: after.steps - before.steps,
        modified: after.modified,
        kept: after.saved.includes(value) && !before.saved.includes(value),
      });
      changes.push(after.values);
      before = after;
    }
    const undone: unknown[] = [];
    while (undone.length < changes.length) {
      await workflow.evaluate((w) => w.undo());
      undone.push((await read()).values);
    }

    await observeInstalledBehavior(info, { original, changes, undone }, { recorded });
    expect(
      recorded,
      'Each edit is one step, marks its tab changed and is in the saved copy',
    ).toEqual(Object.keys(edits).map((name) => ({ name, steps: 1, modified: true, kept: true })));
    expect(undone, 'Undo takes back one edit at a time, the last one first').toEqual([
      changes[1],
      changes[0],
      original,
    ]);
  },
);
