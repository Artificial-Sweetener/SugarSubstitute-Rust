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
import { afterEach, expect, jest, test } from '@jest/globals';
import { ComfyWorkflowChangeTracker } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js';

interface State {
  steps: number;
  order?: number;
}

/**
 * Comfy with one open workflow. Loading a graph completes it, here with an execution order, so a
 * step recorded before its first load reads differently from the graph Comfy makes of it.
 */
function comfy(options: { keepsStoredStep: boolean }) {
  let live: State = { steps: 1 };
  const serialize = jest.fn(() => ({ ...live }));
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  const load = (state: State): void => {
    live = { ...state, order: 1 };
  };
  class Tracker {
    initialState: State = { steps: 1 };
    activeState: State = { steps: 1 };
    undoQueue: State[] = [];
    redoQueue: State[] = [];
    changeCount = 0;
    async updateState(source: State[], target: State[]): Promise<void> {
      const stored = source.pop();
      if (!stored) return;
      target.push(this.activeState);
      load(stored);
      await Promise.resolve();
      this.activeState = options.keepsStoredStep ? stored : { ...live };
      this.updateModified();
    }
    async undo(): Promise<void> {
      await this.updateState(this.undoQueue, this.redoQueue);
    }
    async redo(): Promise<void> {
      await this.updateState(this.redoQueue, this.undoQueue);
    }
    async undoRedo(event: KeyboardEvent): Promise<boolean | undefined> {
      if (!event.ctrlKey) return undefined;
      await (event.key === 'y' ? this.redo() : this.undo());
      return true;
    }
    captureCanvasState(): void {
      if (same(this.activeState, live)) return;
      this.undoQueue.push(this.activeState);
      this.redoQueue.length = 0;
      this.activeState = { ...live };
      this.updateModified();
    }
    updateModified(): void {
      workflow.isModified = !same(this.initialState, this.activeState);
    }
  }
  const tracker = new Tracker();
  const workflow = { changeTracker: tracker as unknown, isModified: false };
  const store = { activeWorkflow: workflow as object };
  const app = { rootGraph: { serialize, extra: {} }, extensionManager: { workflow: store } };
  const report = jest.fn();
  const owner = new ComfyWorkflowChangeTracker(app, window, report);
  owner.install();
  owners.push(owner);
  return {
    tracker,
    workflow,
    store,
    serialize,
    report,
    owner,
    Tracker,
    edit(steps: number) {
      live = { ...live, steps };
      tracker.captureCanvasState();
    },
    /** A person's key: heard on the window first, then handed to the tracker a frame later. */
    async press(key: 'z' | 'y') {
      const event = new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true });
      window.dispatchEvent(event);
      return tracker.undoRedo(event);
    },
  };
}

const owners: ComfyWorkflowChangeTracker[] = [];
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
});

test('a click after undo keeps the redo, whatever loading made of the restored step', async () => {
  const f = comfy({ keepsStoredStep: true });
  f.edit(2);
  f.edit(3);
  await f.press('z');
  f.tracker.captureCanvasState();
  expect(f.tracker.undoQueue).toHaveLength(1);
  expect(f.tracker.redoQueue).toHaveLength(1);
  expect(f.workflow.isModified).toBe(true);
  await f.press('y');
  f.tracker.captureCanvasState();
  expect(f.tracker.activeState).toMatchObject({ steps: 3 });
  expect(f.tracker.undoQueue).toHaveLength(2);
  expect(f.report).not.toHaveBeenCalled();
});

test('undo back to the saved workflow leaves it with nothing unsaved', async () => {
  const f = comfy({ keepsStoredStep: true });
  f.edit(2);
  await f.press('z');
  expect(f.workflow.isModified).toBe(false);
  f.tracker.captureCanvasState();
  expect(f.workflow.isModified).toBe(false);
  expect(f.tracker.redoQueue).toHaveLength(1);
});

test('a menu command that undoes is treated like the key', async () => {
  const f = comfy({ keepsStoredStep: true });
  f.edit(2);
  f.edit(3);
  window.dispatchEvent(new Event('pointerdown'));
  await f.tracker.undo();
  f.tracker.captureCanvasState();
  expect(f.tracker.redoQueue).toHaveLength(1);
});

test('a Comfy that keeps what it loaded, and an undo with nothing to undo, are left alone', async () => {
  const f = comfy({ keepsStoredStep: false });
  await f.press('z');
  f.edit(2);
  f.edit(3);
  f.serialize.mockClear();
  await f.press('z');
  const restored = f.tracker.activeState;
  f.tracker.captureCanvasState();
  expect(f.tracker.activeState).toBe(restored);
  expect(f.tracker.redoQueue).toHaveLength(1);
  expect(f.serialize).not.toHaveBeenCalled();
});

test('an undo that ends after its workflow was left does not write into the one shown', async () => {
  const f = comfy({ keepsStoredStep: true });
  f.edit(2);
  const other = { changeTracker: new f.Tracker(), isModified: false };
  const walk = f.press('z');
  f.store.activeWorkflow = other;
  await walk;
  expect(f.tracker.activeState).toEqual({ steps: 1 });
  expect(other.changeTracker.activeState).toEqual({ steps: 1 });
});

test('disposal hands undo and redo back to Comfy', () => {
  const f = comfy({ keepsStoredStep: true });
  const { undo, redo, undoRedo } = f.Tracker.prototype;
  window.dispatchEvent(new Event('pointerdown'));
  f.owner.dispose();
  expect(f.Tracker.prototype.undo).toBe(undo);
  expect(f.Tracker.prototype.redo).toBe(redo);
  expect(f.Tracker.prototype.undoRedo).toBe(undoRedo);
});
