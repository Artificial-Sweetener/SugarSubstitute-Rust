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
/** @jest-environment node */
/** Count document captures at the desktop boundary, independently of renderer speed. */
import { expect, jest, test } from '@jest/globals';
import { desktopRuntimeFixture } from '../support/desktop_runtime.js';
import { DesktopSessionCancellation } from '../../../frontend/comfyui/ui/workflow/domain/DesktopSession.js';
import { ComfyDesktopDocuments } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyDesktopDocuments.js';

/** Use committed native trackers and a second workflow that must stay untouched by active edits. */
async function workspace(persist = true) {
  const f = await desktopRuntimeFixture();
  f.host.app.ui.settings.getSettingValue = () => persist;
  const store = f.host.workflow;
  const background = store.createNewTemporary('Background', { nodes: [], extra: {} });
  await background.load();
  store.attachWorkflow(background, 1);
  f.host.committed();
  const capture = jest.spyOn(ComfyDesktopDocuments.prototype, 'capture');
  const edit = (value: string) => {
    f.host.setGraph({ nodes: [{ id: 7, type: 'SaveImage', title: value }], extra: {} });
    f.host.app.rootGraph.onAfterChange(f.host.app.rootGraph);
  };
  return {
    ...f,
    edit,
    background,
    capture,
    checkpoint: () => f.runtime.capture(f.nextId(), 15, new DesktopSessionCancellation()),
    finish() {
      capture.mockRestore();
      f.dispose();
      expect(f.errors).toEqual([]);
    },
  };
}

test.each([true, false])(
  'separate widget changes never serialize in graph delivery with persistence %s',
  async (persist) => {
    const f = await workspace(persist);
    try {
      const before = f.runtime.fence();
      for (let index = 0; index < 10; index++) {
        f.edit('Edit ' + index);
        await Promise.resolve();
      }
      f.editsSettled();
      expect(f.capture).not.toHaveBeenCalled();
      expect(f.runtime.fence().bindings[1]).toEqual(before.bindings[1]);
      if (persist) {
        const current = await f.checkpoint();
        expect(current.entries[0]?.document.graphJson).toContain('Edit 9');
        expect(current.entries[0]?.document.graphRevision).toBeGreaterThan(
          before.bindings[0]?.graphRevision ?? 0,
        );
        expect(f.capture.mock.calls.map(([context]) => context.title)).toEqual(['Initial']);
      }
    } finally {
      f.finish();
    }
  },
);

test('immediate execution and checkpoint retain last edit and the peer baseline', async () => {
  const f = await workspace();
  try {
    f.edit('Last character!');
    const payload = await f.host.app.graphToPrompt();
    const submission = f.execution.submissionObserver.capture(payload);
    if (!submission) throw new Error('Expected a submission.');
    submission.prepared(payload);
    submission.accepted({ prompt_id: 'edit-cost' });
    const checkpoint = await f.checkpoint();
    const active = checkpoint.entries[0];
    expect(active?.document.graphJson).toContain('Last character!');
    expect(active?.submissions[0]?.graphRevision).toBe(active?.document.graphRevision);
    expect(checkpoint.entries[1]?.document.baselineGraphJson).toBe(f.background.originalContent);
    expect(f.capture.mock.calls.every(([context]) => context.title === 'Initial')).toBe(true);
    expect(f.capture.mock.calls.length).toBeLessThanOrEqual(2);
  } finally {
    f.finish();
  }
});

test('a changed inactive tracker and a silent active edit are captured at the checkpoint boundary', async () => {
  const f = await workspace();
  try {
    if (!f.background.changeTracker) throw new Error('Expected an inactive tracker.');
    f.background.changeTracker.activeState = { nodes: [], extra: { title: 'new peer' } };
    f.host.setGraph({ nodes: [], extra: { title: 'new active' } });
    const result = await f.checkpoint();
    expect(result.entries[0]?.document.graphJson).toContain('new active');
    expect(result.entries[1]?.document.graphJson).toContain('new peer');
    expect(f.capture).toHaveBeenCalledTimes(2);
  } finally {
    f.finish();
  }
});

test('nested programmatic changes share one revision with the root and detach on removal', async () => {
  const f = await workspace();
  try {
    const child = { onAfterChange: () => {}, add: () => {}, remove: () => {} };
    const root = f.host.app.rootGraph;
    const nodes = [{ id: 2, subgraph: child }];
    Object.assign(root, { _nodes: nodes });
    root.add();
    await Promise.resolve();
    const revision = () => f.runtime.fence().bindings[0]!.graphRevision;
    const initial = revision();
    child.onAfterChange();
    await Promise.resolve();
    expect(revision()).toBe(initial + 1);
    child.onAfterChange();
    root.onAfterChange(root);
    await Promise.resolve();
    expect(revision()).toBe(initial + 2);
    nodes.pop();
    root.remove();
    await Promise.resolve();
    const removed = revision();
    child.onAfterChange();
    await Promise.resolve();
    expect(revision()).toBe(removed);
    expect(f.capture).not.toHaveBeenCalled();
  } finally {
    f.finish();
  }
});

test('after the first preview selects its view, later frames leave the fence and unrelated views untouched', async () => {
  const f = await workspace();
  try {
    const payload = await f.host.app.graphToPrompt();
    const submission = f.execution.submissionObserver.capture(payload);
    if (!submission) throw new Error('Missing preview submission');
    submission.prepared(payload);
    submission.accepted({ prompt_id: 'previews' });
    f.api.emit('execution_start', { prompt_id: 'previews' });
    const run = f.execution.outstandingRuns()[0];
    const source = run?.sources[0];
    if (!run || !source) throw new Error('Missing preview source');
    let before = f.runtime.fence();
    const signatures = jest.spyOn(f.canvas, 'signature');
    f.capture.mockClear();
    for (let sequence = 1; sequence <= 10; sequence++) {
      expect(
        f.execution.results.publishPreview({
          sessionId: run.session.sessionId,
          generation: run.session.generation,
          promptId: run.promptId,
          sourceId: source.id,
          runOrder: run.order,
          sequence,
          token: 'frame' + sequence,
          dimensions: null,
        }),
      ).toBe(true);
      if (sequence === 1) {
        const selected = f.runtime.fence();
        expect(selected.bindings[1]).toEqual(before.bindings[1]);
        expect(selected.bindings[0]?.graphRevision).toBe(before.bindings[0]?.graphRevision);
        expect(selected.bindings[0]?.sourceRevision).toBe(before.bindings[0]?.sourceRevision);
        before = selected;
      }
    }
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.runtime.fence()).toEqual(before);
    expect(
      signatures.mock.calls.every(([context]) => context.sessionId === run.session.sessionId),
    ).toBe(true);
    signatures.mockRestore();
  } finally {
    f.finish();
  }
});

test('replacement of the saved baseline updates the inactive checkpoint without changing its graph', async () => {
  const f = await workspace();
  try {
    const tracker = f.background.changeTracker;
    if (!tracker) throw new Error('Missing background tracker');
    const before = await f.checkpoint();
    tracker.initialState = { nodes: [], extra: { title: 'saved baseline' } };
    const after = await f.checkpoint();
    expect(after.entries[1]?.document.graphJson).toBe(before.entries[1]?.document.graphJson);
    expect(after.entries[1]?.document.baselineGraphJson).toContain('saved baseline');
    expect(after.entries[1]?.document.graphRevision).toBeGreaterThan(
      before.entries[1]?.document.graphRevision ?? 0,
    );
  } finally {
    f.finish();
  }
});
