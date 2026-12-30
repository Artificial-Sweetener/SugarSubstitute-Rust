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
/** Prove native graph transactions capture once across current and legacy Comfy history hooks. */
import { expect, jest, test } from '@jest/globals';
import { claimKey } from '../../../frontend/comfyui/ui/core/ClaimedKeys.js';
import { CanvasEditKeyboard } from '../../../frontend/comfyui/ui/canvas_editing/presentation/CanvasEditKeyboard.js';
import { ComfyCanvasHistoryAdapter } from '../../../frontend/comfyui/ui/surface/ComfyCanvasHistoryAdapter.js';
import { ComfyWorkflowChangeTracker } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js';

/** Model the host tracker depth and capture behavior without implementing an alternative history. */
function fixture(legacy: boolean) {
  let depth = 0;
  const capture = jest.fn();
  const tracker = {
    _restoringState: false,
    beforeChange: () => {
      depth++;
    },
    afterChange: () => {
      if (--depth === 0) capture();
    },
  };
  const before = legacy ? () => tracker.beforeChange() : undefined;
  const after = legacy ? () => tracker.afterChange() : undefined;
  const canvas = {
    onBeforeChange: before,
    onAfterChange: after,
    emitBeforeChange: jest.fn(),
    emitAfterChange: jest.fn(),
  };
  const workflow = { changeTracker: tracker };
  const app = { canvas, extensionManager: { workflow: { activeWorkflow: workflow } } };
  const beforeCommit = jest.fn();
  const adapter = new ComfyCanvasHistoryAdapter(
    app,
    document,
    beforeCommit,
    new ComfyWorkflowChangeTracker(app, window, jest.fn()),
  );
  adapter.install();
  return {
    tracker,
    canvas,
    workflow,
    app,
    adapter,
    capture,
    beforeCommit,
    depth: () => depth,
    before,
    after,
  };
}

test.each([false, true])('records one edit with existing native history callbacks=%s', (legacy) => {
  const f = fixture(legacy);
  f.canvas.onBeforeChange?.();
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.capture).not.toHaveBeenCalled();
  f.canvas.onAfterChange?.();
  expect(f.depth()).toBe(0);
  expect(f.capture).toHaveBeenCalledTimes(1);
  f.adapter.dispose();
  expect(f.canvas.onBeforeChange).toBe(f.before);
  expect(f.canvas.onAfterChange).toBe(f.after);
});

test('captures canvas event transactions and nested graph callbacks only once', () => {
  const f = fixture(false);
  f.canvas.emitBeforeChange();
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.capture).not.toHaveBeenCalled();
  f.canvas.emitAfterChange();
  expect(f.depth()).toBe(0);
  expect(f.capture).toHaveBeenCalledTimes(1);
  f.adapter.dispose();
});

test('finishes dependent mutations before the native tracker captures the entry', () => {
  const f = fixture(false);
  f.beforeCommit.mockImplementation(() => {
    expect(f.depth()).toBe(1);
    expect(f.capture).not.toHaveBeenCalled();
  });
  f.canvas.emitBeforeChange();
  f.canvas.emitAfterChange();
  expect(f.beforeCommit).toHaveBeenCalledTimes(1);
  expect(f.capture).toHaveBeenCalledTimes(1);
  f.adapter.dispose();
});

test('ignores standalone refreshes and passive restoration, then captures the next user transaction', () => {
  const f = fixture(false);
  f.canvas.onAfterChange?.();
  f.tracker._restoringState = true;
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  f.tracker._restoringState = false;
  f.adapter.setConfiguring(true);
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.capture).not.toHaveBeenCalled();
  f.adapter.setConfiguring(false);
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.capture).toHaveBeenCalledTimes(1);
  f.adapter.dispose();
});

test('balances the original tracker if the active workflow changes inside a transaction', () => {
  const f = fixture(false);
  f.canvas.onBeforeChange?.();
  const next = { beforeChange: jest.fn(), afterChange: jest.fn(), _restoringState: false };
  Object.assign(f.app.extensionManager.workflow, { activeWorkflow: { changeTracker: next } });
  f.canvas.onAfterChange?.();
  expect(f.capture).toHaveBeenCalledTimes(1);
  expect(next.afterChange).not.toHaveBeenCalled();
  f.adapter.dispose();
});

test('retains another extension callback chain and stops capturing after disposal', () => {
  const f = fixture(false);
  const begin = f.canvas.onBeforeChange;
  const finish = f.canvas.onAfterChange;
  const otherBegin = () => begin?.();
  const otherFinish = () => finish?.();
  f.canvas.onBeforeChange = otherBegin;
  f.canvas.onAfterChange = otherFinish;
  f.adapter.dispose();
  expect(f.canvas.onBeforeChange).toBe(otherBegin);
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.capture).not.toHaveBeenCalled();
});

