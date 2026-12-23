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
/** Prove a finished job dragged onto the tab bar is previewed there and opens where it is dropped. */
import { expect, jest, test } from '@jest/globals';
import { ComfyFrameWorkflowAdapter } from '../../../frontend/comfyui/ui/surface/frame/ComfyFrameWorkflowAdapter.js';
import type { QueueJob } from '../../../frontend/comfyui/ui/surface/frame/queue/GenerationQueueRows.js';
import {
  jobOpensAsTab,
  queueTabDropTarget,
} from '../../../frontend/comfyui/ui/surface/frame/queue/GenerationQueueTabDrop.js';

function job(id: string, status: QueueJob['status'], workflowName: string | null): QueueJob {
  return {
    id,
    status,
    priority: 0,
    createTime: 0,
    startTime: null,
    endTime: null,
    workflowName,
    runNumber: null,
    workflowId: null,
    outputFile: null,
    outputSubfolder: null,
    outputKind: null,
    previewUrl: null,
    outputsCount: 0,
    error: null,
    errorDetail: null,
  };
}

function fixture() {
  const jobs = [
    job('done', 'completed', 'Portrait'),
    job('failed-0123456789', 'failed', null),
    job('waiting', 'pending', 'Portrait'),
    job('running', 'running', 'Portrait'),
  ];
  const first = { name: 'first' };
  const second = { name: 'second' };
  const third = { name: 'third' };
  const reorderWorkflows = jest.fn();
  const store = {
    openWorkflows: [first, second, third] as object[],
    activeWorkflow: first,
    reorderWorkflows,
  };
  const adapter = new ComfyFrameWorkflowAdapter(
    { extensionManager: { workflow: store } },
    document.createElement('div'),
    async () => null,
    () => null,
  );
  const tabBar = {
    hit: jest.fn((_x: number, y: number): number | null => (y < 30 ? 2 : null)),
    preview: jest.fn(),
    placement: jest.fn((index: number) => adapter.placement(index)),
  };
  /** ComfyUI opens the job's workflow as its last tab, after whatever `during` opened or closed. */
  let during: () => void = () => undefined;
  const open = jest.fn(async (opened: QueueJob): Promise<object> => {
    await Promise.resolve();
    const workflow = { name: opened.id };
    store.openWorkflows.push(workflow);
    during();
    return workflow;
  });
  const failures: string[] = [];
  let settled: Promise<void> = Promise.resolve();
  const target = queueTabDropTarget({
    tabBar,
    job: (id) => jobs.find((candidate) => candidate.id === id) ?? null,
    open,
    run: (failure, action) => {
      settled = Promise.resolve()
        .then(action)
        .catch(() => void failures.push(failure));
    },
  });
  return {
    target,
    tabBar,
    open,
    store,
    reorderWorkflows,
    failures,
    settled: () => settled,
    during: (act: () => void) => {
      during = act;
    },
  };
}

test('only a job that has left the queue can open as a tab', () => {
  const f = fixture();
  expect(jobOpensAsTab(null)).toBe(false);
  expect(f.target.hit(10, 10, 'done')).toEqual({ index: 2 });
  expect(f.target.hit(10, 10, 'failed-0123456789')).toEqual({ index: 2 });
  expect(f.target.hit(10, 10, 'waiting')).toBeNull();
  expect(f.target.hit(10, 10, 'running')).toBeNull();
  expect(f.target.hit(10, 10, 'gone')).toBeNull();
  // Off the bar there is nothing to drop on.
  expect(f.target.hit(10, 200, 'done')).toBeNull();
});

test('the bar previews the tab under the title it will have and withdraws it', () => {
  const f = fixture();
  f.target.show('done', { index: 2 });
  expect(f.tabBar.preview).toHaveBeenLastCalledWith('Portrait', 2);
  f.target.show('failed-0123456789', { index: 0 });
  expect(f.tabBar.preview).toHaveBeenLastCalledWith('Job failed-0', 0);
  f.target.show('done', null);
  expect(f.tabBar.preview).toHaveBeenLastCalledWith(null, 0);
});

test('a drop opens the workflow and moves its new tab in front of the tab it was dropped on', async () => {
  const f = fixture();
  f.target.accept('done', { index: 1 });
  await f.settled();
  expect(f.reorderWorkflows.mock.calls).toEqual([[3, 1]]);
  // A drop past the last tab leaves the new tab where ComfyUI opened it.
  f.target.accept('done', { index: 4 });
  await f.settled();
  expect(f.reorderWorkflows).toHaveBeenCalledTimes(1);
  // A workflow ComfyUI refuses to open is reported and no tab is moved.
  f.open.mockRejectedValueOnce(new Error('gone'));
  f.target.accept('done', { index: 0 });
  await f.settled();
  expect(f.failures).toEqual(['Workflow not opened']);
  expect(f.reorderWorkflows).toHaveBeenCalledTimes(1);
});

test('a drop moves the workflow it opened, though another workflow opened after it', async () => {
  const f = fixture();
  f.during(() => f.store.openWorkflows.push({ name: 'opened by someone else' }));
  f.target.accept('done', { index: 1 });
  await f.settled();
  // The job's workflow is the fourth tab; the fifth is not the drop's to move.
  expect(f.reorderWorkflows.mock.calls).toEqual([[3, 1]]);
  expect(f.failures).toEqual([]);
});

test('a drop whose neighbor closed while the workflow was read moves nothing', async () => {
  const f = fixture();
  f.during(() => f.store.openWorkflows.splice(1, 1));
  f.target.accept('done', { index: 1 });
  await f.settled();
  expect(f.reorderWorkflows).not.toHaveBeenCalled();
  expect(f.failures).toEqual([]);
});
