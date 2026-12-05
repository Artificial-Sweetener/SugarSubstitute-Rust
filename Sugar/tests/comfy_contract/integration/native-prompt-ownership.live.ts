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

import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { CubePromptEditorHost } from '../../../frontend/comfyui/ui/prompt_editor/CubePromptEditorHost.js';
import type { PromptEditorSurface } from '../../../frontend/comfyui/ui/prompt_editor/PromptEditorSurface.js';

interface Presentation {
  owner: CubePromptEditorHost;
  surface: PromptEditorSurface;
  descriptor: PropertyDescriptor | undefined;
}
interface GraphWitness {
  id: string | number;
  pos: [number, number];
}
interface PromptHost {
  graph: { _nodes: GraphWitness[]; change(...args: unknown[]): unknown };
  canvas: {
    _key_callback: (e: KeyboardEvent) => void;
    read_only: boolean;
    canvas: HTMLCanvasElement;
  };
  extensionManager: {
    workflow: {
      activeWorkflow: {
        changeTracker: {
          undoQueue: unknown[];
          redoQueue: unknown[];
          checkState(): void;
          undo(...args: unknown[]): unknown;
          redo(...args: unknown[]): unknown;
        };
      };
    };
  };
}
declare global {
  interface Window {
    compatibilityPromptPresentations: Presentation[];
    compatibilityUndoWitness: unknown[];
  }
}
async function mountedPrompt(page: Page, info: TestInfo, id: string) {
  await waitForWorkflowRestore(page);
  await page.evaluate(async () => {
    const path = '/extensions/SugarCubes/comfyui/ui/prompt_editor/CubePromptEditorHost.js';
    const {
      CubePromptEditorHost,
    }: typeof import('../../../frontend/comfyui/ui/prompt_editor/CubePromptEditorHost.js') =
      await import(path);
    const proto = CubePromptEditorHost.prototype,
      mount = proto.mount;
    window.compatibilityPromptPresentations = [];
    const originals = new WeakMap<object, PropertyDescriptor | undefined>();
    proto.mount = function (surface) {
      if (!originals.has(surface.widget))
        originals.set(surface.widget, Object.getOwnPropertyDescriptor(surface.widget, 'value'));
      const release = mount.call(this, surface);
      if (release)
        window.compatibilityPromptPresentations.push({
          owner: this,
          surface,
          descriptor: originals.get(surface.widget),
        });
      return release;
    };
  });
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
  await command(page, 'SugarCubes.ToggleMasonry');
  const editor = page.locator('.sugarcubes-workflow-masonry .cm-content');
  try {
    await expect(editor).toHaveText('sunlit garden');
  } catch (error) {
    const native = await page.evaluate(() =>
      window.compatibilityPromptPresentations.map(({ surface }) => ({
        title: surface.node.title,
        widget: surface.widget.name,
        nativeConnected: surface.textarea.isConnected,
      })),
    );
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        unreachedBehaviors: [id],
        stage: 'Mount the editable native projected prompt in masonry',
        native,
      }),
    });
    throw error;
  }
  return editor;
}

test(
  'focused prompt undo and redo retain the native workflow history and moved Cube',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const editor = await mountedPrompt(page, info, 'S106');
    const witness = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as PromptHost,
        tracker = host.extensionManager.workflow.activeWorkflow.changeTracker;
      tracker.checkState();
      const node = host.graph._nodes[0]!;
      const start = node.pos[0];
      node.pos = [start + 137, node.pos[1]];
      tracker.checkState();
      window.compatibilityUndoWitness = [...tracker.undoQueue];
      return {
        id: node.id,
        x: node.pos[0],
        moved: node.pos[0] === start + 137,
        undoDepth: tracker.undoQueue.length,
      };
    });
    await editor.locator('.cm-line').click();
    await editor.press('End');
    await page.keyboard.insertText(' blue');
    const read = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as PromptHost;
        const tracker = host.extensionManager.workflow.activeWorkflow.changeTracker;
        const node = host.graph._nodes[0]!;
        return {
          id: node.id,
          x: node.pos[0],
          depths: [tracker.undoQueue.length, tracker.redoQueue.length],
          historyRetained: window.compatibilityUndoWitness.every(
            (entry, i) => tracker.undoQueue[i] === entry,
          ),
          text: window.compatibilityPromptPresentations.findLast(
            (e) => e.surface.textarea.isConnected,
          )?.surface.widget.value,
        };
      });
    const edited = await read();
    await editor.press('Control+z');
    const undone = await read();
    await editor.press('Control+Shift+z');
    const redone = await read();
    const outcome = {
      historyWitness: witness.moved && witness.undoDepth > 0,
      text: [edited.text, undone.text, redone.text],
      sameGraph: [edited, undone, redone].every((s) => s.id === witness.id && s.x === witness.x),
      historyRetained: [edited, undone, redone].every(
        (s) => s.historyRetained && s.depths[1] === 0,
      ),
    };
    await observeInstalledBehavior(info, { witness, edited, undone, redone }, outcome);
    expect(
      outcome,
      'S106: prompt undo and redo change only this text while the same native Cube and workflow history stay put',
    ).toEqual({
      historyWitness: true,
      text: ['sunlit garden blue', 'sunlit garden', 'sunlit garden blue'],
      sameGraph: true,
      historyRetained: true,
    });
  },
);