test.each(['before', 'after'])(
  'balances native history when the existing %s callback throws',
  (phase) => {
    const f = fixture(false);
    f.adapter.dispose();
    const failure = (): never => {
      throw new Error('Native callback failed');
    };
    if (phase === 'before') f.canvas.onBeforeChange = failure;
    else f.canvas.onAfterChange = failure;
    f.adapter.install();
    try {
      expect(() => {
        f.canvas.onBeforeChange?.();
        f.canvas.onAfterChange?.();
      }).toThrow('Native callback failed');
      expect(f.depth()).toBe(0);
    } finally {
      f.adapter.dispose();
    }
  },
);

test.each([
  ['only defers its walk', false],
  ['keeps the key from the browser before its walk', true],
])(
  'a shortcut the editing canvas took never walks workflow history when Comfy %s',
  async (_, prevents) => {
    const undo = jest.fn();
    /** Stand in for Comfy's tracker class: its shortcut entry point reports whether it acted. */
    class Tracker {
      _restoringState = false;
      beforeChange(): void {}
      afterChange(): void {}
      async undoRedo(event: KeyboardEvent): Promise<boolean | undefined> {
        if (!event.ctrlKey || event.key.toLowerCase() !== 'z') return undefined;
        undo();
        return true;
      }
    }
    const tracker = new Tracker();
    /** Comfy hears the key on the window before any surface inside the document. */
    const comfy = (event: Event): void => {
      if (prevents) event.preventDefault();
    };
    window.addEventListener('keydown', comfy, true);
    const canvas = { emitBeforeChange: jest.fn(), emitAfterChange: jest.fn() };
    const app = {
      canvas,
      extensionManager: { workflow: { activeWorkflow: { changeTracker: tracker } } },
    };
    const report = jest.fn();
    const adapter = new ComfyCanvasHistoryAdapter(
      app,
      document,
      jest.fn(),
      new ComfyWorkflowChangeTracker(app, window, report),
    );
    adapter.install();
    const edits = jest.fn(() => true);
    let editing = true;
    const keyboard = new CanvasEditKeyboard(document, document.body, document.body, () =>
      editing ? { key: edits, releaseNavigation: jest.fn() } : null,
    );
    /** Deliver one Ctrl+Z as Comfy does: it walks history a frame after the surfaces ran. */
    const press = async (): Promise<unknown> => {
      const event = new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return tracker.undoRedo(event);
    };
    try {
      await expect(press()).resolves.toBe(true);
      expect(edits).toHaveBeenCalledTimes(1);
      expect(undo).not.toHaveBeenCalled();
      editing = false;
      await expect(press()).resolves.toBe(true);
      expect(undo).toHaveBeenCalledTimes(1);
      editing = true;
      adapter.dispose();
      // Disposal restores the host's own entry point.
      await expect(press()).resolves.toBe(true);
      expect(undo).toHaveBeenCalledTimes(2);
      expect(report).not.toHaveBeenCalled();
    } finally {
      keyboard.dispose();
      window.removeEventListener('keydown', comfy, true);
    }
  },
);

test('a late canvas completion balances its own tracker without capturing the replacement document', () => {
  const f = fixture(false);
  const capture = jest.fn();
  const tracker = Object.assign(f.tracker, { captureCanvasState: capture });
  const finish = tracker.afterChange;
  tracker.afterChange = function () {
    finish();
    tracker.captureCanvasState();
  };
  const replacement = { beforeChange: jest.fn(), afterChange: jest.fn(), _restoringState: false };
  f.canvas.onBeforeChange?.();
  f.app.extensionManager.workflow.activeWorkflow = { changeTracker: replacement };
  f.canvas.onAfterChange?.();
  expect(f.depth()).toBe(0);
  expect(capture).not.toHaveBeenCalled();
  expect(f.beforeCommit).not.toHaveBeenCalled();
  expect(replacement.afterChange).not.toHaveBeenCalled();
  expect(tracker.captureCanvasState).toBe(capture);
  f.adapter.dispose();
});

test('a rejected predecessor leaves no open native transaction', async () => {
  const f = fixture(false);
  f.adapter.dispose();
  const failure = new Error('other extension rejected');
  const pending = Promise.reject(failure);
  const original = () => pending;
  f.canvas.onBeforeChange = original;
  f.adapter.install();
  const returned: unknown = Reflect.apply(f.canvas.onBeforeChange!, f.canvas, []);
  expect(returned).toBe(pending);
  await expect(pending).rejects.toBe(failure);
  expect(f.depth()).toBe(0);
  expect(f.beforeCommit).not.toHaveBeenCalled();
  f.adapter.dispose();
  expect(f.canvas.onBeforeChange).toBe(original);
});

test('a read-only completion slot leaves every history callback and tracker untouched', () => {
  const f = fixture(false);
  f.adapter.dispose();
  const original = jest.fn();
  Object.defineProperty(f.canvas, 'onAfterChange', {
    value: original,
    writable: false,
    configurable: true,
  });
  expect(() => f.adapter.install()).toThrow();
  expect(f.canvas.onBeforeChange).toBe(f.before);
  expect(f.canvas.onAfterChange).toBe(original);
  expect(f.depth()).toBe(0);
  Object.defineProperty(f.canvas, 'onAfterChange', { writable: true });
  f.adapter.install();
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.capture).toHaveBeenCalledTimes(1);
  f.adapter.dispose();
});

