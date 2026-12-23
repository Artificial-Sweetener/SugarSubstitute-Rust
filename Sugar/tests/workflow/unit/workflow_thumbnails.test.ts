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
/** Only successful, attributable images can update the saved-workflow index. */
import { jest } from '@jest/globals';
import {
  savedPathOfGeneration,
  WorkflowThumbnails,
} from '../../../frontend/comfyui/ui/workflow/application/WorkflowThumbnails.js';
import { ComfyWorkflowPreviewIndex } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowPreviewIndex.js';
import {
  outputSourceId,
  promptId,
  workflowSessionId,
} from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import type { WorkflowRun } from '../../../frontend/comfyui/ui/execution/domain/WorkflowRun.js';

const session = {
  sessionId: workflowSessionId('left'),
  generation: 1,
  title: 'Bird',
  path: 'workflows/Bird.json',
};
const source = {
  id: outputSourceId('2'),
  order: 2,
  label: 'Final',
  executionPath: '2',
  breadcrumb: [],
};
const file = { type: 'output' as const, subfolder: 'flock', filename: 'finch.png' };
function run(order: number, status: WorkflowRun['status'] = 'running'): WorkflowRun {
  return { order, status, session, sources: [source], promptId: promptId(String(order)) };
}

function output(owner: WorkflowRun, filename: string, retained = true) {
  return {
    type: 'output' as const,
    run: owner,
    source,
    retained,
    payload: {
      images: [
        null,
        { file: { ...file, filename }, dimensions: null, mediaKind: 'image' as const },
      ],
      videos: [],
      models: [],
      text: [],
    },
  };
}
test('success owns its own tab, ignores failed replacements and accepts late exact history in run order', () => {
  const save = jest.fn();
  const thumbnails = new WorkflowThumbnails(
    ({ sessionId }) => (sessionId === session.sessionId ? session.path : null),
    save,
  );
  thumbnails.receive(output(run(1), 'one.png'));
  expect(save).not.toHaveBeenCalled();
  thumbnails.receive({ type: 'terminal', run: run(1, 'complete') });
  expect(save).toHaveBeenCalledWith(session.path, { ...file, filename: 'one.png' });
  thumbnails.receive(output(run(2), 'failed.png'));
  thumbnails.receive({ type: 'terminal', run: run(2, 'error') });
  thumbnails.receive(output(run(3), 'preview.png', false));
  thumbnails.receive({ type: 'terminal', run: run(3, 'complete') });
  expect(save).toHaveBeenCalledTimes(1);
  thumbnails.receive(output(run(3, 'complete'), file.filename));
  thumbnails.receive(output(run(1, 'complete'), 'late.png'));
  thumbnails.receive({ type: 'terminal', run: run(3, 'complete') });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith(session.path, file);
});
test('a tab saved after success receives its preview once and closing retires the association', () => {
  let path: string | null = null;
  const save = jest.fn();
  const thumbnails = new WorkflowThumbnails(() => path, save);
  thumbnails.receive(output(run(1, 'complete'), file.filename));
  expect(save).not.toHaveBeenCalled();
  path = session.path;
  thumbnails.refresh([session]);
  thumbnails.refresh([session]);
  thumbnails.receive({ type: 'closed', sessionId: session.sessionId });
  path = 'workflows/new.json';
  thumbnails.refresh([session]);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(session.path, file);
});
test('serialized per-user writes survive reopen, keep folders distinct and discard unsafe media', async () => {
  let text = JSON.stringify({
    bad: { ...file, filename: '../bad.png' },
    input: { ...file, type: 'input' },
  });
  const folder = {
    read: async () => text,
    write: async (_path: string, value: string) => {
      text = value;
    },
  };
  const warn = jest.fn();
  const index = new ComfyWorkflowPreviewIndex(folder, warn);
  const other = 'workflows/other/Bird.json';
  await Promise.all([
    index.remember(session.path, file),
    index.remember(other, { ...file, filename: 'kite.png' }),
  ]);
  const restored = await new ComfyWorkflowPreviewIndex(folder, warn).read();
  expect([...restored]).toEqual([
    [session.path, file],
    [other, { ...file, filename: 'kite.png' }],
  ]);
  expect(warn).not.toHaveBeenCalled();
  text = '{';
  expect((await new ComfyWorkflowPreviewIndex(folder, warn).read()).size).toBe(0);
  expect(warn).toHaveBeenCalledTimes(1);
});

test('a replaced generation cannot claim an earlier result when the terminal arrives', () => {
  const save = jest.fn();
  let current = session.generation;
  const thumbnails = new WorkflowThumbnails(
    (owner) => (owner.generation === current ? session.path : null),
    save,
  );
  thumbnails.receive(output(run(1), file.filename));
  current++;
  thumbnails.receive({ type: 'terminal', run: run(1, 'complete') });
  thumbnails.refresh([{ ...session, generation: current }]);
  expect(save).not.toHaveBeenCalled();
});

test('a transient Windows replacement failure retries against the latest user file', async () => {
  const other = 'workflows/Swallow.json';
  let text = '{}';
  const write = jest.fn(async (_name: string, value: string) => {
    if (text === '{}') {
      text = JSON.stringify({ [other]: file });
      throw new Error('Access is denied');
    }
    text = value;
  });
  const warn = jest.fn();
  const index = new ComfyWorkflowPreviewIndex({ read: async () => text, write }, warn);
  await index.remember(session.path, file);
  expect(write).toHaveBeenCalledTimes(2);
  expect(JSON.parse(text)).toEqual({ [other]: file, [session.path]: file });
  expect(warn).not.toHaveBeenCalled();
});