test(
  'installed canvas keyboard filter withholds editor keyups and restores native key handling on disposal',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const editor = await mountedPrompt(page, info, 'S152');
    const raw = await editor.evaluate(async (element) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as PromptHost,
        c = host.canvas,
        g = host.graph;
      const callback = c._key_callback,
        change = g.change,
        frames: number[] = [];
      let calls = 0;
      g.change = function (...args) {
        calls++;
        return change.apply(this, args);
      };
      const key = (target: EventTarget, name: string, code: string, keyCode: number) => {
        const e = new KeyboardEvent('keyup', {
          key: name,
          code,
          keyCode,
          bubbles: true,
          cancelable: true,
        });
        calls = 0;
        target.dispatchEvent(e);
        frames.push(calls);
      };
      const previous = c.read_only;
      try {
        key(element, 'v', 'KeyV', 86);
        key(element, ' ', 'Space', 32);
        c.read_only = true;
        key(element, ' ', 'Space', 32);
        c.read_only = false;
        key(c.canvas, 'v', 'KeyV', 86);
        const entry = window.compatibilityPromptPresentations.findLast(
          (e) => e.surface.textarea.isConnected,
        )!;
        entry.owner.dispose();
        const retired = document.createElement('div');
        retired.dataset.scPromptEditor = '';
        const target = document.createElement('span');
        retired.append(target);
        document.body.append(retired);
        try {
          key(target, 'v', 'KeyV', 86);
        } finally {
          retired.remove();
        }
        return { callCounts: frames, sameCallback: c._key_callback === callback };
      } finally {
        g.change = change;
        c.read_only = previous;
      }
    });
    await observeInstalledBehavior(info, raw, raw);
    expect(
      raw,
      'S152: editor keys are withheld except the space-drag release. Normal graph keyups and the restored native callback run once.',
    ).toEqual({ callCounts: [0, 0, 1, 1, 1], sameCallback: true });
  },
);

test(
  'the projected prompt follows the active native widget disabled state during keyboard editing',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const editor = await mountedPrompt(page, info, 'S153');
    const refresh = (value: boolean) =>
      page.evaluate((value) => {
        const entry = window.compatibilityPromptPresentations.findLast(
          (e) => e.surface.textarea.isConnected,
        )!;
        entry.surface.widget.computedDisabled = value;
        return {
          native: entry.surface.widget.computedDisabled,
          refreshed: entry.owner.refresh(entry.surface),
        };
      }, value);
    await editor.locator('.cm-line').click();
    const disabled = await refresh(true);
    await editor.press('End');
    await page.keyboard.insertText(' blocked');
    const locked = {
      text: await editor.textContent(),
      focused: await editor.evaluate((el) => el === document.activeElement),
    };
    const enabled = await refresh(false);
    await editor.locator('.cm-line').click();
    await editor.press('End');
    await page.keyboard.insertText(' editable');
    const restored = {
      editable: await editor.getAttribute('contenteditable'),
      text: await editor.textContent(),
      focused: await editor.evaluate((el) => el === document.activeElement),
    };
    const result = { disabled, locked, enabled, restored };
    await observeInstalledBehavior(info, result, result);
    expect(
      result,
      'S153: the actual native widget locks the projected editor, preserves its text, then restores keyboard editing and focus',
    ).toEqual({
      disabled: { native: true, refreshed: true },
      locked: { text: 'sunlit garden', focused: true },
      enabled: { native: false, refreshed: true },
      restored: { editable: 'true', text: 'sunlit garden editable', focused: true },
    });
  },
);

test(
  'retiring the displayed prompt restores its original native widget descriptor and value ownership',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const editor = await mountedPrompt(page, info, 'S154');
    await editor.locator('.cm-line').click();
    await editor.press('End');
    await page.keyboard.insertText(' committed');
    const actual = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as { loadGraphData(workflow: unknown): Promise<void> };
      const entry = window.compatibilityPromptPresentations.findLast(
        (e) => e.surface.textarea.isConnected,
      )!;
      const w = entry.surface.widget,
        prior = entry.descriptor,
        leased = Object.getOwnPropertyDescriptor(w, 'value');
      const committed = w.value;
      await host.loadGraphData({
        version: 0.4,
        nodes: [],
        links: [],
        groups: [],
        last_node_id: 0,
        last_link_id: 0,
        config: {},
        extra: {},
      });
      const restored = Object.getOwnPropertyDescriptor(w, 'value');
      const topology = (d: PropertyDescriptor | undefined) =>
        d
          ? {
              accessor: !!(d.get || d.set),
              configurable: d.configurable,
              enumerable: d.enumerable,
              writable: d.writable,
            }
          : null;
      const after = w.value;
      w.value = 'native after release';
      return {
        before: topology(prior),
        after: topology(restored),
        sameGetter: prior?.get === restored?.get,
        sameSetter: prior?.set === restored?.set,
        leased: leased?.get !== prior?.get,
        committed,
        retained: after,
        nativeEdit: w.value,
        retired: !entry.surface.textarea.isConnected,
      };
    });
    await observeInstalledBehavior(info, actual, actual);
    expect(
      actual,
      'S154: retiring the workflow restores the original native accessor with its last edit and the native setter works independently',
    ).toEqual({
      ...actual,
      before: actual.after,
      sameGetter: true,
      sameSetter: true,
      leased: actual.before?.configurable !== false,
      committed: 'sunlit garden committed',
      retained: 'sunlit garden committed',
      nativeEdit: 'native after release',
      retired: true,
    });
  },
);