test.each(['inside', 'outside'])(
  'history preserves the native extension %s its own wrapper',
  (order) => {
    const f = fixture(false);
    f.adapter.dispose();
    const receiver = { name: 'canvas receiver' };
    const argument = { event: 'change' };
    const calls: unknown[] = [];
    const result = { accepted: true };
    const original = function (this: unknown, ...args: unknown[]) {
      calls.push([this, ...args]);
      return result;
    };
    f.canvas.onBeforeChange = original;
    f.canvas.onAfterChange = original;
    const wrap = (callback: typeof f.canvas.onBeforeChange) =>
      function (this: unknown, ...args: unknown[]) {
        calls.push('peer');
        return callback && Reflect.apply(callback, this, args);
      };
    if (order === 'outside') f.adapter.install();
    const start = wrap(f.canvas.onBeforeChange);
    const end = wrap(f.canvas.onAfterChange);
    f.canvas.onBeforeChange = start;
    f.canvas.onAfterChange = end;
    if (order === 'inside') f.adapter.install();
    expect(Reflect.apply(f.canvas.onBeforeChange!, receiver, [argument])).toBe(result);
    expect(Reflect.apply(f.canvas.onAfterChange!, receiver, [argument])).toBe(result);
    expect(calls).toEqual(['peer', [receiver, argument], 'peer', [receiver, argument]]);
    expect(f.capture).toHaveBeenCalledTimes(1);
    f.adapter.dispose();
    expect(f.canvas.onBeforeChange).toBe(start);
    expect(f.canvas.onAfterChange).toBe(end);
    Reflect.apply(start, receiver, [argument]);
    Reflect.apply(end, receiver, [argument]);
    expect(f.capture).toHaveBeenCalledTimes(1);
  },
);

test('a retired predecessor kept by a peer stays inert through another install', () => {
  const f = fixture(false);
  const begin = f.canvas.onBeforeChange;
  const end = f.canvas.onAfterChange;
  f.adapter.dispose();
  f.canvas.onBeforeChange = () => begin?.();
  f.canvas.onAfterChange = () => end?.();
  f.adapter.install();
  try {
    f.canvas.onBeforeChange?.();
    expect(f.depth()).toBe(1);
    f.canvas.onAfterChange?.();
    expect(f.beforeCommit).toHaveBeenCalledTimes(1);
  } finally {
    f.adapter.dispose();
  }
});

test('a configure cycle invalidates pending work even on a retained tracker', () => {
  const f = fixture(false);
  f.canvas.onBeforeChange?.();
  f.adapter.setConfiguring(true);
  f.adapter.setConfiguring(false);
  f.canvas.onAfterChange?.();
  expect(f.depth()).toBe(0);
  expect(f.beforeCommit).not.toHaveBeenCalled();
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  expect(f.beforeCommit).toHaveBeenCalledTimes(1);
  f.adapter.dispose();
});

test('a late rejection cannot finish the next canvas notification', async () => {
  const f = fixture(false);
  f.adapter.dispose();
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((_, no) => {
    reject = no;
  });
  f.canvas.onBeforeChange = jest.fn<() => void>().mockImplementationOnce(() => promise);
  f.adapter.install();
  f.canvas.onBeforeChange?.();
  f.canvas.onAfterChange?.();
  f.canvas.onBeforeChange?.();
  const failure = new Error('late');
  reject(failure);
  await expect(promise).rejects.toBe(failure);
  expect(f.depth()).toBe(1);
  f.canvas.onAfterChange?.();
  expect(f.depth()).toBe(0);
  expect(f.capture).toHaveBeenCalledTimes(2);
  f.adapter.dispose();
});

test('the shortcut guard releases its own behavior without removing a later extension', async () => {
  const f = fixture(false);
  class History {
    async undoRedo(_event: Event, ...args: unknown[]) {
      return { owner: this, args };
    }
  }
  const history = new History();
  Object.assign(f.workflow, { changeTracker: history });
  const key = new KeyboardEvent('keydown', { cancelable: true });
  window.dispatchEvent(key);
  const guarded = History.prototype.undoRedo;
  const peer = function (this: History, ...args: Parameters<History['undoRedo']>) {
    return guarded.apply(this, args);
  };
  History.prototype.undoRedo = peer;
  expect(await history.undoRedo(key, 7)).toEqual({ owner: history, args: [7] });
  claimKey(key);
  expect(await history.undoRedo(key)).toBe(true);
  f.adapter.dispose();
  expect(History.prototype.undoRedo).toBe(peer);
  expect(await history.undoRedo(key, 8)).toEqual({ owner: history, args: [8] });
});

test('history installation preflights both native pairs before changing either', () => {
  const f = fixture(false);
  f.adapter.dispose();
  const emit = f.canvas.emitBeforeChange;
  Object.defineProperty(f.canvas, 'emitAfterChange', { writable: false });
  expect(() => f.adapter.install()).toThrow();
  expect(f.canvas.onBeforeChange).toBe(f.before);
  expect(f.canvas.onAfterChange).toBe(f.after);
  expect(f.canvas.emitBeforeChange).toBe(emit);
  f.adapter.dispose();
});