/** One shared user file whose reads can be held so two pages read before either writes. */
function sharedIndex() {
  let text = '{}';
  const held: (() => void)[] = [];
  let holding = 0;
  const folder = {
    read: async () => {
      if (holding > 0) {
        holding--;
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return text;
    },
    write: jest.fn(async (_path: string, value: string) => {
      text = value;
    }),
  };
  return {
    folder,
    hold: (reads: number) => (holding = reads),
    release: () => held.splice(0).forEach((resolve) => resolve()),
    entries: () => Object.keys(JSON.parse(text) as object).sort(),
    set: (value: object) => (text = JSON.stringify(value)),
  };
}

test('two pages that read the index before either writes both leave their preview for a fresh reader', async () => {
  const shared = sharedIndex();
  const warn = jest.fn();
  const first = new ComfyWorkflowPreviewIndex(shared.folder, warn);
  const second = new ComfyWorkflowPreviewIndex(shared.folder, warn);
  shared.hold(2);
  const writes = Promise.all([
    first.remember('workflows/A.json', file),
    second.remember('workflows/B.json', { ...file, filename: 'b.png' }),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  // Both pages now hold an empty index; releasing them writes A and then B over it.
  shared.release();
  await writes;
  const fresh = await new ComfyWorkflowPreviewIndex(shared.folder, warn).read();
  expect([...fresh.keys()].sort()).toEqual(['workflows/A.json', 'workflows/B.json']);
  expect(warn).not.toHaveBeenCalled();
});

test('a newer preview another page wrote for the same workflow is kept', async () => {
  const shared = sharedIndex();
  const newer = { ...file, filename: 'newer.png' };
  const index = new ComfyWorkflowPreviewIndex(shared.folder, jest.fn());
  shared.folder.write.mockImplementationOnce(async () => {
    // The other page's later run lands right after this page's write.
    shared.set({ [session.path]: newer });
  });
  await index.remember(session.path, file);
  expect(shared.folder.write).toHaveBeenCalledTimes(1);
  expect(
    (await new ComfyWorkflowPreviewIndex(shared.folder, jest.fn()).read()).get(session.path),
  ).toEqual(newer);
});

test('a page that recorded its preview shows the newer one another page records later', async () => {
  const shared = sharedIndex();
  const newer = { ...file, filename: 'newer.png' };
  const page = new ComfyWorkflowPreviewIndex(shared.folder, jest.fn());
  await page.remember(session.path, file);
  expect((await page.read()).get(session.path)).toEqual(file);
  await new ComfyWorkflowPreviewIndex(shared.folder, jest.fn()).remember(session.path, newer);
  expect((await page.read()).get(session.path)).toEqual(newer);
  // A workflow whose entry another page removed has no preview on this page either.
  shared.set({});
  expect((await page.read()).has(session.path)).toBe(false);
});

test('a page shows its own preview while it is being written and when the index keeps losing it', async () => {
  const shared = sharedIndex();
  const page = new ComfyWorkflowPreviewIndex(shared.folder, jest.fn());
  let written: () => void = () => undefined;
  shared.folder.write.mockImplementationOnce(
    async () => new Promise<void>((resolve) => (written = resolve)),
  );
  const recorded = page.remember(session.path, file);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shared.entries()).toEqual([]);
  expect((await page.read()).get(session.path)).toEqual(file);
  shared.folder.write.mockImplementation(async () => {
    shared.set({ 'workflows/Other.json': file });
  });
  written();
  await recorded;
  expect(shared.entries()).toEqual(['workflows/Other.json']);
  expect((await page.read()).get(session.path)).toEqual(file);
});

test('a preview the index keeps losing is written a bounded number of times and nothing else changes', async () => {
  const shared = sharedIndex();
  shared.set({ 'workflows/Other.json': file });
  shared.folder.write.mockImplementation(async () => {
    // Another page keeps replacing the index with its own content.
    shared.set({ 'workflows/Other.json': file });
  });
  const warn = jest.fn();
  await new ComfyWorkflowPreviewIndex(shared.folder, warn).remember(session.path, file);
  expect(shared.folder.write).toHaveBeenCalledTimes(3);
  expect(shared.entries()).toEqual(['workflows/Other.json']);
  expect(warn).not.toHaveBeenCalled();
});

test('a run attaches its preview only to its own tab on the generation it ran in', () => {
  const save = jest.fn();
  let open = [session];
  const saved = jest.fn(() => session.path);
  const thumbnails = new WorkflowThumbnails(
    savedPathOfGeneration(() => open, saved),
    save,
  );
  thumbnails.receive(output(run(1), file.filename));
  // The tab now shows another workflow: the earlier run's image belongs to neither document.
  open = [{ ...session, generation: session.generation + 1 }];
  thumbnails.receive({ type: 'terminal', run: run(1, 'complete') });
  thumbnails.refresh(open);
  expect(save).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
  // A closed tab takes nothing either.
  open = [];
  thumbnails.refresh([session]);
  expect(save).not.toHaveBeenCalled();
});

test('a finished run in a tab whose generation changed is never offered again by refresh', () => {
  const save = jest.fn();
  let path = session.path;
  const thumbnails = new WorkflowThumbnails(() => path, save);
  thumbnails.receive(output(run(1), file.filename));
  thumbnails.receive({ type: 'terminal', run: run(1, 'complete') });
  expect(save).toHaveBeenCalledTimes(1);
  // The tab was saved under a new name while it shows another generation.
  path = 'workflows/Renamed.json';
  thumbnails.refresh([{ ...session, path, generation: session.generation + 1 }]);
  expect(save).toHaveBeenCalledTimes(1);
  thumbnails.refresh([{ ...session, path }]);
  expect(save).toHaveBeenLastCalledWith(path, file);
});
